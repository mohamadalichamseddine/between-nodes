package indexer;

import com.mongodb.client.MongoDatabase;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.boot.autoconfigure.mongo.MongoAutoConfiguration;
import org.springframework.context.annotation.Bean;
import redis.clients.jedis.JedisPooled;

/** The Balance API: a separate service from the indexer, with its own instances (Spring Boot). */
@SpringBootApplication(exclude = MongoAutoConfiguration.class)   // Mongo.java makes the client
public class BalanceApi {
    public static void main(String[] args) {
        SpringApplication.run(BalanceApi.class, args);
    }

    @Bean
    MongoDatabase database() {
        return Mongo.connect(Env.MONGO_URL);
    }

    @Bean
    BalanceCache balanceCache() {
        return new BalanceCache(new JedisPooled(Env.REDIS_URL));
    }
}
