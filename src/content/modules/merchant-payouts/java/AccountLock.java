package payouts;

import java.time.Instant;
import java.util.UUID;

/** A lock on a payout account, shared by all instances. */
final class AccountLock {
    private final SharedStore store;
    private final String key;
    private final String owner;

    private AccountLock(SharedStore store, String key, String owner) {
        this.store = store;
        this.key = key;
        this.owner = owner;
    }

    /** Locks a payout account, waiting for its turn. Returns null when the turn didn't come in time. */
    static AccountLock lockAccount(SharedStore store, String accountId) throws InterruptedException {
        String key = "payout:lock:" + accountId;
        String owner = UUID.randomUUID().toString();
        Instant giveUpAt = Instant.now().plus(Config.LOCK_WAIT);

        while (!store.create(key, owner, Config.LOCK_TTL)) {
            if (Instant.now().isAfter(giveUpAt)) return null;
            Thread.sleep(Config.LOCK_RETRY);
        }
        return new AccountLock(store, key, owner);
    }

    /** Returns false when the lock was no longer ours. */
    boolean release() {
        return store.deleteIfEqual(key, owner);
    }
}
