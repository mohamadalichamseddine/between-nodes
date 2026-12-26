"""A lock per payout account, shared by all instances."""
import time
import uuid

from . import config
from .shared_store import SharedStore


class AccountLock:
    def __init__(self, store: SharedStore, key: str, owner: str):
        self.store = store
        self.key = key
        self.owner = owner

    def release(self) -> bool:
        """Returns False when the lock was no longer ours."""
        return self.store.delete_if_equal(self.key, self.owner)


def lock_account(store: SharedStore, account_id: str) -> AccountLock | None:
    """Locks a payout account, waiting for its turn. Returns None when the turn didn't come in time."""
    key = f"payout:lock:{account_id}"
    owner = str(uuid.uuid4())
    give_up_at = time.monotonic() + config.LOCK_WAIT

    while not store.create(key, owner, config.LOCK_TTL):
        if time.monotonic() >= give_up_at:
            return None
        time.sleep(config.LOCK_RETRY)
    return AccountLock(store, key, owner)
