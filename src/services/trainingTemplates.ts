import AdmZip from "adm-zip";

export interface BaseModelOption {
  id: string;
  name: string;
  hf_repo: string;
  license: string;
  params: string;
  purpose: string;
  recommended_vram: string;
}

export const BASE_MODELS: BaseModelOption[] = [
  {
    id: "qwen-coder",
    name: "Qwen2.5-Coder-7B-Instruct",
    hf_repo: "Qwen/Qwen2.5-Coder-7B-Instruct",
    license: "Apache-2.0",
    params: "7B",
    purpose: "Primary QLoRA base model: strong C#/.csproj syntax & instruction following on Kaggle T4/P100",
    recommended_vram: "16 GB (4-bit NF4 QLoRA)",
  },
  {
    id: "qwen-coder-3b",
    name: "Qwen2.5-Coder-3B-Instruct",
    hf_repo: "Qwen/Qwen2.5-Coder-3B-Instruct",
    license: "Apache-2.0",
    params: "3B",
    purpose: "Faster QLoRA baseline for 15-16 GB Kaggle GPUs with larger context lengths",
    recommended_vram: "12 GB (4-bit NF4 QLoRA)",
  },
  {
    id: "codellama",
    name: "CodeLlama-7b-Instruct-hf",
    hf_repo: "codellama/CodeLlama-7b-Instruct-hf",
    license: "Llama 2 Community License",
    params: "7B",
    purpose: "Alternative coding model benchmarked during Kaggle evaluation",
    recommended_vram: "16 GB (4-bit NF4 QLoRA)",
  },
  {
    id: "starcoder2",
    name: "StarCoder2-7B",
    hf_repo: "bigcode/starcoder2-7b",
    license: "BigCode OpenRAIL-M",
    params: "7B",
    purpose: "Multi-language code completion alternative",
    recommended_vram: "16 GB (4-bit NF4 QLoRA)",
  },
];

export const LORA_CONFIG = {
  method: "QLoRA (4-bit NF4 + double quantization + LoRA adapter)",
  r: 16,
  lora_alpha: 32,
  lora_dropout: 0.05,
  target_modules: ["q_proj", "k_proj", "v_proj", "o_proj", "gate_proj", "up_proj", "down_proj"],
  learning_rate: 2e-4,
  epochs: 3,
  batch_size: 2,
  gradient_accumulation_steps: 4,
  max_seq_length: 2048,
};

