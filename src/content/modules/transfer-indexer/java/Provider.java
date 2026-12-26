package indexer;

import java.util.List;

/** What the indexer asks the blockchain provider for. */
interface Provider {
    long getBlockNumber();

    List<Log> getLogs(String token, String topic, long fromBlock, long toBlock);

    Block getBlock(long number);
}
