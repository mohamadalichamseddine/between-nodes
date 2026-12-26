package payouts;

import com.fasterxml.jackson.databind.JsonNode;
import java.net.URI;
import java.net.http.HttpRequest;
import java.net.http.HttpRequest.BodyPublishers;

/** One of the bank's entrances. They all lead to the same accounts. */
final class Gateway {
    /** A refusal, with the bank's code, such as INSUFFICIENT_FUNDS. */
    static final class Refusal extends RuntimeException {
        final String code;

        Refusal(String code) {
            super(code);
            this.code = code;
        }
    }

    final String name;
    private final String url;

    Gateway(String url) {
        this.name = URI.create(url).getHost();
        this.url = url;
    }

    /** Sends a payout to the bank and returns the bank's reference for it. */
    String send(Instruction.Signed instruction) {
        HttpRequest request = HttpRequest.newBuilder(URI.create(url + "/instructions"))
                .header("Content-Type", "application/json")
                .header("X-Signature", instruction.signature())
                .POST(BodyPublishers.ofString(instruction.body()))
                .build();
        JsonNode answer = Http.send(request);
        if (answer.hasNonNull("error")) throw new Refusal(answer.get("error").asText());
        return answer.get("reference").asText();
    }
}
