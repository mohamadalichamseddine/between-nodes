package indexer;

import com.mongodb.client.MongoDatabase;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import redis.clients.jedis.JedisPooled;

/** Starts the indexer and calls it in an endless loop. */
public class IndexerMain {
    private static final Logger log = LoggerFactory.getLogger(IndexerMain.class);

    public static void main(String[] args) throws InterruptedException {
        Provider provider = new HttpProvider(Env.required("RPC_URL"));
        MongoDatabase db = Mongo.connect(Env.MONGO_URL);
        BalanceCache cache = new BalanceCache(new JedisPooled(Env.REDIS_URL));
        Indexes.ensure(db);

        CursorStore cursor = new MongoCursorStore(db, Env.number("START_BLOCK", 0));
        var config = new IndexerConfig(Env.required("TOKEN_ADDRESS").toLowerCase(),
                Env.number("BATCH_SIZE", 500), Env.number("CONFIRMATIONS", 12));
        var indexer = new TransferIndexer(provider, db, cursor, cache, config);

        while (true) {
            try {
                long blocks = indexer.runOnce();
                if (blocks == 0) Thread.sleep(4_000);
            } catch (RuntimeException e) {
                log.error("batch failed, trying again", e);
                Thread.sleep(4_000);
            }
        }
    }
}
