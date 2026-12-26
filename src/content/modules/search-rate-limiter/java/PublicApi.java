package publicapi;

import com.mongodb.client.MongoClient;
import com.mongodb.client.MongoClients;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.boot.web.servlet.FilterRegistrationBean;
import org.springframework.context.annotation.Bean;
import org.springframework.core.env.Environment;

/** public-api: partners search the product catalogue (Spring Boot). */
@SpringBootApplication
public class PublicApi {
    public static void main(String[] args) {
        SpringApplication.run(PublicApi.class, args);
    }

    /** The limiter runs before the search. */
    @Bean
    FilterRegistrationBean<RateLimitFilter> limitSearches(Environment env) {
        var filter = new FilterRegistrationBean<>(new RateLimitFilter(env));
        filter.addUrlPatterns("/v1/search");
        return filter;
    }

    @Bean
    MongoClient mongo(Environment env) {
        return MongoClients.create(env.getProperty("MONGO_URL", "mongodb://localhost:27017"));
    }
}
