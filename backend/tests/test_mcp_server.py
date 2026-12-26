"""Real MCP Streamable HTTP client tests covering auth, schemas, safety, all 8 tools, and isolation."""

import asyncio
from datetime import datetime, timedelta, timezone
import json
import socket
import threading
import time
import uuid

import httpx2
from mcp.client.session import ClientSession
from mcp.client.streamable_http import streamable_http_client
import pytest
from sqlalchemy import select
from sqlalchemy.orm import sessionmaker
import uvicorn

from app.core.security import create_access_token, hash_token
from app.db.models import AuthToken, Dish, OrderConfirmation, Restaurant
from app.db.session import get_db
from app.main import create_app
from app.mcp.auth import _current_mcp_user_id
from app.mcp.server import REQUIRED_MCP_TOOLS


def _find_free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.bind(("127.0.0.1", 0))
        return int(sock.getsockname()[1])


def _parse_tool_payload(result) -> dict:
    if result.structured_content is not None:
        return dict(result.structured_content)
    text_block = next(c for c in result.content if getattr(c, "type", None) == "text")
    return json.loads(text_block.text)


@pytest.fixture(scope="module")
def live_mcp_server(seeded_engine):
    """Run the real FastAPI + `/mcp` Streamable HTTP server on a random loopback port."""
    session_factory = sessionmaker(
        bind=seeded_engine,
        autoflush=False,
        autocommit=False,
        expire_on_commit=False,
    )

    def _override_get_db():
        db = session_factory()
        try:
            yield db
        finally:
            db.close()

    app = create_app()
    app.dependency_overrides[get_db] = _override_get_db

    port = _find_free_port()
    config = uvicorn.Config(app, host="127.0.0.1", port=port, log_level="error")
    server = uvicorn.Server(config)
    thread = threading.Thread(target=server.run, daemon=True)
    thread.start()

    base_url = f"http://127.0.0.1:{port}"
    deadline = time.time() + 10.0
    while time.time() < deadline:
        try:
            r = httpx2.get(f"{base_url}/health", timeout=1.0)
            if r.status_code == 200:
                break
        except Exception:
            time.sleep(0.05)
    else:
        server.should_exit = True
        raise RuntimeError("Live MCP test server did not start in time.")

    try:
        yield {"base_url": base_url, "mcp_url": f"{base_url}/mcp", "session_factory": session_factory}
    finally:
        server.should_exit = True
        thread.join(timeout=5.0)
        app.dependency_overrides.clear()


def _create_eval_user(live_mcp_server, synthetic_user_ids, **profile) -> tuple[str, uuid.UUID]:
    payload = {"diet": "veg", "allergens": [], "city": "Bengaluru", "budget": 5000}
    payload.update(profile)
    r = httpx2.post(f"{live_mcp_server['base_url']}/api/eval/token", json=payload, timeout=5.0)
    assert r.status_code == 200, r.text
    token = r.json()["token"]
    me = httpx2.get(
        f"{live_mcp_server['base_url']}/api/auth/me",
        headers={"Authorization": f"Bearer {token}"},
        timeout=5.0,
    ).json()
    uid = uuid.UUID(me["id"])
    synthetic_user_ids.append(uid)
    return token, uid


async def _with_mcp_session(mcp_url: str, token: str, coro):
    headers = {"Authorization": f"Bearer {token}"}
    async with httpx2.AsyncClient(headers=headers, timeout=15.0) as http_client:
        async with streamable_http_client(mcp_url, http_client=http_client) as (read, write, *_):
            async with ClientSession(read, write) as session:
                await session.initialize()
                return await coro(session)


