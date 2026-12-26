package indexer;

import java.util.List;

/** A fake blockchain for the tests. */
final class Fixtures {
    static final String TOKEN = "0x00000000000000000000000000000000000000aa";
    static final String ALICE = "0x1111111111111111111111111111111111111111";
    static final String BOB = "0x2222222222222222222222222222222222222222";
    static final String CAROL = "0x3333333333333333333333333333333333333333";

    /** A transfer as the chain reports it. Transfers in the same block share a transaction. */
    static Log transferLog(long blockNumber, int index, String sender, String receiver, long amount) {
        String transactionHash = "0x" + word(Long.toHexString(blockNumber));
        List<String> topics = List.of("Transfer", "0x" + word(sender.substring(2)), "0x" + word(receiver.substring(2)));
        return new Log(blockNumber, index, transactionHash, topics, "0x" + word(Long.toHexString(amount)));
    }

    /** Fills up with zeros to 32 bytes, which is 64 hex characters. */
    private static String word(String hex) {
        return "0".repeat(64 - hex.length()) + hex;
    }

    record FakeProvider(long head, List<Log> logs) implements Provider {
        @Override
        public long getBlockNumber() {
            return head;
        }

        @Override
        public List<Log> getLogs(String token, String topic, long fromBlock, long toBlock) {
            return logs.stream().filter(log -> log.blockNumber() >= fromBlock && log.blockNumber() <= toBlock).toList();
        }

        @Override
        public Block getBlock(long number) {
            return new Block(number, 1_700_000_000 + number * 12);
        }
    }
}
