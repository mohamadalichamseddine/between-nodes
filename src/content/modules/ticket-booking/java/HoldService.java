package booking;

import static com.mongodb.client.model.Filters.and;
import static com.mongodb.client.model.Filters.eq;
import static com.mongodb.client.model.Filters.in;
import static com.mongodb.client.model.Updates.combine;
import static com.mongodb.client.model.Updates.set;

import com.mongodb.client.ClientSession;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Date;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.locks.ReentrantLock;
import java.util.function.Function;
import org.bson.Document;
import org.springframework.stereotype.Service;

/** Holding seats: step 1 of a booking. The customer then has 10 minutes to pay. */
@Service
class HoldService {
    static class SeatUnavailable extends RuntimeException {}

    static class TicketLimitReached extends RuntimeException {
        TicketLimitReached(String message) {
            super(message);
        }
    }

    // Makes sure two requests can't hold seats at the same moment.
    private static final ReentrantLock HOLD_LOCK = new ReentrantLock();

    Document holdSeats(String eventId, String customerId, List<String> seatIds) {
        String holdId = UUID.randomUUID().toString();
        Date expiresAt = Date.from(Instant.now().plus(Config.HOLD_TIME));

        Function<ClientSession, Document> attempt = session -> {
            // Runs inside the transaction. withTransaction may run it more than once.
            Document event = Database.EVENTS.find(session, eq("_id", eventId)).first();
            int limit = event.getInteger("max_tickets_per_customer", Config.DEFAULT_MAX_TICKETS_PER_CUSTOMER);

            // Rule 1: at most `limit` tickets per customer per event (held or bought).
            var mine = Database.HOLDS.find(session, and(
                    eq("event_id", eventId), eq("customer_id", customerId), in("status", "active", "converted")));
            int already = 0;
            for (Document hold : mine) already += hold.getList("seat_ids", String.class).size();
            if (already + seatIds.size() > limit) {
                throw new TicketLimitReached(already + " already held or bought, limit is " + limit);
            }

            // Rule 2: every requested seat must be free.
            List<Document> found = Database.SEATS.find(session, in("_id", seatIds)).into(new ArrayList<>());
            boolean allFree = found.stream().allMatch(seat -> seat.getString("status").equals("available"));
            if (found.size() != seatIds.size() || !allFree) {
                throw new SeatUnavailable();
            }

            Database.SEATS.updateMany(session,
                    in("_id", seatIds),
                    combine(set("status", "held"), set("hold_id", holdId), set("held_until", expiresAt)));
            Database.HOLDS.insertOne(session, new Document("_id", holdId)
                    .append("event_id", eventId).append("customer_id", customerId)
                    .append("seat_ids", seatIds).append("status", "active").append("expires_at", expiresAt));
            return new Document("hold_id", holdId).append("expires_at", expiresAt.toInstant().toString());
        };

        HOLD_LOCK.lock();
        try (ClientSession session = Database.CLIENT.startSession()) {
            return session.withTransaction(() -> attempt.apply(session));
        } finally {
            HOLD_LOCK.unlock();
        }
    }
}