export function getTrainingScript(
  name: string,
  baseModelRepo = "Qwen/Qwen2.5-Coder-7B-Instruct",
): string | null {
  switch (name) {
    case "requirements.txt":
      return (
        [
          "torch==2.4.0",
          "transformers==4.45.2",
          "datasets==3.0.1",
          "peft==0.13.2",
          "trl==0.11.4",
          "bitsandbytes==0.44.1",
          "accelerate==1.0.1",
          "fastapi==0.115.4",
          "uvicorn==0.32.0",
          "pydantic==2.9.2",
          "scikit-learn==1.5.2",
        ].join("\n") + "\n"
      );

    case "prepare_dataset.py":
      return `"""Prepare and deduplicate repository-split JSONL datasets for .NET UPLIFTER QLoRA."""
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
        f"Source: {row['source_version']}\\n"
        f"Target: {row['target_version']}\\n"
        f"Task: {row['task']}\\n"
        f"Dependencies: {', '.join(row.get('dependencies', [])) or 'none'}\\n\\n"
        f"\`\`\`csharp\\n{row['old_code']}\\n\`\`\`"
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
                    out.write(json.dumps(item, ensure_ascii=False) + "\\n")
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
`;

    case "validate_dataset.py":
      return `"""Validate training/data/{train,validation,test}.jsonl for schema, duplicates, and cross-split leakage."""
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
`;

    case "train_qlora.py":
    case "train_lora.py":
      return `"""Kaggle GPU QLoRA fine-tuning script with checkpoint/resume, candidate model support, and adapter export."""
import json
import os
from pathlib import Path
import torch
from datasets import load_dataset
from peft import LoraConfig, prepare_model_for_kbit_training
from transformers import AutoModelForCausalLM, AutoTokenizer, BitsAndBytesConfig, TrainingArguments
from trl import SFTTrainer

MODEL_ID = os.environ.get("BASE_MODEL_ID", "${baseModelRepo}")
OUTPUT_DIR = Path(os.environ.get("LORA_OUTPUT_DIR", "models/uplifter-coder-qlora"))
TRAIN_FILE = os.environ.get("TRAIN_DATA_FILE", "training/data/train.jsonl")
VAL_FILE = os.environ.get("VAL_DATA_FILE", "training/data/validation.jsonl")


def get_secret(name: str) -> str | None:
    val = os.environ.get(name)
    if val:
        return val
    try:
        from kaggle_secrets import UserSecretsClient
        return UserSecretsClient().get_secret(name)
    except Exception:
        return None


def find_latest_checkpoint(output_dir: Path) -> str | None:
    if not output_dir.exists():
        return None
    checkpoints = sorted(
        [p for p in output_dir.iterdir() if p.is_dir() and p.name.startswith("checkpoint-")],
        key=lambda p: int(p.name.split("-")[-1]) if p.name.split("-")[-1].isdigit() else -1,
    )
    return str(checkpoints[-1]) if checkpoints else None


def main():
    if not torch.cuda.is_available():
        raise RuntimeError("CUDA GPU is required for 4-bit QLoRA training. Run on Kaggle T4/P100 or local GPU.")

    hf_token = get_secret("HF_TOKEN")
    dataset = load_dataset(
        "json",
        data_files={"train": TRAIN_FILE, "validation": VAL_FILE},
    )

    compute_dtype = torch.bfloat16 if torch.cuda.is_bf16_supported() else torch.float16
    bnb_config = BitsAndBytesConfig(
        load_in_4bit=True,
        bnb_4bit_quant_type="nf4",
        bnb_4bit_compute_dtype=compute_dtype,
        bnb_4bit_use_double_quant=True,
    )

    tokenizer = AutoTokenizer.from_pretrained(MODEL_ID, token=hf_token, trust_remote_code=True)
    if tokenizer.pad_token is None:
        tokenizer.pad_token = tokenizer.eos_token

    model = AutoModelForCausalLM.from_pretrained(
        MODEL_ID,
        token=hf_token,
        quantization_config=bnb_config,
        device_map="auto",
        trust_remote_code=True,
    )
    model = prepare_model_for_kbit_training(model)

    lora_config = LoraConfig(
        r=${LORA_CONFIG.r},
        lora_alpha=${LORA_CONFIG.lora_alpha},
        lora_dropout=${LORA_CONFIG.lora_dropout},
        bias="none",
        task_type="CAUSAL_LM",
        target_modules=${JSON.stringify(LORA_CONFIG.target_modules)},
    )

    training_args = TrainingArguments(
        output_dir=str(OUTPUT_DIR),
        per_device_train_batch_size=${LORA_CONFIG.batch_size},
        gradient_accumulation_steps=${LORA_CONFIG.gradient_accumulation_steps},
        learning_rate=${LORA_CONFIG.learning_rate},
        num_train_epochs=${LORA_CONFIG.epochs},
        logging_steps=5,
        eval_strategy="epoch",
        save_strategy="epoch",
        save_total_limit=2,
        fp16=(compute_dtype == torch.float16),
        bf16=(compute_dtype == torch.bfloat16),
        report_to="none",
    )

    trainer = SFTTrainer(
        model=model,
        args=training_args,
        train_dataset=dataset["train"],
        eval_dataset=dataset["validation"],
        peft_config=lora_config,
        tokenizer=tokenizer,
        max_seq_length=${LORA_CONFIG.max_seq_length},
    )

    resume_ckpt = find_latest_checkpoint(OUTPUT_DIR)
    train_result = trainer.train(resume_from_checkpoint=resume_ckpt)
    OUTPUT_DIR.mkdir(parents=True, exist_ok=True)
    trainer.model.save_pretrained(str(OUTPUT_DIR))
    tokenizer.save_pretrained(str(OUTPUT_DIR))
    metrics = dict(train_result.metrics)
    metrics["base_model"] = MODEL_ID
    metrics["resumed_from"] = resume_ckpt
    (OUTPUT_DIR / "training_metrics.json").write_text(json.dumps(metrics, indent=2), encoding="utf-8")
    print(f"Saved QLoRA adapter + metrics to {OUTPUT_DIR}")


if __name__ == "__main__":
    main()
`;

    case "evaluate_model.py":
    case "evaluate.py":
      return `"""Evaluate fine-tuned QLoRA adapter vs base model on unseen repository-split test set."""
import json
import os
import time
from difflib import SequenceMatcher
from pathlib import Path
import torch
from peft import PeftModel
from transformers import AutoModelForCausalLM, AutoTokenizer, BitsAndBytesConfig

BASE_MODEL_ID = os.environ.get("BASE_MODEL_ID", "${baseModelRepo}")
ADAPTER_DIR = Path(os.environ.get("LORA_OUTPUT_DIR", "models/uplifter-coder-qlora"))
TEST_PATH = Path(os.environ.get("TEST_DATA_FILE", "training/data/test.jsonl"))


def score_prediction(pred_text: str, gold_text: str) -> dict:
    clean = pred_text.strip()
    if clean.startswith("\`\`\`"):
        clean = clean.strip("\`").removeprefix("json").strip()
    try:
        pred_json = json.loads(clean)
        valid_json = True
        pred_code = pred_json.get("new_code", "")
    except Exception:
        valid_json = False
        pred_code = pred_text
    gold_code = json.loads(gold_text).get("new_code", "")
    similarity = SequenceMatcher(None, pred_code.strip(), gold_code.strip()).ratio()
    exact_match = pred_code.strip() == gold_code.strip()
    return {
        "valid_json": valid_json,
        "exact_match": exact_match,
        "code_similarity": round(similarity, 4),
    }


def evaluate_model(model, tokenizer, rows: list[dict]) -> dict:
    results = []
    start = time.time()
    for row in rows:
        prompt = tokenizer.apply_chat_template(row["messages"][:2], tokenize=False, add_generation_prompt=True)
        inputs = tokenizer(prompt, return_tensors="pt").to(model.device)
        with torch.no_grad():
            out = model.generate(**inputs, max_new_tokens=768, do_sample=False)
        gen = tokenizer.decode(out[0][inputs["input_ids"].shape[1]:], skip_special_tokens=True)
        results.append(score_prediction(gen, row["messages"][2]["content"]))
    return {
        "samples": len(results),
        "json_valid_rate": round(sum(1 for r in results if r["valid_json"]) / max(1, len(results)), 3),
        "exact_match_rate": round(sum(1 for r in results if r["exact_match"]) / max(1, len(results)), 3),
        "avg_code_similarity": round(sum(r["code_similarity"] for r in results) / max(1, len(results)), 3),
        "elapsed_sec": round(time.time() - start, 2),
        "per_sample": results,
    }


def main():
    rows = [json.loads(l) for l in TEST_PATH.read_text(encoding="utf-8").splitlines() if l.strip()]
    if not ADAPTER_DIR.exists():
        raise FileNotFoundError(f"Trained adapter not found at {ADAPTER_DIR}. Run train_qlora.py first.")

    tokenizer = AutoTokenizer.from_pretrained(str(ADAPTER_DIR), trust_remote_code=True)
    bnb = BitsAndBytesConfig(load_in_4bit=True, bnb_4bit_quant_type="nf4", bnb_4bit_compute_dtype=torch.float16)
    base_model = AutoModelForCausalLM.from_pretrained(BASE_MODEL_ID, quantization_config=bnb, device_map="auto", trust_remote_code=True)
    base_model.eval()
    base_report = evaluate_model(base_model, tokenizer, rows)

    ft_model = PeftModel.from_pretrained(base_model, str(ADAPTER_DIR))
    ft_model.eval()
    ft_report = evaluate_model(ft_model, tokenizer, rows)

    report = {
        "base_model": BASE_MODEL_ID,
        "adapter_dir": str(ADAPTER_DIR),
        "base_metrics": base_report,
        "fine_tuned_metrics": ft_report,
        "similarity_delta": round(ft_report["avg_code_similarity"] - base_report["avg_code_similarity"], 4),
    }
    Path("models").mkdir(parents=True, exist_ok=True)
    Path("models/eval_report.json").write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
`;

    case "export_model.py":
      return `"""Package QLoRA adapter with SHA-256 checksums and local inference manifest."""
import hashlib
import json
import os
import shutil
from datetime import datetime, timezone
from pathlib import Path

BASE_MODEL_ID = os.environ.get("BASE_MODEL_ID", "${baseModelRepo}")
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
`;

    case "inference_server.py":
      return `"""OpenAI-compatible FastAPI inference server for the fine-tuned .NET UPLIFTER QLoRA adapter."""
import os
import time
import uuid
import torch
from fastapi import FastAPI, Header, HTTPException
from pydantic import BaseModel
from peft import PeftModel
from transformers import AutoModelForCausalLM, AutoTokenizer, BitsAndBytesConfig

BASE_MODEL_ID = os.environ.get("BASE_MODEL_ID", "${baseModelRepo}")
ADAPTER_DIR = os.environ.get("LORA_OUTPUT_DIR", "models/uplifter-coder-qlora")
MODEL_NAME = os.environ.get("LOCAL_LLM_MODEL", "uplifter-coder")
API_TOKEN = os.environ.get("LOCAL_LLM_API_KEY", "")

app = FastAPI(title=".NET UPLIFTER QLoRA Inference Server")
_model = None
_tokenizer = None


def load_adapter():
    global _model, _tokenizer
    if _model is not None:
        return
    if not os.path.exists(ADAPTER_DIR):
        raise RuntimeError(f"Adapter directory {ADAPTER_DIR} not found.")
    _tokenizer = AutoTokenizer.from_pretrained(ADAPTER_DIR, trust_remote_code=True)
    bnb = BitsAndBytesConfig(load_in_4bit=True, bnb_4bit_quant_type="nf4", bnb_4bit_compute_dtype=torch.float16)
    base = AutoModelForCausalLM.from_pretrained(BASE_MODEL_ID, quantization_config=bnb, device_map="auto", trust_remote_code=True)
    _model = PeftModel.from_pretrained(base, ADAPTER_DIR)
    _model.eval()


class ChatMessage(BaseModel):
    role: str
    content: str


class ChatCompletionRequest(BaseModel):
    model: str = MODEL_NAME
    messages: list[ChatMessage]
    temperature: float = 0.1
    max_tokens: int = 1024


@app.get("/health")
def health():
    return {
        "status": "ok" if os.path.exists(ADAPTER_DIR) else "adapter_missing",
        "adapter_dir": ADAPTER_DIR,
        "base_model": BASE_MODEL_ID,
        "model": MODEL_NAME,
        "loaded": _model is not None,
    }


@app.get("/v1/models")
def list_models():
    return {"object": "list", "data": [{"id": MODEL_NAME, "object": "model"}]}


@app.post("/v1/chat/completions")
def chat_completions(req: ChatCompletionRequest, authorization: str | None = Header(default=None)):
    if API_TOKEN and authorization != f"Bearer {API_TOKEN}":
        raise HTTPException(status_code=401, detail="Invalid bearer token")
    load_adapter()
    msgs = [{"role": m.role, "content": m.content} for m in req.messages]
    prompt = _tokenizer.apply_chat_template(msgs, tokenize=False, add_generation_prompt=True)
    inputs = _tokenizer(prompt, return_tensors="pt").to(_model.device)
    with torch.no_grad():
        out = _model.generate(
            **inputs,
            max_new_tokens=min(req.max_tokens, 2048),
            do_sample=(req.temperature > 0),
            temperature=max(req.temperature, 0.01),
        )
    text = _tokenizer.decode(out[0][inputs["input_ids"].shape[1]:], skip_special_tokens=True)
    return {
        "id": f"chatcmpl-{uuid.uuid4().hex[:12]}",
        "object": "chat.completion",
        "created": int(time.time()),
        "model": req.model,
        "choices": [{"index": 0, "message": {"role": "assistant", "content": text}, "finish_reason": "stop"}],
    }
`;

    default:
      return null;
  }
}

