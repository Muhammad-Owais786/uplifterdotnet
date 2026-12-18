import AdmZip from "adm-zip";

export interface BaseModelOption {
  id: string;
  name: string;
  hf_repo: string;
  params: string;
  purpose: string;
  recommended_vram: string;
}

export const BASE_MODELS: BaseModelOption[] = [
  {
    id: "qwen-coder",
    name: "Qwen2.5-Coder-7B-Instruct",
    hf_repo: "Qwen/Qwen2.5-Coder-7B-Instruct",
    params: "7B",
    purpose: "Code understanding and C#/.NET generation (recommended for QLoRA)",
    recommended_vram: "16 GB (4-bit QLoRA)",
  },
  {
    id: "deepseek-coder",
    name: "DeepSeek-Coder-6.7B-Instruct",
    hf_repo: "deepseek-ai/deepseek-coder-6.7b-instruct",
    params: "6.7B",
    purpose: "Programming tasks and structured refactoring",
    recommended_vram: "16 GB (4-bit QLoRA)",
  },
  {
    id: "starcoder2",
    name: "StarCoder2-7B",
    hf_repo: "bigcode/starcoder2-7b",
    params: "7B",
    purpose: "Multi-language code generation",
    recommended_vram: "16 GB (4-bit QLoRA)",
  },
  {
    id: "codellama",
    name: "CodeLlama-7B-Instruct",
    hf_repo: "codellama/CodeLlama-7b-Instruct-hf",
    params: "7B",
    purpose: "Code understanding and instruction following",
    recommended_vram: "16 GB (4-bit QLoRA)",
  },
];

export const LORA_CONFIG = {
  method: "QLoRA (4-bit NF4 + LoRA adapter)",
  r: 16,
  lora_alpha: 32,
  lora_dropout: 0.05,
  target_modules: ["q_proj", "k_proj", "v_proj", "o_proj", "gate_proj", "up_proj", "down_proj"],
  learning_rate: 2e-4,
  epochs: 3,
  batch_size: 4,
  max_seq_length: 2048,
};

export interface EvaluationRunRecord {
  id: string;
  mode: "baseline_prompt" | "rag_grounded" | "lora_finetuned";
  model: string;
  samples_evaluated: number;
  build_success_rate: number;
  test_pass_rate: number;
  code_accuracy: number;
  api_compatibility: number;
  avg_time_ms: number;
  notes: string;
  created_at: string;
}

