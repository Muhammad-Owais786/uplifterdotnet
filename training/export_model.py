"""Package QLoRA adapter with SHA-256 checksums and local inference manifest."""
import hashlib
import json
import os
import shutil
from datetime import datetime, timezone
from pathlib import Path

BASE_MODEL_ID = os.environ.get("BASE_MODEL_ID", "Qwen/Qwen2.5-Coder-7B-Instruct")
ADAPTER_DIR = Path(os.environ.get("LORA_OUTPUT_DIR", "models/uplifter-coder-qlora"))
EXPORT_DIR = Path(os.environ.get("EXPORT_DIR", "models/uplifter-coder-export"))


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def main():
    if not ADAPTER_DIR.exists():
        raise FileNotFoundError(f"Adapter directory {ADAPTER_DIR} not found.")

    EXPORT_DIR.mkdir(parents=True, exist_ok=True)
    checksums = {}
    for item in sorted(ADAPTER_DIR.iterdir()):
        if item.is_file() and not item.name.startswith("checkpoint-"):
            dest = EXPORT_DIR / item.name
            shutil.copy2(item, dest)
            checksums[item.name] = {
                "size_bytes": dest.stat().st_size,
                "sha256": sha256_file(dest),
            }

    manifest = {
        "model_alias": os.environ.get("LOCAL_LLM_MODEL", "uplifter-coder"),
        "base_model": BASE_MODEL_ID,
        "exported_at": datetime.now(timezone.utc).isoformat(),
        "files": checksums,
        "inference_env": {
            "AI_PROVIDER": "local",
            "LOCAL_LLM_BASE_URL": "http://127.0.0.1:8000/v1",
            "LOCAL_LLM_MODEL": "uplifter-coder",
        },
    }
    (EXPORT_DIR / "model_manifest.json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    print(f"Exported verified adapter manifest to {EXPORT_DIR / 'model_manifest.json'}")


if __name__ == "__main__":
    main()
