"""A fake blockchain for the tests."""
from .provider import Block, Log, Provider

TOKEN = "0x00000000000000000000000000000000000000aa"
ALICE = "0x1111111111111111111111111111111111111111"
BOB = "0x2222222222222222222222222222222222222222"
CAROL = "0x3333333333333333333333333333333333333333"


def transfer_log(block_number: int, index: int, sender: str, receiver: str, amount: int) -> Log:
    """A transfer as the chain reports it. Transfers in the same block share a transaction."""
    return Log(
        block_number=block_number,
        index=index,
        transaction_hash=f"0x{block_number:064x}",
        topics=["Transfer", "0x" + sender[2:].rjust(64, "0"), "0x" + receiver[2:].rjust(64, "0")],
        data=f"0x{amount:064x}",
    )


class FakeProvider(Provider):
    def __init__(self, head: int, logs: list[Log]):
        self._head = head
        self._logs = logs

    async def get_block_number(self) -> int:
        return self._head

    async def get_logs(self, token: str, topic: str, from_block: int, to_block: int) -> list[Log]:
        return [log for log in self._logs if from_block <= log.block_number <= to_block]

    async def get_block(self, number: int) -> Block:
        return Block(number, timestamp=1_700_000_000 + number * 12)
