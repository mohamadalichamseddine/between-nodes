package indexer;

import java.math.BigInteger;

final class Units {
    /**
     * Turns a 32-byte hex word, such as a transfer's data, into a plain decimal string.
     * Large values never come out in exponent notation, such as 1.0E21.
     */
    static String formatAmount(String word) {
        double value = new BigInteger(word.substring(2), 16).doubleValue();
        return String.format("%.0f", value);
    }
}
