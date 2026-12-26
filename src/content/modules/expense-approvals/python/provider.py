"""The payment provider, which moves the money to an employee's bank account."""
import httpx

from .config import settings


def pay(employee_id: int, amount_cents: int, key: str) -> None:
    """Pays an employee. Raises an error if the provider refuses or doesn't answer in time."""
    response = httpx.post(
        f"{settings.provider_url}/payments",
        json={"recipient": f"employee-{employee_id}", "amount_cents": amount_cents},
        headers={"Idempotency-Key": key},
        timeout=settings.provider_timeout,
    )
    response.raise_for_status()
