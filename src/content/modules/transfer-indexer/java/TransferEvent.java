package indexer;

import org.bson.Document;

record TransferEvent(
        String txHash,
        int logIndex,
        long blockNumber,
        long timestamp,
        String sender,
        String receiver,
        String amount    // in the token's smallest unit, as a decimal string
) {
    /** The fields that are stored. `txHash` and `logIndex` come from the filter of the upsert. */
    Document details() {
        return new Document("blockNumber", blockNumber).append("timestamp", timestamp)
                .append("from", sender).append("to", receiver).append("amount", amount);
    }
}
