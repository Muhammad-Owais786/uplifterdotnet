# .NET UPLIFTER — Kaggle QLoRA Training & Local Serving Workflow (Windows PowerShell)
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
