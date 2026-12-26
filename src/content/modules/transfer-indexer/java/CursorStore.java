package indexer;

/** Remembers how far the indexer got. */
interface CursorStore {
    /** The last block that was processed for `key`, or startBlock - 1 when there is none yet. */
    long get(String key);

    void set(String key, long block);
}
