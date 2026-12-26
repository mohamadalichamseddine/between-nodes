package booking;

import booking.ConfirmService.HoldNotActive;
import booking.HoldService.SeatUnavailable;
import booking.HoldService.TicketLimitReached;
import com.fasterxml.jackson.databind.PropertyNamingStrategies.SnakeCaseStrategy;
import com.fasterxml.jackson.databind.annotation.JsonNaming;
import java.util.List;
import java.util.Map;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

/**
 * HTTP routes of booking-service (Spring Boot).
 *
 * <p>Runs as 32 instances behind the API gateway. Each instance handles up to
 * 40 requests at once, on a pool of threads.
 */
@RestController
class BookingController {
    @JsonNaming(SnakeCaseStrategy.class)
    record HoldRequest(String customerId, List<String> seatIds) {}

    @JsonNaming(SnakeCaseStrategy.class)
    record PaymentWebhook(String holdId, String paymentId) {}

    private final HoldService holdService;
    private final ConfirmService confirmService;

    BookingController(HoldService holdService, ConfirmService confirmService) {
        this.holdService = holdService;
        this.confirmService = confirmService;
    }

    @PostMapping("/events/{eventId}/holds")
    Map<String, Object> createHold(@PathVariable String eventId, @RequestBody HoldRequest body) {
        try {
            return holdService.holdSeats(eventId, body.customerId(), body.seatIds());
        } catch (SeatUnavailable e) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "one or more seats are not available");
        } catch (TicketLimitReached e) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, e.getMessage());
        }
    }

    @PostMapping("/payments/webhook")
    Map<String, Object> paymentSucceeded(@RequestBody PaymentWebhook body) {
        try {
            return confirmService.confirmOrder(body.holdId(), body.paymentId());
        } catch (HoldNotActive e) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "hold expired or already used");
        }
    }
}