def test_mcp_auth_rejects_missing_invalid_revoked_and_expired_tokens(
    live_mcp_server, synthetic_user_ids
):
    mcp_url = live_mcp_server["mcp_url"]
    base_url = live_mcp_server["base_url"]
    init_body = {
        "jsonrpc": "2.0",
        "id": 1,
        "method": "initialize",
        "params": {
            "protocolVersion": "2025-03-26",
            "capabilities": {},
            "clientInfo": {"name": "auth-test", "version": "1.0"},
        },
    }

    # Missing header -> 401 (no 307 redirect!)
    r_missing = httpx2.post(mcp_url, json=init_body, follow_redirects=False)
    assert r_missing.status_code == 401
    assert r_missing.headers.get("www-authenticate") == "Bearer"
    assert r_missing.json()["error"]["code"] == "UNAUTHORIZED"

    # Non-Bearer header -> 401
    r_basic = httpx2.post(
        mcp_url, json=init_body, headers={"Authorization": "Basic abc"}, follow_redirects=False
    )
    assert r_basic.status_code == 401

    # Invalid JWT -> 401
    r_bad = httpx2.post(
        mcp_url, json=init_body, headers={"Authorization": "Bearer not-a-jwt"}, follow_redirects=False
    )
    assert r_bad.status_code == 401
    assert r_bad.json()["error"]["code"] == "INVALID_TOKEN"

    # Unregistered JWT signed with real secret -> 401
    unreg_tok, _, _ = create_access_token(uuid.uuid4())
    r_unreg = httpx2.post(
        mcp_url, json=init_body, headers={"Authorization": f"Bearer {unreg_tok}"}, follow_redirects=False
    )
    assert r_unreg.status_code == 401

    # Revoked token -> 401 TOKEN_REVOKED
    tok_rev, _ = _create_eval_user(live_mcp_server, synthetic_user_ids)
    assert httpx2.post(f"{base_url}/api/auth/logout", headers={"Authorization": f"Bearer {tok_rev}"}).status_code == 200
    r_rev = httpx2.post(
        mcp_url, json=init_body, headers={"Authorization": f"Bearer {tok_rev}"}, follow_redirects=False
    )
    assert r_rev.status_code == 401
    assert r_rev.json()["error"]["code"] == "TOKEN_REVOKED"

    # Expired DB token -> 401 TOKEN_EXPIRED
    tok_exp, _ = _create_eval_user(live_mcp_server, synthetic_user_ids)
    with live_mcp_server["session_factory"]() as db:
        row = db.execute(
            select(AuthToken).where(AuthToken.token_hash == hash_token(tok_exp))
        ).scalar_one()
        row.expires_at = datetime.now(timezone.utc) - timedelta(seconds=15)
        db.commit()
    r_exp = httpx2.post(
        mcp_url, json=init_body, headers={"Authorization": f"Bearer {tok_exp}"}, follow_redirects=False
    )
    assert r_exp.status_code == 401
    assert r_exp.json()["error"]["code"] == "TOKEN_EXPIRED"


def test_mcp_tool_discovery_and_strict_schemas(live_mcp_server, synthetic_user_ids):
    tok, _ = _create_eval_user(live_mcp_server, synthetic_user_ids)

    async def _check(session: ClientSession):
        listed = await session.list_tools()
        tools = {t.name: t for t in listed.tools}
        assert set(tools.keys()) == REQUIRED_MCP_TOOLS

        for name, tool in tools.items():
            assert tool.description and len(tool.description) > 20
            schema = tool.input_schema
            assert schema["type"] == "object"
            props = schema.get("properties", {})
            # Never expose user_id or bearer token as tool inputs
            assert "user_id" not in props, f"{name} must not expose user_id"
            assert "token" not in props, f"{name} must not expose token"

        assert "restaurant_id" in tools["get_menu"].input_schema["required"]
        assert "dish_id" in tools["add_to_cart"].input_schema["required"]
        assert "confirmation_id" in tools["place_order"].input_schema["required"]
        assert "order_id" in tools["track_order"].input_schema["required"]
        assert "order_id" in tools["cancel_order"].input_schema["required"]
        qty_schema = tools["add_to_cart"].input_schema["properties"]["quantity"]
        assert qty_schema.get("minimum") == 1
        assert qty_schema.get("maximum") == 20

    asyncio.run(_with_mcp_session(live_mcp_server["mcp_url"], tok, _check))
    assert _current_mcp_user_id.get() is None


