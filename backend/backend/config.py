from pathlib import Path
from pydantic_settings import BaseSettings, SettingsConfigDict

ROOT = Path(__file__).resolve().parents[2]
ENV_FILE = ROOT / ".env"


class Settings(BaseSettings):
    DATABASE_URL: str
    SECRET_KEY: str
    DEBUG: bool
    NEXT_PUBLIC_API_BASE_URL: str

    # Read the single .env file from the repository root.
    model_config = SettingsConfigDict(
        env_file=ENV_FILE,
        extra="ignore",
    )

settings = Settings()