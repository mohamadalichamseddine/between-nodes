package payouts;

import java.util.List;
import java.util.Optional;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import payouts.Submitter.Answer;

/** Paying a merchant, from the request to the answer. */
class PayoutService {
    /** The caller chooses the request key, and sends the same one again when repeating a request. */
    record Request(String merchantId, String accountId, int amountCents, String reason, String requestKey) {}

    /** The status is "sent" or "not_sent". */
    record Result(String status, Integer number, Integer feeCents, String code) {
        static Result sent(int number, int feeCents) {
            return new Result("sent", number, feeCents, null);
        }

        static Result notSent(String code) {
            return new Result("not_sent", null, null, code);
        }
    }

    private static final Logger log = LoggerFactory.getLogger(PayoutService.class);

    private final SharedStore store;
    private final PayoutNumbers numbers;
    private final Bank bank;
    private final List<Gateway> gateways;

    PayoutService(SharedStore store, PayoutNumbers numbers, Bank bank, List<Gateway> gateways) {
        this.store = store;
        this.numbers = numbers;
        this.bank = bank;
        this.gateways = gateways;
    }

    /** Pays a merchant from its payout account. */
    Result payOut(Request request) throws InterruptedException {
        String accountId = request.accountId();

        // A repeated request gets the result of the first one.
        String resultKey = "payout:result:" + request.merchantId() + ":" + request.requestKey();
        String earlier = store.read(resultKey);
        if (earlier != null) return Json.read(earlier, Result.class);

        // One payout at a time per account, across all instances.
        AccountLock lock = AccountLock.lockAccount(store, accountId);
        if (lock == null) return Result.notSent("ACCOUNT_BUSY");

        try {
            int number = numbers.take(accountId);

            int feeCents;
            try {
                feeCents = bank.quoteFee(request.amountCents());
            } catch (RuntimeException e) {
                log.warn("no fee quote for payout {} of {}, stopped", number, accountId, e);
                numbers.giveBack(accountId, number);
                return Result.notSent("NO_FEE_QUOTE");
            }

            var instruction = new Instruction(accountId, number, request.amountCents(), feeCents, request.reason());
            var signed = instruction.sign(Config.SIGNING_KEY);
            List<Answer> answers = Submitter.submit(gateways, signed, Config.GATEWAY_TIMEOUT);
            log.info("payout {} of {} submitted: {}", number, accountId, answers);

            Optional<Answer> refusal = answers.stream().filter(answer -> !answer.accepted()).findFirst();
            if (refusal.isPresent() && answers.stream().noneMatch(Answer::accepted)) {
                numbers.giveBack(accountId, number);
                return Result.notSent(refusal.get().code());
            }

            Result result = Result.sent(number, feeCents);
            store.write(resultKey, Json.write(result), Config.RESULT_TTL);
            return result;
        } finally {
            boolean wasOurs = lock.release();
            if (!wasOurs) log.warn("the account lock had already expired: {}", accountId);
        }
    }
}
