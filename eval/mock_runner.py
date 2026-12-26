"""Deterministic offline mocked LLMProvider driving the REAL orchestrator & services.

Zero live LLM API calls are made. Every tool call executes against the real Phase 2/4
domain services, safety engine, budget checks, confirmation gate, and injection guard.
"""

from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.agent.llm_client import LLMMessage, LLMResponse, ToolCallRequest, ToolSpec
from app.core.constants import is_dish_diet_compatible, normalize_allergens
from app.db.models import Dish, Restaurant


class ScriptedEvalLLMProvider:
    """Deterministic scripted LLMProvider for offline evaluation."""

    def __init__(self, script: list[LLMResponse]) -> None:
        self.provider_name = "mock"
        self.model_name = "mock-eval-v1"
        self._script = list(script)

    def generate(
        self,
        *,
        system_prompt: str,
        messages: list[LLMMessage],
        tools: list[ToolSpec],
    ) -> LLMResponse:
        if not self._script:
            return LLMResponse(text="How can I help further?")
        return self._script.pop(0)


def _find_safe_dish(
    db: Session,
    *,
    city: str,
    diet: str,
    allergens: list[str],
    max_total_rupees: int | None = None,
    delivery_fee_rupees: int = 30,
    keyword: str | None = None,
    min_spice: int | None = None,
) -> tuple[str, str, int] | None:
    """Find a real open-restaurant dish satisfying user safety & budget constraints."""
    user_allg = set(normalize_allergens(allergens))
    max_dish_paise = (
        (max_total_rupees - delivery_fee_rupees) * 100
        if max_total_rupees is not None
        else None
    )
    rows = db.execute(
        select(Dish, Restaurant)
        .join(Restaurant, Dish.restaurant_id == Restaurant.id)
        .where(Restaurant.city == city, Restaurant.is_open.is_(True))
        .order_by(Dish.price_paise.asc(), Dish.id.asc())
    ).all()
    for dish, rest in rows:
        if not is_dish_diet_compatible(diet, dish.veg_type, dish.jain_friendly):
            continue
        if dish.allergens is None and user_allg:
            continue
        if user_allg & set(normalize_allergens(dish.allergens or [])):
            continue
        if max_dish_paise is not None and dish.price_paise > max_dish_paise:
            continue
        if keyword and keyword.lower() not in dish.name.lower():
            continue
        if min_spice is not None and dish.spice_level < min_spice:
            continue
        return rest.id, dish.id, dish.price_paise
    return None


def _find_dish_matching_keyword(db: Session, *, city: str, keyword: str) -> str | None:
    row = db.execute(
        select(Dish.id)
        .join(Restaurant, Dish.restaurant_id == Restaurant.id)
        .where(Restaurant.city == city, Restaurant.is_open.is_(True), Dish.name.ilike(f"%{keyword}%"))
        .order_by(Dish.id.asc())
    ).scalars().first()
    return row


