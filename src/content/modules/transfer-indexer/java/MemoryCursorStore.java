package indexer;

import java.util.HashMap;
import java.util.Map;

final class MemoryCursorStore implements CursorStore {
    private final Map<String, Long> blocks = new HashMap<>();
    private final long startBlock;

    MemoryCursorStore(long startBlock) {
        this.startBlock = startBlock;
    }

    @Override
    public long get(String key) {
        return blocks.getOrDefault(key, startBlock - 1);
    }

    @Override
    public void set(String key, long block) {
        blocks.put(key, block);
    }
}
