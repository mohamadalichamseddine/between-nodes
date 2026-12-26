package payouts;

/** Hands out payout numbers. Use it only while holding the account's lock. */
final class PayoutNumbers {
    private final SharedStore store;
    private final Bank bank;

    PayoutNumbers(SharedStore store, Bank bank) {
        this.store = store;
        this.bank = bank;
    }

    /** The number the bank expects next, or our own next number if we are further ahead. */
    int take(String accountId) {
        int expected = bank.nextNumber(accountId);
        String ours = store.read(key(accountId));
        int number = ours == null ? expected : Math.max(expected, Integer.parseInt(ours));
        store.write(key(accountId), String.valueOf(number + 1));
        return number;
    }

    /** Frees the number of a payout that the bank never received. */
    void giveBack(String accountId, int number) {
        store.write(key(accountId), String.valueOf(number));
    }

    private static String key(String accountId) {
        return "payout:next-number:" + accountId;
    }
}
