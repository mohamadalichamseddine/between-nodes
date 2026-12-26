"""Sending one payout through all gateways."""
from concurrent.futures import Future, ThreadPoolExecutor, wait
from dataclasses import dataclass

from .bank import SignedInstruction
from .gateways import Gateway, GatewayError

threads = ThreadPoolExecutor(max_workers=200)


@dataclass(frozen=True)
class Answer:
    gateway: str
    accepted: bool
    code: str | None = None


def submit(gateways: list[Gateway], instruction: SignedInstruction, timeout: float) -> list[Answer]:
    """Sends the instruction through every gateway and reports what each one answered."""
    futures = [threads.submit(gateway.send, instruction) for gateway in gateways]
    wait(futures, timeout=timeout)
    return [to_answer(gateway.name, future) for gateway, future in zip(gateways, futures)]


def to_answer(gateway: str, future: Future) -> Answer:
    if not future.done():
        return Answer(gateway, accepted=False, code="GATEWAY_TIMEOUT")

    error = future.exception()
    if error is None:
        return Answer(gateway, accepted=True)

    code = error.code if isinstance(error, GatewayError) else "CONNECTION_LOST"
    # Another gateway was faster: the bank already has this very instruction.
    if code == "DUPLICATE_INSTRUCTION":
        return Answer(gateway, accepted=True)
    return Answer(gateway, accepted=False, code=code)
