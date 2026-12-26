package indexer;

import static com.mongodb.client.model.Filters.eq;

import com.mongodb.client.MongoDatabase;
import java.math.BigInteger;
import java.util.Map;
import org.bson.Document;
import org.bson.types.Decimal128;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RestController;

@RestController
class BalanceController {
    private final MongoDatabase db;
    private final BalanceCache cache;

    BalanceController(MongoDatabase db, BalanceCache cache) {
        this.db = db;
        this.cache = cache;
    }

    @GetMapping("/balances/{address}")
    Map<String, String> getBalance(@PathVariable("address") String anyCase) {
        String address = anyCase.toLowerCase();
        BigInteger cached = cache.get(address);
        if (cached != null) return Map.of("address", address, "balance", cached.toString());

        Document doc = db.getCollection("balances").find(eq("address", address)).first();
        BigInteger balance = doc == null
                ? BigInteger.ZERO
                : doc.get("balance", Decimal128.class).bigDecimalValue().toBigInteger();
        cache.set(address, balance);
        return Map.of("address", address, "balance", balance.toString());
    }
}