export function buildKaggleNotebookJson(baseModelRepo = "Qwen/Qwen2.5-Coder-7B-Instruct"): string {
  const cells = [
    {
      cell_type: "markdown",
      metadata: {},
      source: [
        "# .NET UPLIFTER — Kaggle GPU QLoRA Fine-Tuning & Evaluation\n",
        `Primary Base Model: \`${baseModelRepo}\`\n`,
        "Uses Kaggle Secrets (`HF_TOKEN`), pinned dependencies, repository-split anti-leakage checks, checkpoint/resume, base vs fine-tuned evaluation, and adapter checksum export.\n",
      ],
    },
    {
      cell_type: "code",
      execution_count: null,
      metadata: {},
      outputs: [],
      source: [
        "!pip install -q torch==2.4.0 transformers==4.45.2 datasets==3.0.1 peft==0.13.2 trl==0.11.4 bitsandbytes==0.44.1 accelerate==1.0.1\n",
      ],
    },
    {
      cell_type: "code",
      execution_count: null,
      metadata: {},
      outputs: [],
      source: [
        "import os\n",
        `os.environ['BASE_MODEL_ID'] = '${baseModelRepo}'\n`,
        "os.environ['LORA_OUTPUT_DIR'] = '/kaggle/working/uplifter-coder-qlora'\n",
        "os.environ['EXPORT_DIR'] = '/kaggle/working/uplifter-coder-export'\n",
        "!python training/prepare_dataset.py\n",
        "!python training/validate_dataset.py\n",
        "!python training/train_qlora.py\n",
        "!python training/evaluate_model.py\n",
        "!python training/export_model.py\n",
      ],
    },
  ];
  return JSON.stringify(
    {
      cells,
      metadata: {
        kernelspec: { display_name: "Python 3", language: "python", name: "python3" },
        language_info: { name: "python", version: "3.10" },
      },
      nbformat: 4,
      nbformat_minor: 4,
    },
    null,
    2,
  );
}

