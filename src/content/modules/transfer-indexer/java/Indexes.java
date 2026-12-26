package indexer;

import static com.mongodb.client.model.Indexes.ascending;

import com.mongodb.client.MongoDatabase;
import com.mongodb.client.model.IndexOptions;

final class Indexes {
    static void ensure(MongoDatabase db) {
        db.getCollection("transfers").createIndex(ascending("txHash", "logIndex"), new IndexOptions().unique(true));
        db.getCollection("balances").createIndex(ascending("address"), new IndexOptions().unique(true));
    }
}
