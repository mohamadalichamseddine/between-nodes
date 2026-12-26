package publicapi;

import jakarta.servlet.http.HttpServletRequest;
import java.util.Map;

/** Who is calling: their API key, or their IP address when they send none. The kind is "key" or "ip". */
record ClientId(String kind, String value) {
    static ClientId of(HttpServletRequest request) {
        Map<String, String> headers = RequestHeaders.read(request);
        String apiKey = headers.get("X-Api-Key");
        if (apiKey != null && !apiKey.isEmpty()) {
            return new ClientId("key", apiKey);
        }
        return new ClientId("ip", request.getRemoteAddr());
    }
}
