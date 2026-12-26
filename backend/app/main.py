"""
main.py
FastAPI Web Application Entry Point.
Configures CORS, registers API routers, sets up database schema & safe migrations,
provides consistent error handling, and serves the frontend PWA.
"""

from contextlib import asynccontextmanager
import os
import sys

# Ensure root directory is on Python path
PROJECT_ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
if PROJECT_ROOT not in sys.path:
    sys.path.insert(0, PROJECT_ROOT)

from fastapi import FastAPI, HTTPException, Request
from fastapi.encoders import jsonable_encoder
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

from .api import (
    analytics,
    announcements,
    assignments,
    auth,
    counselor,
    followups,
    messaging,
    notifications,
    predict,
    surveys,
    wellbeing,
)
from .core.config import settings
from .core.logging_config import logger
from .database import Base, SessionLocal, engine
from .db.migrations import run_safe_migrations
from .models import *  # noqa: F401,F403 - register ORM metadata
from .seed_data import seed_database_if_empty
from .services.auth_service import ensure_static_admin_user


@asynccontextmanager
async def lifespan(app: FastAPI):
    logger.info("Starting MindPulse AI web application...")
    Base.metadata.create_all(bind=engine)
    run_safe_migrations(engine)

    db = SessionLocal()
    try:
        if settings.AUTO_SEED_DEMO_DATA:
            seed_database_if_empty(db)
        ensure_static_admin_user(db)
    finally:
        db.close()

    logger.info("System startup initialization complete.")
    yield


app = FastAPI(
    title=settings.APP_NAME,
    description="Early-warning risk screening and intervention decision support for higher education.",
    version=settings.APP_VERSION,
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.ALLOWED_ORIGINS,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type", "Accept"],
)


@app.exception_handler(RequestValidationError)
async def validation_exception_handler(request: Request, exc: RequestValidationError):
    errors = jsonable_encoder(exc.errors())
    first_msg = errors[0].get("msg", "Invalid request payload.") if errors else "Invalid request payload."
    return JSONResponse(
        status_code=422,
        content={"detail": first_msg, "errors": errors},
    )


@app.exception_handler(Exception)
async def unhandled_exception_handler(request: Request, exc: Exception):
    logger.exception("Unhandled error on %s %s", request.method, request.url.path)
    return JSONResponse(
        status_code=500,
        content={"detail": "An unexpected internal error occurred."},
    )


# Register API Routers
app.include_router(auth.router)
app.include_router(predict.router)
app.include_router(surveys.router)
app.include_router(counselor.router)
app.include_router(analytics.router)
app.include_router(notifications.router)
app.include_router(messaging.router)
app.include_router(announcements.router)
app.include_router(followups.router)
app.include_router(wellbeing.router)
app.include_router(assignments.router)

# Frontend directories (single authoritative source)
FRONTEND_DIR = os.path.join(PROJECT_ROOT, "frontend")
STATIC_DIR = os.path.join(FRONTEND_DIR, "static")

if os.path.exists(STATIC_DIR):
    app.mount("/static", StaticFiles(directory=STATIC_DIR), name="static")


@app.middleware("http")
async def add_no_stale_static_cache_headers(request: Request, call_next):
    response = await call_next(request)
    path = request.url.path
    if path == "/" or path.startswith("/static/js/") or path.startswith("/static/css/"):
        response.headers["Cache-Control"] = "no-cache, must-revalidate"
    return response


@app.get("/health", tags=["System"])
def health_check():
    """Readiness probe endpoint."""
    return {"status": "ok", "version": settings.APP_VERSION}


@app.get("/", include_in_schema=False)
def serve_home():
    """Serves the main single-page dashboard."""
    index_path = os.path.join(STATIC_DIR, "index.html")
    if os.path.exists(index_path):
        return FileResponse(index_path)
    return {"message": "AI Student Burnout Risk Prediction API is running. Access docs at /docs"}


@app.get("/manifest.json", include_in_schema=False)
def serve_manifest():
    manifest_path = os.path.join(STATIC_DIR, "manifest.json")
    if os.path.exists(manifest_path):
        return FileResponse(manifest_path, media_type="application/manifest+json")
    raise HTTPException(status_code=404, detail="Manifest not found.")


@app.get("/sw.js", include_in_schema=False)
def serve_service_worker():
    sw_path = os.path.join(STATIC_DIR, "sw.js")
    if os.path.exists(sw_path):
        return FileResponse(
            sw_path,
            media_type="application/javascript",
            headers={"Service-Worker-Allowed": "/", "Cache-Control": "no-cache"},
        )
    raise HTTPException(status_code=404, detail="Service worker not found.")


@app.get("/offline.html", include_in_schema=False)
def serve_offline():
    offline_path = os.path.join(STATIC_DIR, "offline.html")
    if os.path.exists(offline_path):
        return FileResponse(offline_path)
    raise HTTPException(status_code=404, detail="Offline page not found.")
