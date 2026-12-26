def format_amount(word: str) -> str:
    """Turns a 32-byte hex word, such as a transfer's data, into a plain decimal string.

    Large values never come out in exponent notation, such as 1e+21.
    """
    value = float(int(word, 16))
    return f"{value:.0f}"
