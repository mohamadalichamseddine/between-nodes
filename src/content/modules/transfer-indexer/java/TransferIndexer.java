package indexer;

import static com.mongodb.client.model.Filters.and;
import static com.mongodb.client.model.Filters.eq;
import static com.mongodb.client.model.Updates.inc;

import com.mongodb.client.MongoCollection;
import com.mongodb.client.MongoDatabase;
import com.mongodb.client.model.UpdateOptions;
import java.util.List;
import java.util.Set;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.Executors;
import java.util.function.Function;
import org.bson.Document;
import org.bson.types.Decimal128;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

/** One batch: fetch, decode, store, update balances, save the position. */
final class TransferIndexer {
    private static final Logger log = LoggerFactory.getLogger(TransferIndexer.class);
    /** The hash of "Transfer(address,address,uint256)". */
    private static final String TRANSFER_TOPIC = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
    private static final UpdateOptions UPSERT = new UpdateOptions().upsert(true);

    private final Provider provider;
    private final MongoDatabase db;
    private final CursorStore cursor;
    private final BalanceCache cache;
    private final IndexerConfig config;

    TransferIndexer(Provider provider, MongoDatabase db, CursorStore cursor, BalanceCache cache, IndexerConfig config) {
        this.provider = provider;
        this.db = db;
        this.cursor = cursor;
        this.cache = cache;
        this.config = config;
    }

    /** Indexes one batch. Returns the number of blocks covered (0 when caught up). */
    long runOnce() {
        long head = provider.getBlockNumber();
        long safeHead = head - config.confirmations();
        long last = cursor.get(config.token());
        long fromBlock = last + 1;
        long toBlock = Math.min(last + config.batchSize(), safeHead);
        if (fromBlock > toBlock) return 0;

        List<Log> logs = provider.getLogs(config.token(), TRANSFER_TOPIC, fromBlock, toBlock);

        Set<String> touched = ConcurrentHashMap.newKeySet();
        try {
            List<TransferEvent> events = allAtOnce(logs, this::decode);
            allAtOnce(events, event -> apply(event, touched));
            cache.invalidateMany(touched);
        } finally {
            cursor.set(config.token(), toBlock);
        }

        log.info("blocks {}-{} indexed, {} transfers", fromBlock, toBlock, logs.size());
        return toBlock - fromBlock + 1;
    }

    /** Runs the work for every item at the same time, each on a virtual thread of its own, and waits for the results. */
    private static <A, B> List<B> allAtOnce(List<A> items, Function<A, B> work) {
        try (var threads = Executors.newVirtualThreadPerTaskExecutor()) {
            var running = items.stream().map(item -> CompletableFuture.supplyAsync(() -> work.apply(item), threads)).toList();
            return running.stream().map(CompletableFuture::join).toList();
        }
    }

    /** Turns a raw log into a transfer we can store. */
    private TransferEvent decode(Log raw) {
        Block block = provider.getBlock(raw.blockNumber());
        return new TransferEvent(
                raw.transactionHash(),
                raw.index(),
                raw.blockNumber(),
                block.timestamp(),
                "0x" + raw.topics().get(1).substring(26),
                "0x" + raw.topics().get(2).substring(26),
                Units.formatAmount(raw.data()));
    }

    /** Stores the transfer once, then moves its amount between the two balances. */
    private boolean apply(TransferEvent event, Set<String> touched) {
        db.getCollection("transfers").updateOne(
                and(eq("txHash", event.txHash()), eq("logIndex", event.logIndex())),
                new Document("$setOnInsert", event.details()),
                UPSERT);

        MongoCollection<Document> balances = db.getCollection("balances");
        Decimal128 amount = Decimal128.parse(event.amount());
        Decimal128 negated = Decimal128.parse("-" + event.amount());
        balances.updateOne(eq("address", event.sender()), inc("balance", negated), UPSERT);
        balances.updateOne(eq("address", event.receiver()), inc("balance", amount), UPSERT);

        touched.add(event.sender());
        return touched.add(event.receiver());
    }
}
