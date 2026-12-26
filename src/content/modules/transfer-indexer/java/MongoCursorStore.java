package indexer;

import static com.mongodb.client.model.Filters.eq;

import com.mongodb.client.MongoDatabase;
import com.mongodb.client.model.UpdateOptions;
import java.util.Date;
import org.bson.Document;

final class MongoCursorStore implements CursorStore {
    private final MongoDatabase db;
    private final long startBlock;

    MongoCursorStore(MongoDatabase db, long startBlock) {
        this.db = db;
        this.startBlock = startBlock;
    }

    @Override
    public long get(String key) {
        Document doc = db.getCollection("cursors").find(eq("_id", key)).first();
        return doc == null ? startBlock - 1 : doc.getLong("block");
    }

    @Override
    public void set(String key, long block) {
        db.getCollection("cursors").updateOne(
                eq("_id", key),
                new Document("$set", new Document("block", block).append("updatedAt", new Date())),
                new UpdateOptions().upsert(true));
    }
}
