package booking;

import static com.mongodb.client.model.Filters.and;
import static com.mongodb.client.model.Filters.eq;
import static com.mongodb.client.model.Filters.lt;
import static com.mongodb.client.model.Updates.combine;
import static com.mongodb.client.model.Updates.set;

import com.mongodb.client.ClientSession;
import com.mongodb.client.result.UpdateResult;
import java.util.Date;
import java.util.function.Function;
import org.bson.Document;

/**
 * A background worker that frees the seats of holds nobody paid for in time.
 *
 * <p>It runs every 30 seconds, as 2 instances so that one can fail.
 */
final class Expirer {
    static int releaseExpiredHolds() {
        Date now = new Date();
        int released = 0;
        for (Document hold : Database.HOLDS.find(and(eq("status", "active"), lt("expires_at", now)))) {
            Function<ClientSession, Integer> attempt = session -> {
                // Still active? The other expirer may have done it.
                UpdateResult done = Database.HOLDS.updateOne(session,
                        and(eq("_id", hold.get("_id")), eq("status", "active")),
                        set("status", "expired"));
                if (done.getModifiedCount() == 0) return 0;
                // Only seats this hold still has.
                Database.SEATS.updateMany(session,
                        and(eq("hold_id", hold.get("_id")), eq("status", "held")),
                        combine(set("status", "available"), set("hold_id", null), set("held_until", null)));
                return 1;
            };

            try (ClientSession session = Database.CLIENT.startSession()) {
                released += session.withTransaction(() -> attempt.apply(session));
            }
        }
        return released;
    }
}
