package publicapi;

final class TokenBucketLimiter implements LimiterStrategy {
    @Override
    public HitResult hit(String key, int windowSec) {
        throw new UnsupportedOperationException("token bucket: not implemented yet");
    }
}
