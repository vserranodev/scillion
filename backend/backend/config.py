from pydantic_settings import BaseSettings

# Load backend --> uvicorn api.main:app --reload


class Settings(BaseSettings):
    DATABASE_URL: str
    SECRET_KEY: str 
    DEBUG: bool

    class Config:
        env_file = ".env"

settings = Settings()