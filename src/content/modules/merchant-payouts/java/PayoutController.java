package payouts;

import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Positive;
import jakarta.validation.constraints.Size;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RestController;

/** The web endpoint of payouts-service (Spring Boot). */
@RestController
class PayoutController {
    record Body(@NotBlank String merchantId, @NotBlank String accountId, @Positive int amountCents,
                @NotNull @Size(max = 140) String reason) {}

    private final PayoutService service;

    PayoutController(PayoutService service) {
        this.service = service;
    }

    @PostMapping("/payouts")
    ResponseEntity<PayoutService.Result> createPayout(
            @RequestHeader("Idempotency-Key") String requestKey, @Valid @RequestBody Body body)
            throws InterruptedException {
        PayoutService.Result result = service.payOut(new PayoutService.Request(
                body.merchantId(), body.accountId(), body.amountCents(), body.reason(), requestKey));
        return ResponseEntity.status(result.status().equals("sent") ? 201 : 409).body(result);
    }
}
