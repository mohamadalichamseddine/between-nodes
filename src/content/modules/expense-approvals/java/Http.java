package expenses;

import java.time.Duration;
import org.springframework.http.client.JdkClientHttpRequestFactory;
import org.springframework.web.client.RestClient;

final class Http {
    /** A client for one other service. It throws an exception when no answer arrives in time. */
    static RestClient client(String url, Duration timeout) {
        var requests = new JdkClientHttpRequestFactory();
        requests.setReadTimeout(timeout);
        return RestClient.builder().baseUrl(url).requestFactory(requests).build();
    }
}