export function buildKagglePowerShellWorkflow(): string {
  return `# .NET UPLIFTER — Kaggle QLoRA Training & Local Serving Workflow (Windows PowerShell)
$ErrorActionPreference = "Stop"

# 1. Verify environment & KAGGLE_API_TOKEN
if (-not $env:KAGGLE_API_TOKEN) {
    Write-Host "WARNING: Set KAGGLE_API_TOKEN before pushing datasets or kernels." -ForegroundColor Yellow
}

# 2. Prepare & validate dataset splits locally
python training/prepare_dataset.py
python training/validate_dataset.py

# 3. Upload or update Kaggle dataset (set your Kaggle username inside dataset-metadata.json first)
# kaggle datasets create -p training/data -r zip
# kaggle datasets version -p training/data -m "Update curated .NET modernization pairs"

# 4. Push and monitor Kaggle GPU notebook
# kaggle kernels push -p training/kaggle
# kaggle kernels status <your-kaggle-username>/uplifter-qlora
# kaggle kernels output <your-kaggle-username>/uplifter-qlora -p models/kaggle-output

# 5. Package & verify SHA-256 checksums after downloading output
# python training/export_model.py

# 6. Start local OpenAI-compatible inference server (matches .env LOCAL_LLM_BASE_URL=http://127.0.0.1:8000/v1)
# uvicorn training.inference_server:app --host 127.0.0.1 --port 8000
`;
}

