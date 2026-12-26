package publicapi;

import java.util.Map;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

/** The search that the limiter protects. */
@RestController
class SearchController {
    private final ProductSearch products;

    SearchController(ProductSearch products) {
        this.products = products;
    }

    @GetMapping("/v1/search")
    Map<String, Object> search(@RequestParam(defaultValue = "") String q) {
        if (q.isBlank()) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "missing_query");
        return Map.of("results", products.find(q.trim()));
    }

    @GetMapping("/health")
    Map<String, Object> health() {
        return Map.of("ok", true);
    }
}
