package expenses;

import java.util.Map;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.boot.autoconfigure.jdbc.DataSourceAutoConfiguration;

/** Starts one instance of expense-service. */
@SpringBootApplication(exclude = DataSourceAutoConfiguration.class)   // Database.java makes the connections
public class ExpenseApplication {
    public static void main(String[] args) {
        SpringApplication app = new SpringApplication(ExpenseApplication.class);
        // Spring leaves the reason of an error out of the response unless told otherwise.
        app.setDefaultProperties(Map.of("server.error.include-message", "always"));
        app.run(args);
    }
}
