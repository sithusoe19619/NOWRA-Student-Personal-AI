#!/bin/bash
set -e
cd "$(dirname "$0")"
command -v python3 >/dev/null || { echo "Install Python 3 from python.org first."; exit 1; }
if [ ! -x .venv/bin/python ]; then python3 -m venv .venv; fi
.venv/bin/python -c 'import fastapi, uvicorn' 2>/dev/null || .venv/bin/python -m pip install -r requirements.txt
if ! curl -fsS http://127.0.0.1:11434/api/tags >/dev/null 2>&1; then echo "Ollama is not running. Open Ollama to enable AI."; fi
echo 'Open http://127.0.0.1:8000 in your browser. Keep Terminal open. Ctrl+C stops NOWRA.'
exec .venv/bin/python -m uvicorn server:app --host 127.0.0.1 --port 8000
