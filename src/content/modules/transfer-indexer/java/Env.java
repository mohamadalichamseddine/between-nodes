package indexer;

/** Settings, from environment variables. A missing one stops the service at startup. */
final class Env {
    static final String MONGO_URL = required("MONGO_URL");
    static final String REDIS_URL = required("REDIS_URL");

    static String required(String name) {
        String value = System.getenv(name);
        if (value == null) throw new IllegalStateException(name + " is not set");
        return value;
    }

    static int number(String name, int otherwise) {
        return Integer.parseInt(System.getenv().getOrDefault(name, String.valueOf(otherwise)));
    }
}
