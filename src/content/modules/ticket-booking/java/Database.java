package booking;

import com.mongodb.ConnectionString;
import com.mongodb.MongoClientSettings;
import com.mongodb.WriteConcern;
import com.mongodb.client.MongoClient;
import com.mongodb.client.MongoClients;
import com.mongodb.client.MongoCollection;
import com.mongodb.client.MongoDatabase;
import org.bson.Document;

/** One MongoClient per instance, shared by every request that instance handles. */
final class Database {
    // W1: a write counts as done as soon as the primary has it,
    // without waiting for the secondaries. Chosen to keep checkout fast.
    static final MongoClient CLIENT = MongoClients.create(MongoClientSettings.builder()
            .applyConnectionString(new ConnectionString(Config.MONGO_URI))
            .writeConcern(WriteConcern.W1)
            .build());
    private static final MongoDatabase DB = CLIENT.getDatabase(Config.DATABASE);

    // { _id, name, starts_at, max_tickets_per_customer }
    static final MongoCollection<Document> EVENTS = DB.getCollection("events");
    // { _id: "evt42:A-12", event_id, status, hold_id, held_until, order_id }
    static final MongoCollection<Document> SEATS = DB.getCollection("seats");
    // { _id, event_id, customer_id, seat_ids, status, expires_at }
    static final MongoCollection<Document> HOLDS = DB.getCollection("holds");
    // { _id, event_id, customer_id, seat_ids, payment_id, status }
    static final MongoCollection<Document> ORDERS = DB.getCollection("orders");

    // seats.status: "available" -> "held" -> "sold"   (or back to "available" when a hold expires)
    // holds.status: "active" -> "converted"           (paid in time) or "expired"
}
