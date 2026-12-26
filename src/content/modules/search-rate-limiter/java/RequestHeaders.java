package publicapi;

import jakarta.servlet.http.HttpServletRequest;
import java.util.Collections;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;

final class RequestHeaders {
    /** All headers of a request. HTTP/1.1 and HTTP/2 clients spell the names differently, so they're made equal here. */
    static Map<String, String> read(HttpServletRequest request) {
        Map<String, String> headers = new HashMap<>();
        for (String name : Collections.list(request.getHeaderNames())) {
            headers.put(name.toLowerCase(Locale.ROOT), request.getHeader(name));
        }
        return headers;
    }
}
