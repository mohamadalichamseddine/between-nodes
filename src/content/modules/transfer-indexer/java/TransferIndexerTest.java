package indexer;

import static indexer.Fixtures.ALICE;
import static indexer.Fixtures.BOB;
import static indexer.Fixtures.CAROL;
import static indexer.Fixtures.TOKEN;
import static indexer.Fixtures.transferLog;
import static org.junit.jupiter.api.Assertions.assertEquals;

import com.github.fppt.jedismock.RedisServer;
import com.mongodb.client.MongoClients;
import com.mongodb.client.MongoDatabase;
import java.io.IOException;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.testcontainers.containers.MongoDBContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import redis.clients.jedis.JedisPooled;

/** The tests, with a real MongoDB in a container and a fake Redis (JUnit). */
@Testcontainers
class TransferIndexerTest {
    @Container
    static final MongoDBContainer MONGO = new MongoDBContainer("mongo:8");
    static final IndexerConfig CONFIG = new IndexerConfig(TOKEN, 500, 12);
    static BalanceCache cache;

    MongoDatabase db;

    @BeforeAll
    static void startRedis() throws IOException {
        RedisServer redis = RedisServer.newRedisServer().start();
        cache = new BalanceCache(new JedisPooled(redis.getHost(), redis.getBindPort()));
    }

    @BeforeEach
    void newDatabase() {
        db = MongoClients.create(MONGO.getConnectionString()).getDatabase("t" + UUID.randomUUID());
    }

    @Test
    void resumesFromTheSavedPositionAfterARestart() {
        var provider = new Fixtures.FakeProvider(1_000, List.of(transferLog(10, 0, ALICE, BOB, 5)));
        var cursor = new MemoryCursorStore(0);

        new TransferIndexer(provider, db, cursor, cache, CONFIG).runOnce();
        new TransferIndexer(provider, db, cursor, cache, CONFIG).runOnce();

        assertEquals(988, cursor.get(TOKEN));
    }

    @Test
    void replayingARangeLeavesTheDataUnchanged() {
        var provider = new Fixtures.FakeProvider(1_000,
                List.of(transferLog(10, 0, ALICE, BOB, 5), transferLog(10, 1, BOB, CAROL, 2)));
        var cursor = new MemoryCursorStore(0);
        var indexer = new TransferIndexer(provider, db, cursor, cache, CONFIG);

        indexer.runOnce();
        cursor.set(TOKEN, -1);   // as if we had crashed before saving the position
        indexer.runOnce();

        assertEquals(2, db.getCollection("transfers").countDocuments());
    }
}
