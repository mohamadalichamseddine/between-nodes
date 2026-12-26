package payouts;

import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.util.HexFormat;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;

/** What we ask the bank to do. */
record Instruction(String accountId, int number, int amountCents, int feeCents, String reason) {
    record Signed(String body, String signature) {}

    /** The same instruction always gets the same signature. */
    Signed sign(String key) {
        String body = Json.write(this);
        try {
            Mac hmac = Mac.getInstance("HmacSHA256");
            hmac.init(new SecretKeySpec(key.getBytes(StandardCharsets.UTF_8), "HmacSHA256"));
            byte[] signature = hmac.doFinal(body.getBytes(StandardCharsets.UTF_8));
            return new Signed(body, HexFormat.of().formatHex(signature));
        } catch (GeneralSecurityException e) {
            throw new IllegalStateException(e);
        }
    }
}
