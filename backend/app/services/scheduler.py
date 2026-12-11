"""APScheduler jobs: dead-man escalation, alert delivery, road block expiry."""

from __future__ import annotations

import logging

import httpx
from apscheduler.schedulers.asyncio import AsyncIOScheduler
from apscheduler.triggers.interval import IntervalTrigger

from ..config import Settings
from .alerts import _log_schema_error, deliver_pending, run_escalation
from .supabase import SupabaseClient, SupabaseError, SupabaseNotConfigured

log = logging.getLogger("sanjivni.scheduler")


def start_scheduler(
    settings: Settings, supabase: SupabaseClient, http: httpx.AsyncClient
) -> AsyncIOScheduler | None:
    if not settings.supabase_configured:
        log.warning("scheduler disabled: Supabase service credentials missing")
        return None

    scheduler = AsyncIOScheduler(timezone="UTC")

    async def escalate() -> None:
        try:
            created = await run_escalation(supabase)
            if created:
                log.warning("dead-man escalation created %s beacon(s)", created)
        except SupabaseError as exc:
            _log_schema_error("deadman escalation", exc)
        except SupabaseNotConfigured as exc:
            log.warning("escalation tick failed: %s", exc)

    async def outbox() -> None:
        try:
            stats = await deliver_pending(supabase, settings, http)
            if any(stats.values()):
                log.info("alert outbox: %s", stats)
        except SupabaseError as exc:
            _log_schema_error("alert outbox", exc)
        except SupabaseNotConfigured as exc:
            log.warning("outbox tick failed: %s", exc)

    async def expire() -> None:
        try:
            await supabase.rpc("expire_road_blocks")
        except SupabaseError as exc:
            _log_schema_error("road-block expiry", exc)
        except SupabaseNotConfigured as exc:
            log.warning("road-block expiry tick failed: %s", exc)

    scheduler.add_job(
        escalate,
        IntervalTrigger(seconds=settings.deadman_interval_seconds),
        id="deadman-escalate",
        max_instances=1,
        coalesce=True,
        misfire_grace_time=settings.deadman_interval_seconds,
    )
    scheduler.add_job(
        outbox,
        IntervalTrigger(seconds=settings.outbox_interval_seconds),
        id="alert-outbox",
        max_instances=1,
        coalesce=True,
        misfire_grace_time=settings.outbox_interval_seconds,
    )
    scheduler.add_job(
        expire,
        IntervalTrigger(seconds=settings.road_block_interval_seconds),
        id="road-block-expiry",
        max_instances=1,
        coalesce=True,
    )
    scheduler.start()
    log.info("scheduler started (dead-man every %ss)", settings.deadman_interval_seconds)
    return scheduler
