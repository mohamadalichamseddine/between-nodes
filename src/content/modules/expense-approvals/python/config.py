"""Settings, from environment variables."""
import os
from dataclasses import dataclass


@dataclass(frozen=True)
class Settings:
    primary_url: str = os.getenv("PRIMARY_URL", "postgresql://app@pg-1/expenses")
    replica_url: str = os.getenv("REPLICA_URL", "postgresql://app@pg-2/expenses")
    provider_url: str = os.getenv("PROVIDER_URL", "https://api.payments.example")
    provider_timeout: float = float(os.getenv("PROVIDER_TIMEOUT", "10"))   # seconds
    mail_url: str = os.getenv("MAIL_URL", "http://mail-service")
    max_waiting: int = 5     # expenses one employee may have waiting for a decision
    batch_size: int = 10     # expenses paid back in one go


settings = Settings()