export function buildTrainingKitZip(jsonlDataset: string, baseModelRepo: string): Buffer {
  const zip = new AdmZip();
  const names = [
    "requirements.txt",
    "prepare_dataset.py",
    "validate_dataset.py",
    "train_qlora.py",
    "evaluate_model.py",
    "export_model.py",
    "inference_server.py",
  ];
  for (const name of names) {
    zip.addFile(`training/${name}`, Buffer.from(getTrainingScript(name, baseModelRepo)!, "utf-8"));
  }
  zip.addFile("training/kaggle/train_uplifter.ipynb", Buffer.from(buildKaggleNotebookJson(baseModelRepo), "utf-8"));
  zip.addFile(
    "training/kaggle/kernel-metadata.json",
    Buffer.from(
      JSON.stringify(
        {
          id: "your-kaggle-username/uplifter-qlora",
          title: ".NET UPLIFTER QLoRA Fine-Tuning",
          code_file: "train_uplifter.ipynb",
          language: "python",
          kernel_type: "notebook",
          is_private: "true",
          enable_gpu: "true",
          enable_internet: "true",
          dataset_sources: ["your-kaggle-username/uplifter-dotnet-dataset"],
          kernel_sources: [],
        },
        null,
        2,
      ),
      "utf-8",
    ),
  );
  zip.addFile(
    "training/kaggle/dataset-metadata.json",
    Buffer.from(
      JSON.stringify(
        {
          title: ".NET UPLIFTER Curated Migration Dataset",
          id: "your-kaggle-username/uplifter-dotnet-dataset",
          licenses: [{ name: "CC-BY-4.0" }],
        },
        null,
        2,
      ),
      "utf-8",
    ),
  );
  zip.addFile("training/kaggle/run_kaggle_workflow.ps1", Buffer.from(buildKagglePowerShellWorkflow(), "utf-8"));
  zip.addFile("datasets/raw/dotnet_lift.jsonl", Buffer.from(jsonlDataset + "\n", "utf-8"));
  return zip.toBuffer();
}
