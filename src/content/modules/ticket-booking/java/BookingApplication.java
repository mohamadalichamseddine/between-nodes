package booking;

import java.util.Map;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.boot.autoconfigure.mongo.MongoAutoConfiguration;

/** Starts one instance of booking-service. */
@SpringBootApplication(exclude = MongoAutoConfiguration.class)   // Database.java makes the one MongoClient
public class BookingApplication {
    public static void main(String[] args) {
        SpringApplication app = new SpringApplication(BookingApplication.class);
        // Spring leaves the reason of an error out of the response unless told otherwise.
        app.setDefaultProperties(Map.of("server.error.include-message", "always"));
        app.run(args);
    }
}
