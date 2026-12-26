package publicapi;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.github.fppt.jedismock.RedisServer;
import java.io.IOException;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.mock.mockito.MockBean;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import redis.clients.jedis.JedisPooled;

/** The tests, with a fake Redis (JUnit). */
@SpringBootTest(properties = {
        "SEARCH_RATE_LIMIT=3",
        "SEARCH_ANON_LIMIT=3",
        "SEARCH_RATE_WINDOW_SEC=60",
        "RATE_LIMIT_EXEMPT_KEYS=partner-1"})
@AutoConfigureMockMvc
class RateLimitTest {
    static final RedisServer SERVER = RedisServer.newRedisServer();
    static JedisPooled redis;

    @MockBean ProductSearch products;
    @Autowired MockMvc api;

    @DynamicPropertySource
    static void fakeRedis(DynamicPropertyRegistry settings) throws IOException {
        SERVER.start();
        redis = new JedisPooled(SERVER.getHost(), SERVER.getBindPort());
        settings.add("REDIS_URL", () -> "redis://" + SERVER.getHost() + ":" + SERVER.getBindPort());
    }

    @BeforeEach
    void startEmpty() {
        redis.flushAll();
    }

    ResultActions search(String key) throws Exception {
        return api.perform(get("/v1/search?q=lamp").header("X-Api-Key", key));
    }

    @Test
    void returns429OnceAKeyGoesOverTheLimit() throws Exception {
        for (int i = 0; i < 3; i++) search("k1").andExpect(status().isOk());
        search("k1")
                .andExpect(status().isTooManyRequests())
                .andExpect(header().exists("Retry-After"));
    }

    @Test
    void letsRequestsThroughAgainAfterTheWindowResets() throws Exception {
        for (int i = 0; i < 4; i++) search("k2");
        redis.flushAll();   // the window is over
        search("k2").andExpect(status().isOk());
    }

    @Test
    void neverLimitsPartners() throws Exception {
        for (int i = 0; i < 10; i++) search("partner-1").andExpect(status().isOk());
    }
}
