"""OpenAI-compatible FastAPI inference server for the fine-tuned .NET UPLIFTER QLoRA adapter."""
import os
import time
import uuid
import torch
from fastapi import FastAPI, Header, HTTPException
from pydantic import BaseModel
from peft import PeftModel
from transformers import AutoModelForCausalLM, AutoTokenizer, BitsAndBytesConfig

BASE_MODEL_ID = os.environ.get("BASE_MODEL_ID", "Qwen/Qwen2.5-Coder-7B-Instruct")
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
