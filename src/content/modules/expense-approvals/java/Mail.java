package expenses;

import java.time.Duration;
import java.util.Map;
import org.springframework.http.MediaType;
import org.springframework.web.client.RestClient;

/** Emails, sent by another service of the company. */
final class Mail {
    private static final RestClient MAIL_SERVICE = Http.client(Config.MAIL_URL, Duration.ofSeconds(2));

    static void send(int employeeId, String text) {
        MAIL_SERVICE.post().uri("/emails")
                .contentType(MediaType.APPLICATION_JSON)
                .body(Map.of("employee_id", employeeId, "text", text))
                .retrieve().toBodilessEntity();
    }
}
