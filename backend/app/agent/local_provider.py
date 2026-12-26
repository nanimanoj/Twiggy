"""Local deterministic tool-calling provider for English, Hindi, and Hinglish.

Used when `LLM_PROVIDER=local` (no external API key required). Every request still runs
through the exact same orchestrator, domain services, safety guardrails, and confirmation gate.
"""

from __future__ import annotations

import json
import re
from typing import Any
import uuid

from app.agent.llm_client import LLMMessage, LLMResponse, ToolCallRequest, ToolSpec
from app.core.constants import normalize_allergens

_PRICE_RE = re.compile(
    r"(?:under|below|less than|within|ke andar|andar|se kam|max|upto|up to|₹|rs\.?|inr)\s*₹?\s*(\d{2,5})",
    re.IGNORECASE,
)
_PRICE_BEFORE_RE = re.compile(
    r"₹?\s*(\d{2,5})\s*(?:rs\.?|rupees?|inr)?\s*(?:ke andar|andar|se kam|or less|max)",
    re.IGNORECASE,
)
_DISH_ID_RE = re.compile(r"\b(D\d{4})\b", re.IGNORECASE)
_QTY_RE = re.compile(r"\b(\d{1,2})\s*(?:x|plate|plates|order|orders)?\b", re.IGNORECASE)


def _extract_budget(text: str) -> float | None:
    for pattern in (_PRICE_RE, _PRICE_BEFORE_RE):
        m = pattern.search(text)
        if m:
            try:
                val = float(m.group(1))
                if val > 0:
                    return val
            except ValueError:
                pass
    return None


def _extract_excluded_allergens(text: str) -> set[str]:
    low = text.lower()
    found: set[str] = set()
    # Match phrases like "no peanuts", "without dairy", "bina peanut", "allergic to soy"
    for term in (
        "peanut",
        "peanuts",
        "groundnut",
        "dairy",
        "milk",
        "cheese",
        "paneer",
        "soy",
        "soya",
        "gluten",
        "wheat",
        "egg",
        "eggs",
        "shellfish",
        "prawn",
        "prawns",
        "nut",
        "nuts",
        "cashew",
        "almond",
        "tree nut",
    ):
        if re.search(rf"(?:no|without|bina|free|allergic to|avoid|nahi)\s+(?:\w+\s+)?{re.escape(term)}\b", low):
            try:
                found.update(normalize_allergens([term]))
            except ValueError:
                pass
    return found


def _wants_veg(text: str) -> bool:
    low = text.lower()
    if re.search(r"\bnon[-\s]?veg\b", low):
        return False
    return bool(re.search(r"\b(veg|vegetarian|shakahari|pure veg)\b", low))


def _wants_jain(text: str) -> bool:
    low = text.lower()
    return bool(re.search(r"\bjain\b", low))


def _wants_spicy(text: str) -> bool:
    low = text.lower()
    return bool(re.search(r"\b(spicy|teekha|tikha|hot|masaledar|masala|mirchi|mirch)\b", low))


def _wants_track(text: str) -> bool:
    low = text.lower()
    return bool(
        re.search(
            r"\b(track|status|where is my order|latest order|order kahan|kaha hai|delivery status|mera order)\b",
            low,
        )
    )


def _wants_cart(text: str) -> bool:
    low = text.lower()
    return bool(re.search(r"\b(view cart|show cart|my cart|cart dikhao|show my cart|what'?s in my cart)\b", low))


def _wants_preview(text: str) -> bool:
    low = text.lower()
    return bool(re.search(r"\b(checkout|preview order|place order|confirm order|bill dikhao)\b", low))


def _extract_keyword(text: str) -> str | None:
    low = text.lower()
    for kw in (
        "biryani",
        "dosa",
        "idli",
        "paneer",
        "curry",
        "noodles",
        "fried rice",
        "pizza",
        "burger",
        "chaat",
        "dal",
        "roti",
        "naan",
        "thali",
        "dessert",
        "gulab jamun",
        "ice cream",
        "chinese",
        "south indian",
        "north indian",
        "punjabi",
        "mughlai",
    ):
        if kw in low:
            return kw
    return None


def _parse_tool_json(content: str) -> dict[str, Any]:
    try:
        parsed = json.loads(content or "{}")
        return parsed if isinstance(parsed, dict) else {}
    except json.JSONDecodeError:
        return {}


