from app.config import Settings


def test_publishable_key_is_not_a_server_key():
    settings = Settings(
        supabase_url="https://example.supabase.co",
        supabase_service_role_key="sb_publishable_public",
    )
    assert settings.supabase_key_is_server is False
    assert settings.supabase_configured is False


def test_secret_key_is_a_server_key():
    settings = Settings(
        supabase_url="https://example.supabase.co",
        supabase_service_role_key="sb_secret_server",
    )
    assert settings.supabase_key_is_server is True
    assert settings.supabase_configured is True


def test_legacy_service_role_jwt_is_detected():
    # header.payload.signature; payload is only decoded, never verified here.
    payload = "eyJyb2xlIjoic2VydmljZV9yb2xlIn0"  # {"role":"service_role"}
    settings = Settings(
        supabase_url="https://example.supabase.co",
        supabase_service_role_key=f"eyJhbGciOiJIUzI1NiJ9.{payload}.sig",
    )
    assert settings.supabase_configured is True
