"""Validate training/data/{train,validation,test}.jsonl for schema, duplicates, and cross-split leakage."""
import hashlib
import json
import sys
from collections import defaultdict
from pathlib import Path

DATA_DIR = Path("training/data")
SPLITS = {
    "train": DATA_DIR / "train.jsonl",
    "validation": DATA_DIR / "validation.jsonl",
    "test": DATA_DIR / "test.jsonl",
}


def validate() -> dict:
    group_splits = defaultdict(set)
    seen_hashes = {}
    duplicates = []
    counts = {}

    for split_name, file_path in SPLITS.items():
        if not file_path.exists():
            raise FileNotFoundError(f"Missing split file: {file_path}. Run prepare_dataset.py first.")
        lines = [l for l in file_path.read_text(encoding="utf-8").splitlines() if l.strip()]
        counts[split_name] = len(lines)
        for idx, line in enumerate(lines, start=1):
            row = json.loads(line)
            msgs = row.get("messages")
            if not isinstance(msgs, list) or len(msgs) != 3:
                raise ValueError(f"{file_path}:{idx}: Expected 3 ChatML messages")
            assistant_json = json.loads(msgs[2]["content"])
            if not assistant_json.get("new_code"):
                raise ValueError(f"{file_path}:{idx}: Missing assistant new_code")
            group = row.get("project_group", "")
            if not group:
                raise ValueError(f"{file_path}:{idx}: Missing project_group")
            group_splits[group].add(split_name)

            norm_payload = f"{' '.join(msgs[1]['content'].split())}==>{' '.join(assistant_json['new_code'].split())}"
            h = hashlib.sha256(norm_payload.encode("utf-8")).hexdigest()
            if h in seen_hashes:
                duplicates.append((seen_hashes[h], f"{split_name}:{idx}"))
            else:
                seen_hashes[h] = f"{split_name}:{idx}"

    leaks = {g: sorted(s) for g, s in group_splits.items() if len(s) > 1}
    if leaks:
        raise RuntimeError(f"Cross-split project_group leakage detected: {leaks}")
    if duplicates:
        raise RuntimeError(f"Duplicate samples detected: {duplicates}")

    report = {
        "valid": True,
        "counts": counts,
        "total": sum(counts.values()),
        "leakage_groups": [],
        "duplicate_pairs": [],
    }
    print(json.dumps(report, indent=2))
    return report


if __name__ == "__main__":
    try:
        validate()
    except Exception as exc:
        print(f"DATASET VALIDATION FAILED: {exc}", file=sys.stderr)
        sys.exit(1)
