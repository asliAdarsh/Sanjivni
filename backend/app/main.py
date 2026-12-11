from __future__ import annotations

import logging
import os
from contextlib import asynccontextmanager
from datetime import datetime, timezone

import httpx
from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from .config import get_settings
from .routers import camps, region_sync, routing
from .schemas import HealthResponse
from .services.scheduler import start_scheduler
from .services.supabase import SupabaseClient, SupabaseError, SupabaseNotConfigured

logging.basicConfig(level=os.getenv("LOG_LEVEL", "INFO"))
log = logging.getLogger("sanjivni")


@asynccontextmanager
async def lifespan(app: FastAPI):
    settings = get_settings()
    http = httpx.AsyncClient(timeout=settings.http_timeout_seconds)
    supabase = SupabaseClient(settings, http=http)
    app.state.settings = settings
    app.state.http = http
    app.state.supabase = supabase
    app.state.scheduler = None

    if settings.scheduler_enabled:
        app.state.scheduler = start_scheduler(settings, supabase, http)

    if (
        settings.supabase_url
        and settings.supabase_service_role_key
        and not settings.supabase_configured
    ):
        log.error(
            "SUPABASE_SERVICE_ROLE_KEY is a publishable/anon key. Use the secret key "
            "(sb_secret_...) or the legacy service_role JWT; backend writes and dead-man "
            "escalation are disabled until then."
        )

    log.info("Sanjivni API ready (supabase=%s)", settings.supabase_configured)
    try:
        yield
    finally:
        scheduler = app.state.scheduler
        if scheduler:
            scheduler.shutdown(wait=False)
        await http.aclose()


def create_app() -> FastAPI:
    app = FastAPI(
        title="Sanjivni API",
        version="1.0.0",
        description="Region sync (Overpass + PostGIS), camp burn-rate, OSRM routing avoiding hazards.",
        lifespan=lifespan,
    )
    settings = get_settings()
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.allowed_origins,
        allow_credentials=False,
        allow_methods=["GET", "POST", "PATCH", "OPTIONS"],
        allow_headers=["*"],
    )

    app.include_router(region_sync.router)
    app.include_router(camps.router)
    app.include_router(routing.router)

    @app.exception_handler(SupabaseNotConfigured)
    async def _not_configured(_: Request, exc: SupabaseNotConfigured) -> JSONResponse:
        return JSONResponse(status_code=503, content={"detail": str(exc)})

    @app.exception_handler(SupabaseError)
    async def _supabase_error(_: Request, exc: SupabaseError) -> JSONResponse:
        return JSONResponse(status_code=502, content={"detail": str(exc)})

    @app.get("/", include_in_schema=False)
    async def root() -> dict[str, str]:
        return {"service": "sanjivni-api", "docs": "/docs", "health": "/health"}

    @app.get("/health", response_model=HealthResponse)
    async def health(request: Request) -> HealthResponse:
        scheduler = getattr(request.app.state, "scheduler", None)
        supabase = getattr(request.app.state, "supabase", None)
        return HealthResponse(
            status="ok",
            supabase_configured=bool(supabase and supabase.configured),
            scheduler_running=bool(scheduler and scheduler.running),
            time=datetime.now(timezone.utc).isoformat(),
        )

    return app


app = create_app()
