package booking;

import static com.mongodb.client.model.Filters.eq;
import static com.mongodb.client.model.Filters.in;
import static com.mongodb.client.model.Updates.combine;
import static com.mongodb.client.model.Updates.set;

import com.mongodb.client.ClientSession;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import java.util.function.Function;
import org.bson.Document;
import org.springframework.stereotype.Service;

/**
 * Confirming an order: step 2 of a booking.
 *
 * <p>The payment provider calls our webhook once the customer has paid.
 * We then turn the hold into an order and mark its seats as sold.
 */
@Service
class ConfirmService {
    static class HoldNotActive extends RuntimeException {
        HoldNotActive(String holdId) {
            super(holdId);
        }
    }

    Document confirmOrder(String holdId, String paymentId) {
        // Validate first, so the transaction stays short.
        Document hold = Database.HOLDS.find(eq("_id", holdId)).first();
        if (hold == null || !hold.getString("status").equals("active")) throw new HoldNotActive(holdId);
        if (hold.getDate("expires_at").toInstant().isBefore(Instant.now())) throw new HoldNotActive(holdId);

        String orderId = UUID.randomUUID().toString();
        List<String> seatIds = hold.getList("seat_ids", String.class);

        Function<ClientSession, Document> attempt = session -> {
            Database.ORDERS.insertOne(session, new Document("_id", orderId)
                    .append("event_id", hold.get("event_id")).append("customer_id", hold.get("customer_id"))
                    .append("seat_ids", seatIds).append("payment_id", paymentId).append("status", "paid"));
            Database.SEATS.updateMany(session,
                    in("_id", seatIds),
                    combine(set("status", "sold"), set("order_id", orderId)));
            Database.HOLDS.updateOne(session, eq("_id", holdId), set("status", "converted"));
            return new Document("order_id", orderId);
        };

        try (ClientSession session = Database.CLIENT.startSession()) {
            return session.withTransaction(() -> attempt.apply(session));
        }
    }
}