export function getTrainingScript(name: string, baseModelRepo = "Qwen/Qwen2.5-Coder-7B-Instruct"): string | null {
  switch (name) {
    case "requirements.txt":
      return [
        "torch>=2.3.0",
        "transformers>=4.44.0",
        "datasets>=2.20.0",
        "peft>=0.12.0",
        "trl>=0.9.6",
        "bitsandbytes>=0.43.0",
        "accelerate>=0.33.0",
        "sentence-transformers>=3.0.0",
        "chromadb>=0.5.0",
        "tree-sitter>=0.22.0",
        "tree-sitter-c-sharp>=0.21.0",
      ].join("\n") + "\n";

    case "prepare_dataset.py":
      return `"""Prepare project-split JSONL dataset for .NET Lift LoRA fine-tuning."""
import json
from pathlib import Path

RAW_PATH = Path("datasets/raw/dotnet_lift.jsonl")
OUT_DIR = Path("datasets/processed")
OUT_DIR.mkdir(parents=True, exist_ok=True)

SYSTEM_PROMPT = (
    "You are .NET Lift, an expert .NET modernization assistant. "
    "Convert legacy .NET code to the target framework while preserving behavior."
)

def format_example(row: dict) -> dict:
    user_msg = (
        f"Source: {row['source_version']}\\n"
        f"Target: {row['target_version']}\\n"
        f"Task: {row['task']}\\n"
        f"Dependencies: {', '.join(row.get('dependencies', [])) or 'none'}\\n\\n"
        f"\`\`\`csharp\\n{row['old_code']}\\n\`\`\`"
    )
    assistant_msg = (
        f"\`\`\`csharp\\n{row['new_code']}\\n\`\`\`\\n\\n"
        f"Explanation: {row['explanation']}"
    )
    return {
        "messages": [
            {"role": "system", "content": SYSTEM_PROMPT},
            {"role": "user", "content": user_msg},
            {"role": "assistant", "content": assistant_msg},
        ],
        "project_group": row.get("project_group", "default"),
    }

def main():
    buckets = {"train": [], "val": [], "test": []}
    with RAW_PATH.open("r", encoding="utf-8") as f:
        for line in f:
            if not line.strip():
                continue
            row = json.loads(line)
            split = row.get("split", "train")
            buckets.setdefault(split, []).append(format_example(row))

    for split, items in buckets.items():
        out_file = OUT_DIR / f"{split}.jsonl"
        with out_file.open("w", encoding="utf-8") as out:
            for item in items:
                out.write(json.dumps(item, ensure_ascii=False) + "\\n")
        print(f"Wrote {len(items)} records to {out_file}")

if __name__ == "__main__":
    main()
`;

    case "train_lora.py":
      return `"""QLoRA fine-tuning script for .NET Lift using Hugging Face PEFT + TRL."""
import torch
from datasets import load_dataset
from peft import LoraConfig, prepare_model_for_kbit_training
from transformers import AutoModelForCausalLM, AutoTokenizer, BitsAndBytesConfig, TrainingArguments
from trl import SFTTrainer

MODEL_ID = "${baseModelRepo}"
OUTPUT_DIR = "models/dotnet-lift-lora"

def main():
    dataset = load_dataset(
        "json",
        data_files={"train": "datasets/processed/train.jsonl", "validation": "datasets/processed/val.jsonl"},
    )

    bnb_config = BitsAndBytesConfig(
        load_in_4bit=True,
        bnb_4bit_quant_type="nf4",
        bnb_4bit_compute_dtype=torch.bfloat16,
        bnb_4bit_use_double_quant=True,
    )

    tokenizer = AutoTokenizer.from_pretrained(MODEL_ID, trust_remote_code=True)
    if tokenizer.pad_token is None:
        tokenizer.pad_token = tokenizer.eos_token

    model = AutoModelForCausalLM.from_pretrained(
        MODEL_ID,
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
        output_dir=OUTPUT_DIR,
        per_device_train_batch_size=${LORA_CONFIG.batch_size},
        gradient_accumulation_steps=4,
        learning_rate=${LORA_CONFIG.learning_rate},
        num_train_epochs=${LORA_CONFIG.epochs},
        logging_steps=10,
        eval_strategy="epoch",
        save_strategy="epoch",
        bf16=torch.cuda.is_available(),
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

    trainer.train()
    trainer.model.save_pretrained(OUTPUT_DIR)
    tokenizer.save_pretrained(OUTPUT_DIR)
    print(f"Saved LoRA adapter to {OUTPUT_DIR}")

if __name__ == "__main__":
    main()
`;

    case "evaluate.py":
      return `"""Evaluate fine-tuned .NET Lift LoRA model on unseen test projects."""
import json
import subprocess
import time
from pathlib import Path

TEST_PATH = Path("datasets/processed/test.jsonl")

def run_dotnet_build(project_dir: Path) -> bool:
    res = subprocess.run(["dotnet", "build", str(project_dir), "--nologo"], capture_output=True)
    return res.returncode == 0

def main():
    rows = [json.loads(line) for line in TEST_PATH.read_text(encoding="utf-8").splitlines() if line.strip()]
    print(f"Loaded {len(rows)} unseen test examples for evaluation.")
    # Connect your loaded PEFT model or API endpoint here to measure:
    # 1. Build Success Rate (dotnet build)
    # 2. Test Pass Rate (dotnet test)
    # 3. Code Accuracy / AST similarity
    # 4. API Compatibility
    start = time.time()
    print(f"Evaluation harness ready. Elapsed: {time.time() - start:.2f}s")

if __name__ == "__main__":
    main()
`;

    default:
      return null;
  }
}

export function buildTrainingKitZip(jsonlDataset: string, baseModelRepo: string): Buffer {
  const zip = new AdmZip();
  zip.addFile("requirements.txt", Buffer.from(getTrainingScript("requirements.txt", baseModelRepo)!, "utf-8"));
  zip.addFile("app/training/prepare_dataset.py", Buffer.from(getTrainingScript("prepare_dataset.py", baseModelRepo)!, "utf-8"));
  zip.addFile("app/training/train_lora.py", Buffer.from(getTrainingScript("train_lora.py", baseModelRepo)!, "utf-8"));
  zip.addFile("app/training/evaluate.py", Buffer.from(getTrainingScript("evaluate.py", baseModelRepo)!, "utf-8"));
  zip.addFile("datasets/raw/dotnet_lift.jsonl", Buffer.from(jsonlDataset + "\n", "utf-8"));
  return zip.toBuffer();
}
