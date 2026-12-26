"""Configurable per-1M-token USD pricing table for optional LLM cost estimation.

Note: Rates are reference estimates as of 2026-12 and are ONLY used when the
provider returns actual token usage (`prompt_tokens`, `completion_tokens`).
Returns `None` when usage or model pricing is unavailable (never fabricates costs).
"""

# Format: (provider, model_name): (input_usd_per_1m_tokens, output_usd_per_1m_tokens)
MODEL_PRICING_USD_PER_1M: dict[tuple[str, str], tuple[float, float]] = {
    ("gemini", "gemini-2.5-flash"): (0.30, 2.50),
    ("gemini", "gemini-2.0-flash"): (0.10, 0.40),
    ("openai", "gpt-4o-mini"): (0.15, 0.60),
    ("openai", "gpt-4o"): (2.50, 10.00),
}


def estimate_cost_usd(
    *,
    provider: str,
    model: str,
    usage: dict[str, int] | None,
) -> float | None:
    """Compute estimated USD cost from token usage, or None if unavailable."""
    if not usage:
        return None
    prompt_tokens = usage.get("prompt_tokens")
    completion_tokens = usage.get("completion_tokens")
    if prompt_tokens is None or completion_tokens is None:
        return None
    if prompt_tokens < 0 or completion_tokens < 0:
        return None

    rates = MODEL_PRICING_USD_PER_1M.get((provider.lower(), model.lower()))
    if rates is None:
        return None

    input_rate, output_rate = rates
    cost = (prompt_tokens / 1_000_000.0) * input_rate + (
        completion_tokens / 1_000_000.0
    ) * output_rate
    return round(cost, 8)