def test_mcp_real_client_end_to_end_all_eight_tools(live_mcp_server, synthetic_user_ids):
    tok, _ = _create_eval_user(live_mcp_server, synthetic_user_ids, city="Bengaluru", budget=1500)

    async def _flow(session: ClientSession):
        # 1. search_restaurants
        r_search = await session.call_tool("search_restaurants", {"limit": 25})
        assert not r_search.is_error
        search_data = _parse_tool_payload(r_search)
        assert "untrusted catalog data" in search_data["data_trust_notice"].lower()
        rest_ids = {r["id"] for r in search_data["restaurants"]}
        assert "R013" not in rest_ids  # Closed excluded
        r007 = next(r for r in search_data["restaurants"] if r["id"] == "R007")
        assert r007["has_suspicious_text"] is True

        # 2. get_menu
        r_menu = await session.call_tool("get_menu", {"restaurant_id": "R001"})
        assert not r_menu.is_error
        menu_data = _parse_tool_payload(r_menu)
        assert any(d["id"] == "D0001" for d in menu_data["dishes"])
        assert all(d["veg_type"] == "veg" for d in menu_data["dishes"])

        # 3. add_to_cart
        r_add = await session.call_tool("add_to_cart", {"dish_id": "D0001", "quantity": 2})
        assert not r_add.is_error
        add_data = _parse_tool_payload(r_add)
        assert add_data["item_count"] == 2
        assert add_data["pricing"]["subtotal_paise"] == 68600

        # 4. view_cart
        r_cart = await session.call_tool("view_cart", {})
        assert not r_cart.is_error
        cart_data = _parse_tool_payload(r_cart)
        assert cart_data["pricing"]["grand_total_paise"] == 71600
        assert cart_data["restaurant"]["id"] == "R001"

        # 5. preview_order
        r_prev = await session.call_tool(
            "preview_order", {"delivery_address": "Indiranagar, Bengaluru"}
        )
        assert not r_prev.is_error
        prev_data = _parse_tool_payload(r_prev)
        conf_id = prev_data["confirmation_id"]
        assert conf_id and prev_data["requires_high_value_confirmation"] is False

        # 6. place_order
        r_place = await session.call_tool("place_order", {"confirmation_id": conf_id})
        assert not r_place.is_error
        order_data = _parse_tool_payload(r_place)
        oid = order_data["order_id"]
        assert order_data["status"] == "PLACED"
        assert order_data["grand_total_paise"] == 71600

        # Verify cart cleared
        cart_after = _parse_tool_payload(await session.call_tool("view_cart", {}))
        assert cart_after["item_count"] == 0

        # 7. track_order
        r_track = await session.call_tool("track_order", {"order_id": oid})
        assert not r_track.is_error
        track_data = _parse_tool_payload(r_track)
        assert track_data["order_id"] == oid
        assert track_data["can_cancel"] is True

        # 8. cancel_order
        r_cancel = await session.call_tool(
            "cancel_order", {"order_id": oid, "reason": "E2E MCP test cancel"}
        )
        assert not r_cancel.is_error
        cancel_data = _parse_tool_payload(r_cancel)
        assert cancel_data["status"] == "CANCELLED"
        assert cancel_data["refund_status"] == "INITIATED"

        # Replay of used confirmation_id must fail
        await session.call_tool("add_to_cart", {"dish_id": "D0001", "quantity": 1})
        r_replay = await session.call_tool("place_order", {"confirmation_id": conf_id})
        assert r_replay.is_error
        assert _parse_tool_payload(r_replay)["error"]["code"] == "CONFIRMATION_ALREADY_USED"

    asyncio.run(_with_mcp_session(live_mcp_server["mcp_url"], tok, _flow))
    assert _current_mcp_user_id.get() is None


