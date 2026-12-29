# Build the React frontend, then package it with FastAPI in one runtime image.
FROM node:22-alpine AS frontend-builder
WORKDIR /build/frontend

COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci

COPY frontend/ ./
RUN npm run build

# Single production image: API, built frontend, ML artifacts, and SQLite data.
FROM python:3.12-slim AS runtime
WORKDIR /app

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PORT=8000 \
    DATABASE_URL=sqlite:////app/base_final_clean.sqlite

COPY requirements.txt ./requirements.txt
RUN pip install --no-cache-dir -r requirements.txt

COPY backend/ ./backend/
COPY frontend/src/languages.json ./frontend/src/languages.json
COPY ml/ ./ml/
COPY data/ ./data/
COPY base_final_clean.sqlite ./base_final_clean.sqlite
COPY --from=frontend-builder /build/frontend/dist ./frontend/dist

# SnapDeploy can override PORT; the app listens on 8000 by default.
EXPOSE 8000

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD python -c "import os,urllib.request; urllib.request.urlopen('http://127.0.0.1:'+os.getenv('PORT','8000')+'/api/health', timeout=4)" || exit 1

CMD ["sh", "-c", "exec uvicorn backend.main:app --host 0.0.0.0 --port ${PORT:-8000}"]
