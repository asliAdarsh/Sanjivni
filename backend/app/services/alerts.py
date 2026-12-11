"""Alert outbox delivery: free-tier generic webhook (SMS gateway / Telegram bridge)."""

from __future__ import annotations

import logging
from typing import Any

import httpx

from ..config import Settings
from .supabase import SupabaseClient, SupabaseError

log = logging.getLogger("sanjivni.alerts")
MAX_ATTEMPTS = 4
_schema_missing_logged = False


async def deliver_pending(
    supabase: SupabaseClient,
    settings: Settings,
    http: httpx.AsyncClient,
    limit: int = 20,
) -> dict[str, int]:
    stats = {"sent": 0, "skipped": 0, "failed": 0, "retried": 0}
    if not supabase.configured:
        return stats

    rows = await supabase.select(
        "alert_outbox",
        {"status": "eq.pending", "order": "created_at.asc", "limit": str(limit)},
        columns="id,recipient,body,attempts",
    )

    for row in rows:
        alert_id = row["id"]
        recipient = (row.get("recipient") or "").strip()
        attempts = int(row.get("attempts") or 0)

        if not recipient:
            await supabase.update(
                "alert_outbox",
                {"id": f"eq.{alert_id}"},
                {"status": "skipped", "last_error": "no recipient on file"},
            )
            stats["skipped"] += 1
            continue

        if not settings.sms_webhook_url:
            await supabase.update(
                "alert_outbox",
                {"id": f"eq.{alert_id}"},
                {"status": "skipped", "last_error": "SMS_WEBHOOK_URL not configured"},
            )
            stats["skipped"] += 1
            continue

        headers = {"Content-Type": "application/json"}
        if settings.sms_webhook_token:
            headers["Authorization"] = f"Bearer {settings.sms_webhook_token}"
        try:
            response = await http.post(
                settings.sms_webhook_url,
                json={"to": recipient, "message": row.get("body") or ""},
                headers=headers,
            )
            response.raise_for_status()
        except httpx.HTTPError as exc:
            attempts += 1
            target_status = "failed" if attempts >= MAX_ATTEMPTS else "pending"
            await supabase.update(
                "alert_outbox",
                {"id": f"eq.{alert_id}"},
                {"attempts": attempts, "status": target_status, "last_error": str(exc)[:400]},
            )
            stats["failed" if target_status == "failed" else "retried"] += 1
            continue

        await supabase.update(
            "alert_outbox",
            {"id": f"eq.{alert_id}"},
            {"status": "sent", "sent_at": _now_iso(), "attempts": attempts + 1},
        )
        stats["sent"] += 1

    return stats


def _now_iso() -> str:
    from datetime import datetime, timezone

    return datetime.now(timezone.utc).isoformat()


def _log_schema_error(prefix: str, exc: SupabaseError) -> None:
    global _schema_missing_logged
    text = str(exc)
    missing = any(marker in text for marker in ("PGRST205", "PGRST202", "Could not find the"))
    if missing:
        if not _schema_missing_logged:
            _schema_missing_logged = True
            log.error(
                "%s: Supabase schema is missing/deferred. Apply supabase/migrations "
                "(see supabase/README.md), then restart the API. First error: %s",
                prefix,
                text,
            )
        return
    log.warning("%s failed: %s", prefix, text)


async def run_escalation(supabase: SupabaseClient) -> int:
    """Server-side dead-man escalation (complements pg_cron; SKIP LOCKED safe)."""
    try:
        result: Any = await supabase.rpc("deadman_escalate")
        return int(result or 0)
    except SupabaseError as exc:
        _log_schema_error("deadman escalation", exc)
        return 0
