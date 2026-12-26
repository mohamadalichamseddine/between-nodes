"""Emails, sent by another service of the company."""
import httpx

from .config import settings


def send(employee_id: int, text: str) -> None:
    httpx.post(f"{settings.mail_url}/emails", json={"employee_id": employee_id, "text": text}, timeout=2)
