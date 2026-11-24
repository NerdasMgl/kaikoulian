FROM python:3.12-slim-bookworm
WORKDIR /app
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 SLIPCASE_ASR_MODELS=/app/models
RUN apt-get update && apt-get install -y --no-install-recommends libgomp1 libstdc++6 && rm -rf /var/lib/apt/lists/*
COPY mobile/requirements.txt /app/requirements.txt
RUN pip install --no-cache-dir --only-binary=:all: -r requirements.txt
COPY install_transcription.py ./
COPY mobile/model-seed/ /app/models/
RUN python -c 'from pathlib import Path; from install_transcription import install_models; install_models(Path("/app/models"))'
COPY evaluate.py transcribe.py mobile_service.py serve.py village-run.json question-rubrics.json practice-bank.json ./
USER 65532:65532
EXPOSE 8080
CMD ["gunicorn", "--bind", "0.0.0.0:8080", "--workers", "1", "--threads", "4", "--timeout", "300", "--graceful-timeout", "30", "mobile_service:create_app()"]
