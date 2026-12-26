package booking;

import java.time.Duration;

/** Settings for the booking service, read once at startup. */
final class Config {
    // Three MongoDB servers form one replica set named "rs0":
    // one primary takes the writes, two secondaries keep copies.
    static final String MONGO_URI = System.getenv().getOrDefault("MONGO_URI",
            "mongodb://db-1:27017,db-2:27017,db-3:27017/?replicaSet=rs0");
    static final String DATABASE = "ticketing";
    static final Duration HOLD_TIME = Duration.ofMinutes(10);   // a hold keeps seats for the customer while they pay
    static final int DEFAULT_MAX_TICKETS_PER_CUSTOMER = 4;
}
