package payouts;

import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CompletionException;
import java.util.concurrent.Executor;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.function.Supplier;

/** Sending one payout through all gateways. */
final class Submitter {
    record Answer(String gateway, boolean accepted, String code) {}

    private static final Executor THREADS = Executors.newVirtualThreadPerTaskExecutor();

    /** Sends the instruction through every gateway and reports what each one answered. */
    static List<Answer> submit(List<Gateway> gateways, Instruction.Signed instruction, Duration timeout) {
        List<CompletableFuture<Answer>> answers = new ArrayList<>();
        for (Gateway gateway : gateways) {
            answers.add(atMost(timeout, () -> gateway.send(instruction))
                    .handle((reference, error) -> toAnswer(gateway.name, error)));
        }
        return answers.stream().map(CompletableFuture::join).toList();
    }

    private static CompletableFuture<String> atMost(Duration timeout, Supplier<String> work) {
        return CompletableFuture.supplyAsync(work, THREADS)
                .orTimeout(timeout.toMillis(), TimeUnit.MILLISECONDS);
    }

    private static Answer toAnswer(String gateway, Throwable error) {
        if (error == null) return new Answer(gateway, true, null);

        String code = codeOf(error instanceof CompletionException ? error.getCause() : error);
        // Another gateway was faster: the bank already has this very instruction.
        if (code.equals("DUPLICATE_INSTRUCTION")) return new Answer(gateway, true, null);
        return new Answer(gateway, false, code);
    }

    private static String codeOf(Throwable error) {
        return switch (error) {
            case Gateway.Refusal refusal -> refusal.code;
            case TimeoutException tooLate -> "GATEWAY_TIMEOUT";
            default -> "CONNECTION_LOST";
        };
    }
}
