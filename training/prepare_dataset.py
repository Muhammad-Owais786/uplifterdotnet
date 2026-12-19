"""Prepare and deduplicate repository-split JSONL datasets for .NET UPLIFTER QLoRA."""
import hashlib
import json
import sys
from collections import defaultdict
from pathlib import Path

RAW_PATH = Path("datasets/raw/dotnet_lift.jsonl")
TRAINING_DATA_DIR = Path("training/data")
PROCESSED_DIR = Path("datasets/processed")

SYSTEM_PROMPT = (
    "You are .NET UPLIFTER, a verification-first .NET modernization assistant. "
    "Convert legacy .NET code to the target framework while preserving architecture and returning valid JSON."
)


def normalize_hash(old_code: str, new_code: str) -> str:
    norm = f"{' '.join(old_code.split())}==>{' '.join(new_code.split())}"
    return hashlib.sha256(norm.encode("utf-8")).hexdigest()


def format_example(row: dict) -> dict:
    user_msg = (
        f"Source: {row['source_version']}\n"
        f"Target: {row['target_version']}\n"
        f"Task: {row['task']}\n"
        f"Dependencies: {', '.join(row.get('dependencies', [])) or 'none'}\n\n"
        f"```csharp\n{row['old_code']}\n```"
    )
    assistant_payload = json.dumps(
        {
            "new_code": row["new_code"],
            "explanation": row["explanation"],
            "breaking_changes": [],
            "required_packages": row.get("dependencies", []),
            "confidence_notes": "Verify with dotnet restore/build/test.",
        },
        ensure_ascii=False,
    )
    return {
        "id": row.get("id", ""),
        "messages": [
            {"role": "system", "content": SYSTEM_PROMPT},
            {"role": "user", "content": user_msg},
            {"role": "assistant", "content": assistant_payload},
        ],
        "project_group": row.get("project_group", "default"),
        "source_repo": row.get("source_repo", "curated"),
        "split": row.get("split", "train"),
        "category": row.get("category", "migration_pair"),
        "source_version": row.get("source_version", "net48"),
        "target_version": row.get("target_version", "net10.0"),
        "license": row.get("license", "unknown"),
        "verified": bool(row.get("verified", True)),
    }


def main():
    if not RAW_PATH.exists():
        print(f"Dataset file not found: {RAW_PATH}", file=sys.stderr)
        sys.exit(1)

    TRAINING_DATA_DIR.mkdir(parents=True, exist_ok=True)
    PROCESSED_DIR.mkdir(parents=True, exist_ok=True)

    buckets = {"train": [], "val": [], "test": []}
    group_splits = defaultdict(set)
    seen_hashes = set()
    skipped_dupes = 0

    with RAW_PATH.open("r", encoding="utf-8") as f:
        for line in f:
            if not line.strip():
                continue
            row = json.loads(line)
            split = row.get("split", "train")
            if split not in buckets:
                raise ValueError(f"Invalid split: {split}")
            pair_hash = normalize_hash(row.get("old_code", ""), row.get("new_code", ""))
            if pair_hash in seen_hashes:
                skipped_dupes += 1
                continue
            seen_hashes.add(pair_hash)
            group = row.get("project_group", "default")
            group_splits[group].add(split)
            buckets[split].append(format_example(row))

    leaks = {g: sorted(s) for g, s in group_splits.items() if len(s) > 1}
    if leaks:
        print(f"ERROR: Cross-split repository leakage detected: {leaks}", file=sys.stderr)
        sys.exit(2)

    file_mapping = {
        "train": [TRAINING_DATA_DIR / "train.jsonl", PROCESSED_DIR / "train.jsonl"],
        "val": [TRAINING_DATA_DIR / "validation.jsonl", PROCESSED_DIR / "val.jsonl"],
        "test": [TRAINING_DATA_DIR / "test.jsonl", PROCESSED_DIR / "test.jsonl"],
    }

    for split, items in buckets.items():
        for out_file in file_mapping[split]:
            with out_file.open("w", encoding="utf-8") as out:
                for item in items:
                    out.write(json.dumps(item, ensure_ascii=False) + "\n")
        print(f"Wrote {len(items)} records for split '{split}'")

    summary = {
        "counts": {k: len(v) for k, v in buckets.items()},
        "skipped_duplicates": skipped_dupes,
        "leakage_free": True,
    }
    (TRAINING_DATA_DIR / "validation_summary.json").write_text(json.dumps(summary, indent=2), encoding="utf-8")
    (PROCESSED_DIR / "validation_summary.json").write_text(json.dumps(summary, indent=2), encoding="utf-8")


if __name__ == "__main__":
    main()