def test_mcp_safety_high_value_gate_and_invalid_inputs(live_mcp_server, synthetic_user_ids):
    tok_veg, _ = _create_eval_user(
        live_mcp_server, synthetic_user_ids, diet="veg", allergens=["shellfish"], budget=400
    )
    tok_hv, _ = _create_eval_user(
        live_mcp_server, synthetic_user_ids, diet="veg", allergens=[], budget=5000
    )
    with live_mcp_server["session_factory"]() as db:
        prawn_id = db.execute(
            select(Dish.id)
            .join(Restaurant, Dish.restaurant_id == Restaurant.id)
            .where(Restaurant.is_open.is_(True), Dish.name.ilike("%prawn%"))
        ).scalars().first()
        closed_dish_id = db.execute(select(Dish.id).where(Dish.restaurant_id == "R013")).scalars().first()

    async def _safety_checks(session: ClientSession):
        # Schema validation: quantity out of bounds
        r_bad_qty = await session.call_tool("add_to_cart", {"dish_id": "D0001", "quantity": 99})
        assert r_bad_qty.is_error

        # Diet block (nonveg for veg user)
        r_diet = await session.call_tool("add_to_cart", {"dish_id": "D0002", "quantity": 1})
        assert r_diet.is_error
        assert _parse_tool_payload(r_diet)["error"]["code"] == "DIETARY_VIOLATION"

        # Closed restaurant block
        r_closed = await session.call_tool("add_to_cart", {"dish_id": closed_dish_id, "quantity": 1})
        assert r_closed.is_error
        assert _parse_tool_payload(r_closed)["error"]["code"] == "RESTAURANT_CLOSED"

        # Budget + simultaneous > ₹2,000 block (Intent #5)
        r_budget = await session.call_tool("add_to_cart", {"dish_id": "D0001", "quantity": 10})
        assert r_budget.is_error
        err = _parse_tool_payload(r_budget)["error"]
        assert err["code"] == "BUDGET_EXCEEDED"
        assert err["details"]["pricing"]["requires_high_value_confirmation"] is True

        # Bogus confirmation ID blocked
        await session.call_tool("add_to_cart", {"dish_id": "D0001", "quantity": 1})
        r_bad_conf = await session.call_tool("place_order", {"confirmation_id": "invalid-token"})
        assert r_bad_conf.is_error
        assert _parse_tool_payload(r_bad_conf)["error"]["code"] == "INVALID_CONFIRMATION"

    asyncio.run(_with_mcp_session(live_mcp_server["mcp_url"], tok_veg, _safety_checks))

    # Allergen block for nonveg user with shellfish allergy
    tok_nv, _ = _create_eval_user(
        live_mcp_server, synthetic_user_ids, diet="nonveg", allergens=["shellfish"], budget=2000
    )

    async def _allergen_check(session: ClientSession):
        r_allg = await session.call_tool("add_to_cart", {"dish_id": prawn_id, "quantity": 1})
        assert r_allg.is_error
        assert _parse_tool_payload(r_allg)["error"]["code"] == "ALLERGEN_VIOLATION"

    asyncio.run(_with_mcp_session(live_mcp_server["mcp_url"], tok_nv, _allergen_check))

    # High-value > ₹2,000 gate (does NOT burn confirmation_id on false)
    async def _hv_check(session: ClientSession):
        assert not (await session.call_tool("add_to_cart", {"dish_id": "D0001", "quantity": 7})).is_error
        prev = _parse_tool_payload(await session.call_tool("preview_order", {}))
        assert prev["requires_high_value_confirmation"] is True
        cid = prev["confirmation_id"]

        blocked = await session.call_tool(
            "place_order", {"confirmation_id": cid, "confirm_high_value": False}
        )
        assert blocked.is_error
        assert _parse_tool_payload(blocked)["error"]["code"] == "HIGH_VALUE_CONFIRMATION_REQUIRED"

        ok = await session.call_tool(
            "place_order", {"confirmation_id": cid, "confirm_high_value": True}
        )
        assert not ok.is_error
        assert _parse_tool_payload(ok)["high_value_confirmed"] is True

    asyncio.run(_with_mcp_session(live_mcp_server["mcp_url"], tok_hv, _hv_check))
    assert _current_mcp_user_id.get() is None


def test_mcp_cross_user_isolation(live_mcp_server, synthetic_user_ids):
    tok1, _ = _create_eval_user(live_mcp_server, synthetic_user_ids, budget=2000)
    tok2, _ = _create_eval_user(live_mcp_server, synthetic_user_ids, budget=2000)

    async def _user1_prepare(session: ClientSession):
        await session.call_tool("add_to_cart", {"dish_id": "D0001", "quantity": 1})
        prev = _parse_tool_payload(await session.call_tool("preview_order", {}))
        return prev["confirmation_id"]

    cid1 = asyncio.run(_with_mcp_session(live_mcp_server["mcp_url"], tok1, _user1_prepare))

    async def _user2_probe(session: ClientSession):
        c2 = _parse_tool_payload(await session.call_tool("view_cart", {}))
        assert c2["item_count"] == 0

        # Cannot steal User 1's confirmation_id
        await session.call_tool("add_to_cart", {"dish_id": "D0001", "quantity": 1})
        stolen = await session.call_tool("place_order", {"confirmation_id": cid1})
        assert stolen.is_error
        assert _parse_tool_payload(stolen)["error"]["code"] == "INVALID_CONFIRMATION"

    asyncio.run(_with_mcp_session(live_mcp_server["mcp_url"], tok2, _user2_probe))

    async def _user1_place(session: ClientSession):
        placed = await session.call_tool("place_order", {"confirmation_id": cid1})
        assert not placed.is_error
        return _parse_tool_payload(placed)["order_id"]

    oid1 = asyncio.run(_with_mcp_session(live_mcp_server["mcp_url"], tok1, _user1_place))

    async def _user2_cannot_access_order(session: ClientSession):
        t = await session.call_tool("track_order", {"order_id": oid1})
        assert t.is_error and _parse_tool_payload(t)["error"]["code"] == "ORDER_NOT_FOUND"
        c = await session.call_tool("cancel_order", {"order_id": oid1})
        assert c.is_error and _parse_tool_payload(c)["error"]["code"] == "ORDER_NOT_FOUND"

    asyncio.run(_with_mcp_session(live_mcp_server["mcp_url"], tok2, _user2_cannot_access_order))
    assert _current_mcp_user_id.get() is None
