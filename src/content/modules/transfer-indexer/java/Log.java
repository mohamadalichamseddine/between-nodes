package indexer;

import java.util.List;

/** A transfer as the chain reports it. `index` is its position in the block. */
record Log(long blockNumber, int index, String transactionHash, List<String> topics, String data) {}
