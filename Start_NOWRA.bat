@echo off
cd /d "%~dp0"
if not exist .venv\Scripts\python.exe py -3 -m venv .venv
if not exist .venv\Scripts\python.exe goto fail
.venv\Scripts\python.exe -c "import fastapi,uvicorn" 2>nul || .venv\Scripts\python.exe -m pip install -r requirements.txt
if errorlevel 1 goto fail
 echo Open http://127.0.0.1:8000 in your browser. Keep this window open.
.venv\Scripts\python.exe -m uvicorn server:app --host 127.0.0.1 --port 8000
:fail
pause
