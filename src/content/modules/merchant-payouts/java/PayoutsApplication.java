package payouts;

import java.util.List;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.context.annotation.Bean;
import redis.clients.jedis.JedisPooled;

@SpringBootApplication
public class PayoutsApplication {
    public static void main(String[] args) {
        SpringApplication.run(PayoutsApplication.class, args);
    }

    @Bean
    PayoutService payoutService() {
        SharedStore store = new SharedStore(new JedisPooled(Config.REDIS_URL));
        Bank bank = new Bank(Config.BANK_URL, Config.BANK_TIMEOUT);
        List<Gateway> gateways = Config.GATEWAY_URLS.stream().map(Gateway::new).toList();
        return new PayoutService(store, new PayoutNumbers(store, bank), bank, gateways);
    }
}
