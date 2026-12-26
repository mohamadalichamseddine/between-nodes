package indexer;

import com.mongodb.ConnectionString;
import com.mongodb.client.MongoClients;
import com.mongodb.client.MongoDatabase;

final class Mongo {
    /** Connects to the database that the address names. */
    static MongoDatabase connect(String url) {
        var address = new ConnectionString(url);
        return MongoClients.create(address).getDatabase(address.getDatabase());
    }
}
