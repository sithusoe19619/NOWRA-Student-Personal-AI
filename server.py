"""Local NOWRA entry point. Never expose this service to the internet."""
import logging, time, uuid
from logging.handlers import RotatingFileHandler
from pathlib import Path
from fastapi import FastAPI, Request
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from starlette.middleware.trustedhost import TrustedHostMiddleware
from backend.coach import ask
from backend.coach_chat import ask_coach, coach_status
from backend.security import require_local
from backend.reminders import router

ROOT = Path(__file__).resolve().parent
log = logging.getLogger("nowra")
log.setLevel(logging.INFO)
handler = RotatingFileHandler(ROOT / "nowra.log", maxBytes=500000, backupCount=2)
handler.setFormatter(logging.Formatter("%(asctime)s %(levelname)s %(message)s"))
log.addHandler(handler)
app = FastAPI(
    docs_url=None,
    redoc_url=None,
    openapi_url=None,
    telemetry={"logs": False},
)
app.add_middleware(TrustedHostMiddleware, allowed_hosts=["localhost", "127.0.0.1"])
app.mount("/assets", StaticFiles(directory=ROOT / "frontend"), name="assets")
app.include_router(router)

@app.middleware("http")
async def protect(request: Request, call_next):
    ident = uuid.uuid4().hex[:12]
    start = time.monotonic()
    if request.url.path.startswith("/api/") and request.method == "POST":
        try:
            require_local(request)
        except Exception:
            return JSONResponse({"error":"Local requests only"}, status_code=403)
        if request.headers.get("content-type", "").split(";")[0].strip().lower() != "application/json":
            return JSONResponse({"error":"JSON required"}, status_code=415)
        if len(await request.body()) > 262144:
            return JSONResponse({"error":"Request too large"}, status_code=413)
    try:
        response = await call_next(request)
    except Exception as exc:
        log.error("%s internal error %s", ident, type(exc).__name__)
        response = JSONResponse({"error":"Internal error", "request_id":ident}, status_code=500)
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "DENY"
    response.headers["Referrer-Policy"] = "no-referrer"
    response.headers["X-Request-ID"] = ident
    response.headers["Cache-Control"] = "no-store"
    response.headers["Content-Security-Policy"] = "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data: blob: https:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'"
    if request.url.path.startswith("/api/"):
        log.info("%s %s %s %s %dms", ident, request.method, request.url.path, response.status_code, (time.monotonic()-start)*1000)
    return response

@app.get("/")
def home():
    return FileResponse(ROOT / "frontend/index.html")

@app.post("/api/coach")
def coach(data: dict, request: Request):
    require_local(request)
    return ask_coach(data)

@app.post("/api/academic")
def academic(data: dict, request: Request):
    require_local(request)
    return ask(data, True)

@app.get("/api/ai-status")
def ai_status():
    return coach_status()
