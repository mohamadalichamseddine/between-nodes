package expenses;

import java.util.Map;
import org.springframework.http.MediaType;
import org.springframework.web.client.RestClient;

/** The payment provider, which moves the money to an employee's bank account. */
final class PaymentProvider {
    private static final RestClient PROVIDER = Http.client(Config.PROVIDER_URL, Config.PROVIDER_TIMEOUT);

    /** Pays an employee. Throws an exception if the provider refuses or doesn't answer in time. */
    static void pay(int employeeId, long amountCents, String key) {
        PROVIDER.post().uri("/payments")
                .header("Idempotency-Key", key)
                .contentType(MediaType.APPLICATION_JSON)
                .body(Map.of("recipient", "employee-" + employeeId, "amount_cents", amountCents))
                .retrieve().toBodilessEntity();
    }
}
