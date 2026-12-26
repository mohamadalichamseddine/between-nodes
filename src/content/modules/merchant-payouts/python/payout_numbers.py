from .bank import Bank
from .shared_store import SharedStore


class PayoutNumbers:
    """Hands out payout numbers. Use it only while holding the account's lock."""

    def __init__(self, store: SharedStore, bank: Bank):
        self.store = store
        self.bank = bank

    def take(self, account_id: str) -> int:
        """The number the bank expects next, or our own next number if we are further ahead."""
        expected = self.bank.next_number(account_id)
        ours = int(self.store.read(self.key(account_id)) or 0)
        number = max(expected, ours)
        self.store.write(self.key(account_id), str(number + 1))
        return number

    def give_back(self, account_id: str, number: int) -> None:
        """Frees the number of a payout that the bank never received."""
        self.store.write(self.key(account_id), str(number))

    def key(self, account_id: str) -> str:
        return f"payout:next-number:{account_id}"
