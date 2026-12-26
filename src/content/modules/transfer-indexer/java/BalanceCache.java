package indexer;

import java.math.BigInteger;
import java.util.Collection;
import redis.clients.jedis.JedisPooled;
import redis.clients.jedis.params.SetParams;

/** A copy of the balances in Redis, so the Balance API doesn't ask MongoDB every time. */
final class BalanceCache {
    static final int BALANCE_TTL_SECONDS = 300;

    private final JedisPooled redis;

    BalanceCache(JedisPooled redis) {
        this.redis = redis;
    }

    /** Returns null when the balance isn't cached. */
    BigInteger get(String address) {
        String raw = redis.get(key(address));
        return raw == null ? null : new BigInteger(raw);
    }

    void set(String address, BigInteger balance) {
        redis.set(key(address), balance.toString(), SetParams.setParams().nx());
    }

    void invalidateMany(Collection<String> addresses) {
        if (addresses.isEmpty()) return;
        redis.del(addresses.stream().map(BalanceCache::key).toArray(String[]::new));
    }

    private static String key(String address) {
        return "bal:" + address;
    }
}
