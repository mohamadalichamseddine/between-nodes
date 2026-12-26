package payouts;

import com.fasterxml.jackson.databind.JsonNode;
import java.net.URI;
import java.net.http.HttpRequest;
import java.time.Duration;

/** Questions to the bank. Asking changes nothing there. */
final class Bank {
    private final String url;
    private final Duration timeout;

    Bank(String url, Duration timeout) {
        this.url = url;
        this.timeout = timeout;
    }

    int nextNumber(String accountId) {
        return ask("/accounts/" + accountId + "/next-number").get("next").asInt();
    }

    int quoteFee(int amountCents) {
        return ask("/fees?amount=" + amountCents).get("feeCents").asInt();
    }

    private JsonNode ask(String path) {
        return Http.send(HttpRequest.newBuilder(URI.create(url + path)).timeout(timeout).build());
    }
}
