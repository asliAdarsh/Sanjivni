import base64
import json
from functools import lru_cache

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Runtime configuration. All values overridable via environment."""

    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    supabase_url: str = ""
    supabase_service_role_key: str = ""
    cors_origins: str = "*"

    overpass_url: str = "https://overpass-api.de/api/interpreter"
    nominatim_url: str = "https://nominatim.openstreetmap.org"
    osrm_url: str = "https://router.project-osrm.org"

    http_timeout_seconds: float = 30.0
    region_radius_m: int = 25000
    region_min_cache_features: int = 1

    scheduler_enabled: bool = True
    deadman_interval_seconds: int = 60
    outbox_interval_seconds: int = 30
    road_block_interval_seconds: int = 600

    sms_webhook_url: str = ""
    sms_webhook_token: str = ""

    @property
    def allowed_origins(self) -> list[str]:
        raw = self.cors_origins.strip()
        if raw == "*" or not raw:
            return ["*"]
        return [origin.strip() for origin in raw.split(",") if origin.strip()]

    @property
    def supabase_key_is_server(self) -> bool:
        """True for sb_secret_* or a legacy JWT with role=service_role."""
        key = self.supabase_service_role_key.strip()
        if not key:
            return False
        if key.startswith("sb_secret_"):
            return True
        if key.startswith("sb_publishable_"):
            return False
        try:
            payload = key.split(".")[1]
            payload += "=" * (-len(payload) % 4)
            claims = json.loads(base64.urlsafe_b64decode(payload))
            return claims.get("role") == "service_role"
        except (IndexError, ValueError, json.JSONDecodeError):
            return False

    @property
    def supabase_configured(self) -> bool:
        return bool(
            self.supabase_url and self.supabase_service_role_key and self.supabase_key_is_server
        )


@lru_cache
def get_settings() -> Settings:
    return Settings()
