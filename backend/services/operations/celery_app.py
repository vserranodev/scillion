from celery import Celery
from backend.config import settings

celery = Celery(
    "operations",
    broker=settings.REDIS_URL,
    backend=settings.REDIS_URL,
    include=["services.operations.simulation", "services.operations.actions"],
)

celery.conf.update(
    task_serializer="json",
    result_serializer="json",
    accept_content=["json"],
    timezone="UTC",
    enable_utc=True,
)
