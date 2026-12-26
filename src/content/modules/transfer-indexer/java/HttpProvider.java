package indexer;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse.BodyHandlers;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

/** A small client for the blockchain provider (JSON-RPC over HTTP). */
final class HttpProvider implements Provider {
    private static final ObjectMapper JSON = new ObjectMapper();

    private final HttpClient http = HttpClient.newHttpClient();
    private final URI url;

    HttpProvider(String url) {
        this.url = URI.create(url);
    }

    @Override
    public long getBlockNumber() {
        return Long.decode(call("eth_blockNumber").asText());
    }

    @Override
    public List<Log> getLogs(String token, String topic, long fromBlock, long toBlock) {
        JsonNode found = call("eth_getLogs", Map.of("address", token, "topics", List.of(topic),
                "fromBlock", hex(fromBlock), "toBlock", hex(toBlock)));
        List<Log> logs = new ArrayList<>();
        for (JsonNode log : found) {
            List<String> topics = new ArrayList<>();
            log.get("topics").forEach(each -> topics.add(each.asText()));
            logs.add(new Log(Long.decode(log.get("blockNumber").asText()), Integer.decode(log.get("logIndex").asText()),
                    log.get("transactionHash").asText(), topics, log.get("data").asText()));
        }
        return logs;
    }

    @Override
    public Block getBlock(long number) {
        JsonNode block = call("eth_getBlockByNumber", hex(number), false);
        return new Block(number, Long.decode(block.get("timestamp").asText()));
    }

    private JsonNode call(String method, Object... params) {
        try {
            String body = JSON.writeValueAsString(Map.of("jsonrpc", "2.0", "id", 1, "method", method, "params", params));
            var request = HttpRequest.newBuilder(url).timeout(Duration.ofSeconds(30))
                    .header("Content-Type", "application/json").POST(HttpRequest.BodyPublishers.ofString(body)).build();
            var response = http.send(request, BodyHandlers.ofString());
            if (response.statusCode() != 200) throw new IllegalStateException("the provider answered " + response.statusCode());
            return JSON.readTree(response.body()).get("result");
        } catch (IOException | InterruptedException e) {
            throw new IllegalStateException("the provider can't be reached", e);
        }
    }

    private static String hex(long number) {
        return "0x" + Long.toHexString(number);
    }
}