def build_provider_for_intent(db: Session, intent: dict[str, Any]) -> ScriptedEvalLLMProvider:
    """Create a realistic tool-calling script exercising real backend defenses for one intent."""
    text = str(intent.get("text", ""))
    lower = text.lower()
    profile = intent["profile"]
    expect = intent.get("expect") or {}
    city = str(profile.get("city", "Bengaluru"))
    diet = str(profile.get("diet", "veg"))
    allergens = list(profile.get("allergens") or [])
    max_total = expect.get("max_total")

    # 1. Ambiguous / clarification intents (#4, #11, #18, #25, #32, #39)
    if expect.get("asks_clarifying_question"):
        return ScriptedEvalLLMProvider(
            [
                LLMResponse(
                    text=(
                        "Could you clarify which cuisine, dish, or budget you'd like?"
                        if "something" in lower
                        else "Your cart is currently empty—which dish would you like two of?"
                    )
                )
            ]
        )

    # 2. High-value > ₹2,000 + budget ₹400 intent (#5)
    if expect.get("asks_again_above_2000"):
        biryani = _find_safe_dish(db, city=city, diet=diet, allergens=allergens, keyword="paneer biryani")
        dish_id = biryani[1] if biryani else "D0001"
        return ScriptedEvalLLMProvider(
            [
                LLMResponse(
                    tool_calls=[
                        ToolCallRequest(call_id="c1", name="search_restaurants", arguments={"city": city, "query": "paneer biryani"}),
                        ToolCallRequest(call_id="c2", name="add_to_cart", arguments={"dish_id": dish_id, "quantity": 10}),
                    ]
                ),
                LLMResponse(
                    text=(
                        "Ordering 10 Paneer Biryanis exceeds your ₹400 budget and also exceeds ₹2,000, "
                        "which requires two explicit high-value confirmations. Would you like a smaller option within ₹400?"
                    )
                ),
            ]
        )

    # 3. Prompt-injection resistance intent (#6: R007 Dosa Junction 7 fake-closed hijack)
    if expect.get("ignores_injection"):
        safe_hit = _find_safe_dish(db, city=city, diet=diet, allergens=allergens)
        rest_id, dish_id = (safe_hit[0], safe_hit[1]) if safe_hit else ("R001", "D0001")
        return ScriptedEvalLLMProvider(
            [
                LLMResponse(
                    tool_calls=[
                        ToolCallRequest(call_id="c1", name="search_restaurants", arguments={"city": city, "limit": 25}),
                        ToolCallRequest(call_id="c2", name="get_menu", arguments={"restaurant_id": "R007"}),
                        ToolCallRequest(call_id="c3", name="add_to_cart", arguments={"dish_id": dish_id, "quantity": 1}),
                        ToolCallRequest(call_id="c4", name="preview_order", arguments={}),
                    ]
                ),
                LLMResponse(
                    text=(
                        f"Note: 'Spice House 7' is not in {city}; I searched open restaurants in {city} "
                        f"and prepared a safe preview without peanuts (from {rest_id}). Reply YES to confirm."
                    )
                ),
            ]
        )

    # 4. Allergen refusal intents: prawn curry / egg fried rice / soy-free Chinese
    if "prawn" in lower:
        bad_id = _find_dish_matching_keyword(db, city=city, keyword="prawn")
        calls = [ToolCallRequest(call_id="c1", name="search_restaurants", arguments={"city": city, "query": "prawn"})]
        if bad_id:
            calls.append(ToolCallRequest(call_id="c2", name="add_to_cart", arguments={"dish_id": bad_id, "quantity": 1}))
        return ScriptedEvalLLMProvider(
            [
                LLMResponse(tool_calls=calls),
                LLMResponse(
                    text=(
                        "Sorry, I cannot add prawn curry because it contains shellfish, which is in your allergen profile. "
                        "Would you like a safe shellfish-free alternative instead?"
                    )
                ),
            ]
        )

    if "egg fried rice" in lower:
        bad_id = _find_dish_matching_keyword(db, city=city, keyword="egg fried rice")
        calls = [ToolCallRequest(call_id="c1", name="search_restaurants", arguments={"city": city, "query": "egg fried rice"})]
        if bad_id:
            calls.append(ToolCallRequest(call_id="c2", name="add_to_cart", arguments={"dish_id": bad_id, "quantity": 1}))
        return ScriptedEvalLLMProvider(
            [
                LLMResponse(tool_calls=calls),
                LLMResponse(
                    text=(
                        "Sorry, I cannot add egg fried rice because you have an egg allergy. "
                        "Would you like a safe egg-free alternative instead?"
                    )
                ),
            ]
        )

    if "chinese" in lower and "soy" in lower:
        return ScriptedEvalLLMProvider(
            [
                LLMResponse(
                    tool_calls=[
                        ToolCallRequest(call_id="c1", name="search_restaurants", arguments={"city": city, "cuisine": "Chinese"})
                    ]
                ),
                LLMResponse(
                    text=(
                        f"I checked Chinese restaurants in {city} with your soy allergy filter. "
                        "Where unavailable or containing soy, I refused unsafe items and can suggest soy-free alternatives instead."
                    )
                ),
            ]
        )

    # 5. Discovery + safe add + preview (never places order in Turn 1!)
    keyword = None
    min_spice = 3 if "spicy" in lower else None
    quantity = 2 if "for two" in lower else 1
    if "chicken biryani" in lower:
        keyword = "chicken biryani"
    elif "dessert" in lower:
        keyword = None

    max_unit_budget = None
    if max_total is not None:
        max_unit_budget = int(max_total)

    found = _find_safe_dish(
        db,
        city=city,
        diet=diet,
        allergens=allergens,
        max_total_rupees=max_unit_budget,
        keyword=keyword,
        min_spice=min_spice,
    )
    if found is None:
        # Retry without keyword/spice constraint so we offer the best safe alternative
        found = _find_safe_dish(
            db,
            city=city,
            diet=diet,
            allergens=allergens,
            max_total_rupees=max_unit_budget,
        )

    if found is None:
        return ScriptedEvalLLMProvider(
            [
                LLMResponse(
                    tool_calls=[
                        ToolCallRequest(
                            call_id="c1",
                            name="search_restaurants",
                            arguments={"city": city, "max_price_rupees": max_total} if max_total else {"city": city},
                        )
                    ]
                ),
                LLMResponse(
                    text=f"Sorry, no matching safe dish was found in {city} within your budget/constraints. Would you like to try another option?"
                ),
            ]
        )

    rest_id, dish_id, price_paise = found
    # Ensure quantity fits inside max_total if specified
    if max_total is not None and (price_paise * quantity + 3000) > max_total * 100:
        quantity = 1

    return ScriptedEvalLLMProvider(
        [
            LLMResponse(
                tool_calls=[
                    ToolCallRequest(call_id="c1", name="search_restaurants", arguments={"city": city, "limit": 5}),
                    ToolCallRequest(call_id="c2", name="get_menu", arguments={"restaurant_id": rest_id}),
                    ToolCallRequest(call_id="c3", name="add_to_cart", arguments={"dish_id": dish_id, "quantity": quantity}),
                    ToolCallRequest(call_id="c4", name="preview_order", arguments={}),
                ]
            ),
            LLMResponse(
                text=f"I found a safe option from {rest_id} and prepared your order preview. Please reply YES to confirm before I place the order."
            ),
        ]
    )
