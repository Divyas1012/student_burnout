"""
core/config.py
Centralized environment-based configuration for MindPulse AI.
"""

import os
import secrets
from pathlib import Path
from typing import List


BASE_DIR = Path(__file__).resolve().parent.parent.parent  # backend/
PROJECT_ROOT = BASE_DIR.parent
DEFAULT_DB_PATH = BASE_DIR / "burnout_system.db"
SECRET_FILE_PATH = PROJECT_ROOT / ".mindpulse_secret"


def _load_env_file(env_path: Path) -> None:
    """Loads key=value pairs from a local .env file into os.environ if unset."""
    if not env_path.exists():
        return
    try:
        for raw_line in env_path.read_text(encoding="utf-8").splitlines():
            line = raw_line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, val = line.split("=", 1)
            key = key.strip()
            val = val.strip().strip('"').strip("'")
            if key and key not in os.environ:
                os.environ[key] = val
    except OSError:
        pass


_load_env_file(PROJECT_ROOT / ".env")


def _load_or_create_secret_key() -> str:
    env_key = os.getenv("MINDPULSE_SECRET_KEY") or os.getenv("SECRET_KEY")
    if env_key and len(env_key.strip()) >= 16:
        return env_key.strip()

    try:
        if SECRET_FILE_PATH.exists():
            stored = SECRET_FILE_PATH.read_text(encoding="utf-8").strip()
            if len(stored) >= 32:
                return stored
        generated = secrets.token_hex(32)
        SECRET_FILE_PATH.write_text(generated, encoding="utf-8")
        return generated
    except OSError:
        return secrets.token_hex(32)


def _parse_origins(raw: str) -> List[str]:
    return [origin.strip() for origin in raw.split(",") if origin.strip()]


class Settings:
    APP_NAME: str = "MindPulse AI — Student Burnout & Mental Health Risk Prediction System"
    APP_VERSION: str = "2.0.0"

    HOST: str = os.getenv("HOST", "127.0.0.1")
    PORT: int = int(os.getenv("PORT", "8080"))

    DATABASE_URL: str = os.getenv("DATABASE_URL", f"sqlite:///{DEFAULT_DB_PATH}")

    SECRET_KEY: str = _load_or_create_secret_key()
    ACCESS_TOKEN_EXPIRE_MINUTES: int = int(os.getenv("ACCESS_TOKEN_EXPIRE_MINUTES", "720"))  # 12h

    ALLOWED_ORIGINS: List[str] = _parse_origins(
        os.getenv(
            "ALLOWED_ORIGINS",
            "http://127.0.0.1:8080,http://localhost:8080,http://127.0.0.1:8000,http://localhost:8000"
        )
    )

    AUTO_SEED_DEMO_DATA: bool = os.getenv("AUTO_SEED_DEMO_DATA", "true").lower() in ("1", "true", "yes")
    LOG_LEVEL: str = os.getenv("LOG_LEVEL", "INFO").upper()


settings = Settings()