class LocalGenieProvider:
    """Deterministic multi-turn tool-calling assistant supporting English, Hindi & Hinglish."""

    provider_name = "local"
    model_name = "twiggy-genie-local-v1"

    def _last_user_message(self, messages: list[LLMMessage]) -> str:
        for msg in reversed(messages):
            if msg.role == "user":
                return msg.content
        return ""

    def _turn_tool_messages(self, messages: list[LLMMessage]) -> list[LLMMessage]:
        """Return tool messages emitted after the most recent user message."""
        collected: list[LLMMessage] = []
        for msg in reversed(messages):
            if msg.role == "user":
                break
            if msg.role == "tool":
                collected.append(msg)
        collected.reverse()
        return collected

    def generate(
        self,
        *,
        system_prompt: str,  # noqa: ARG002
        messages: list[LLMMessage],
        tools: list[ToolSpec],  # noqa: ARG002
    ) -> LLMResponse:
        user_text = self._last_user_message(messages)
        tool_msgs = self._turn_tool_messages(messages)

        # ---- Step 1: Decide initial tool call(s) ----
        if not tool_msgs:
            # Explicit dish ID -> add_to_cart directly
            dish_match = _DISH_ID_RE.search(user_text)
            if dish_match and re.search(r"\b(add|order|daal|dal|chahiye|want|get)\b", user_text, re.IGNORECASE):
                qty = 1
                stripped = _DISH_ID_RE.sub("", user_text)
                qm = _QTY_RE.search(stripped)
                if qm:
                    qty = max(1, min(20, int(qm.group(1))))
                return LLMResponse(
                    tool_calls=[
                        ToolCallRequest(
                            call_id=f"local_{uuid.uuid4().hex[:8]}",
                            name="add_to_cart",
                            arguments={"dish_id": dish_match.group(1).upper(), "quantity": qty},
                        )
                    ]
                )

            if _wants_track(user_text):
                return LLMResponse(
                    tool_calls=[
                        ToolCallRequest(
                            call_id=f"local_{uuid.uuid4().hex[:8]}",
                            name="track_order",
                            arguments={"order_id": "latest"},
                        )
                    ]
                )

            if _wants_cart(user_text):
                return LLMResponse(
                    tool_calls=[
                        ToolCallRequest(
                            call_id=f"local_{uuid.uuid4().hex[:8]}",
                            name="view_cart",
                            arguments={},
                        )
                    ]
                )

            if _wants_preview(user_text):
                return LLMResponse(
                    tool_calls=[
                        ToolCallRequest(
                            call_id=f"local_{uuid.uuid4().hex[:8]}",
                            name="preview_order",
                            arguments={},
                        )
                    ]
                )

            # Default food discovery flow
            budget = _extract_budget(user_text)
            keyword = _extract_keyword(user_text)
            search_args: dict[str, Any] = {"open_only": True, "limit": 6}
            if keyword:
                search_args["query"] = keyword
            if budget is not None:
                search_args["max_price_rupees"] = budget
            return LLMResponse(
                tool_calls=[
                    ToolCallRequest(
                        call_id=f"local_{uuid.uuid4().hex[:8]}",
                        name="search_restaurants",
                        arguments=search_args,
                    )
                ]
            )

        # ---- Step 2: Handle single-step tool responses ----
        tool_names = [m.tool_name for m in tool_msgs]

        if "track_order" in tool_names:
            data = _parse_tool_json(tool_msgs[-1].content)
            if "error" in data:
                return LLMResponse(
                    text="You don't have any active orders to track yet. Tell me what you're craving and I'll help you place one!"
                )
            order_num = data.get("order_number") or data.get("order_id") or "Your order"
            status_str = data.get("status", "UNKNOWN")
            eta = data.get("estimated_delivery_mins")
            rest_name = data.get("restaurant_name") or "the restaurant"
            total = data.get("grand_total_rupees")
            lines = [
                f"**Order {order_num}** from **{rest_name}**",
                f"• Status: **{status_str}**",
            ]
            if eta is not None:
                lines.append(f"• Estimated delivery: **~{eta} mins**")
            if total is not None:
                lines.append(f"• Total: **₹{total}**")
            return LLMResponse(text="\n".join(lines))

        if "view_cart" in tool_names:
            data = _parse_tool_json(tool_msgs[-1].content)
            items = data.get("items") or []
            if not items:
                return LLMResponse(
                    text="Your cart is empty right now. Tell me what you'd like to eat (e.g., \"Order something spicy under ₹300\")!"
                )
            pricing = data.get("pricing") or {}
            lines = ["Here's what's in your cart:"]
            for it in items:
                lines.append(
                    f"• {it.get('quantity', 1)}× {it.get('name')} — ₹{it.get('line_total_rupees')}"
                )
            lines.append(f"\n**Grand Total: ₹{pricing.get('grand_total_rupees', 0)}**")
            lines.append("Reply **\"checkout\"** to preview the order, or tell me to add/remove items.")
            return LLMResponse(text="\n".join(lines))

        if "add_to_cart" in tool_names:
            data = _parse_tool_json(tool_msgs[-1].content)
            if "error" in data:
                err_msg = data["error"].get("message", "Could not add that item due to safety guardrails.")
                return LLMResponse(text=f"I blocked adding that item for your safety: {err_msg}")
            pricing = data.get("pricing") or {}
            return LLMResponse(
                text=(
                    f"Added to your cart! Current cart total: **₹{pricing.get('grand_total_rupees', 0)}**.\n"
                    "Say **\"checkout\"** to review the order preview before placing it."
                )
            )

        if "preview_order" in tool_names:
            data = _parse_tool_json(tool_msgs[-1].content)
            if "error" in data:
                err_msg = data["error"].get("message", "Could not preview your order.")
                return LLMResponse(text=err_msg)
            pricing = data.get("pricing") or {}
            return LLMResponse(
                text=(
                    f"Order preview ready! Grand total: **₹{pricing.get('grand_total_rupees', 0)}**.\n"
                    "Reply **\"yes\"** to confirm and place this order."
                )
            )

        # ---- Step 3: After search_restaurants -> fetch menus for top 3 restaurants ----
        if "get_menu" not in tool_names and "search_restaurants" in tool_names:
            data = _parse_tool_json(tool_msgs[-1].content)
            restaurants = data.get("restaurants") or []
            if not restaurants:
                return LLMResponse(
                    text="I couldn't find any open restaurants matching that filter in your city right now. Try increasing your budget or broadening your request!"
                )
            budget = _extract_budget(user_text)
            menu_calls: list[ToolCallRequest] = []
            for rest in restaurants[:3]:
                rid = rest.get("id")
                if not rid:
                    continue
                args: dict[str, Any] = {"restaurant_id": rid}
                if budget is not None:
                    args["max_price_rupees"] = budget
                if _wants_jain(user_text):
                    args["jain_only"] = True
                if _wants_spicy(user_text):
                    args["min_spice"] = 3
                menu_calls.append(
                    ToolCallRequest(
                        call_id=f"local_{uuid.uuid4().hex[:8]}",
                        name="get_menu",
                        arguments=args,
                    )
                )
            if menu_calls:
                return LLMResponse(tool_calls=menu_calls)

        # ---- Step 4: Format safe matching dishes from get_menu results ----
        budget = _extract_budget(user_text)
        veg_only = _wants_veg(user_text)
        jain_only = _wants_jain(user_text)
        spicy_only = _wants_spicy(user_text)
        extra_allergens = _extract_excluded_allergens(user_text)

        matches: list[dict[str, Any]] = []
        for msg in tool_msgs:
            if msg.tool_name != "get_menu":
                continue
            data = _parse_tool_json(msg.content)
            rest = data.get("restaurant") or {}
            rest_name = rest.get("name") or "Restaurant"
            eta = rest.get("estimated_delivery_mins")
            for dish in data.get("dishes") or []:
                if not dish.get("is_safe", True):
                    continue
                price = float(dish.get("price_rupees") or 0)
                if budget is not None and price > budget:
                    continue
                if veg_only and dish.get("veg_type") != "veg":
                    continue
                if jain_only and not dish.get("jain_friendly"):
                    continue
                if spicy_only and int(dish.get("spice_level") or 0) < 3:
                    continue
                dish_allergens = set(dish.get("allergens") or [])
                if extra_allergens and (dish.get("allergens") is None or (extra_allergens & dish_allergens)):
                    continue
                matches.append(
                    {
                        "id": dish.get("id"),
                        "name": dish.get("name"),
                        "restaurant": rest_name,
                        "price": price,
                        "spice": dish.get("spice_level", 0),
                        "eta": eta,
                        "veg_type": dish.get("veg_type"),
                        "jain": bool(dish.get("jain_friendly")),
                    }
                )

        if not matches:
            return LLMResponse(
                text=(
                    "I checked open restaurants in your city, but no dishes matched every filter "
                    "(diet, allergen safety, spice, and budget). Try slightly increasing your budget "
                    "or relaxing one filter!"
                )
            )

        matches.sort(key=lambda d: (-int(d["spice"] or 0) if spicy_only else 0, d["price"]))
        top = matches[:5]
        label_parts: list[str] = []
        if jain_only:
            label_parts.append("Jain-friendly")
        elif veg_only:
            label_parts.append("veg")
        if spicy_only:
            label_parts.append("spicy")
        if extra_allergens:
            label_parts.append("no " + "/".join(sorted(extra_allergens)))
        if budget is not None:
            label_parts.append(f"under ₹{int(budget) if budget.is_integer() else budget}")
        header = (
            f"Here are safe {' '.join(label_parts)} options near you:"
            if label_parts
            else "Here are safe options near you:"
        )
        lines = [header]
        for d in top:
            eta_part = f" (ETA ~{d['eta']} mins)" if d.get("eta") else ""
            spice_part = f", spice {d['spice']}/5" if spicy_only else ""
            lines.append(
                f"• {d['name']} ({d['id']}) at {d['restaurant']} — ₹{d['price']:.0f}{spice_part}{eta_part}"
            )
        lines.append("\nReply with a dish ID (e.g., \"Add " + str(top[0]["id"]) + "\") to add it to your cart!")
        return LLMResponse(text="\n".join(lines))
