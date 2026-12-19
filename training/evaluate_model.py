"""Evaluate fine-tuned QLoRA adapter vs base model on unseen repository-split test set."""
import json
import os
import time
from difflib import SequenceMatcher
from pathlib import Path
import torch
from peft import PeftModel
from transformers import AutoModelForCausalLM, AutoTokenizer, BitsAndBytesConfig

BASE_MODEL_ID = os.environ.get("BASE_MODEL_ID", "Qwen/Qwen2.5-Coder-7B-Instruct")
ADAPTER_DIR = Path(os.environ.get("LORA_OUTPUT_DIR", "models/uplifter-coder-qlora"))
TEST_PATH = Path(os.environ.get("TEST_DATA_FILE", "training/data/test.jsonl"))


def score_prediction(pred_text: str, gold_text: str) -> dict:
    clean = pred_text.strip()
    if clean.startswith("```"):
        clean = clean.strip("`").removeprefix("json").strip()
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
