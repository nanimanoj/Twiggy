"""Tests for authenticated SSE endpoints (order tracking stream and chat stream)."""

import json

from fastapi.testclient import TestClient


def _create_eval_token(client: TestClient, *, city: str = "Bengaluru", budget: int = 1000) -> str:
    resp = client.post(
        "/api/eval/token",
        json={"diet": "veg", "allergens": [], "city": city, "budget": budget},
    )
    assert resp.status_code == 200
    return resp.json()["token"]


def _place_quick_order(client: TestClient, headers: dict[str, str]) -> str:
    search = client.get("/api/restaurants", headers=headers, params={"open_only": True, "limit": 5})
    assert search.status_code == 200
    rest_id = search.json()["restaurants"][0]["id"]

    menu = client.get(f"/api/restaurants/{rest_id}/menu", headers=headers)
    assert menu.status_code == 200
    dish_id = menu.json()["dishes"][0]["id"]

    add = client.post("/api/cart/items", headers=headers, json={"dish_id": dish_id, "quantity": 1})
    assert add.status_code in (200, 201)

    preview = client.post("/api/orders/preview", headers=headers, json={})
    assert preview.status_code == 200
    confirmation_id = preview.json()["confirmation_id"]

    placed = client.post(
        "/api/orders",
        headers=headers,
        json={"confirmation_id": confirmation_id},
    )
    assert placed.status_code == 201
    return placed.json()["order_id"]


def test_tracking_sse_stream_requires_auth_and_isolates_users(client: TestClient) -> None:
    token_a = _create_eval_token(client)
    token_b = _create_eval_token(client)
    headers_a = {"Authorization": f"Bearer {token_a}"}
    headers_b = {"Authorization": f"Bearer {token_b}"}

    order_id = _place_quick_order(client, headers_a)

    # Unauthenticated rejected
    unauth = client.get(f"/api/orders/{order_id}/tracking/stream?max_events=1")
    assert unauth.status_code == 401

    # Cross-user rejected with 404
    cross = client.get(
        f"/api/orders/{order_id}/tracking/stream?max_events=1",
        headers=headers_b,
    )
    assert cross.status_code == 404

    # Owner receives valid SSE tracking frame
    with client.stream(
        "GET",
        f"/api/orders/{order_id}/tracking/stream?max_events=1&interval_seconds=0.1",
        headers=headers_a,
    ) as resp:
        assert resp.status_code == 200
        assert "text/event-stream" in resp.headers["content-type"]
        body = "".join(resp.iter_text())

    assert "event: tracking" in body
    data_line = next(line for line in body.splitlines() if line.startswith("data: "))
    payload = json.loads(data_line[6:])
    assert payload["order_id"] == order_id
    assert payload["tracking_mode"] == "simulated"


def test_chat_sse_stream_emits_error_cleanly_when_unconfigured(client: TestClient) -> None:
    token = _create_eval_token(client)
    headers = {"Authorization": f"Bearer {token}"}

    # Unauthenticated rejected
    unauth = client.post("/api/chat/stream", json={"message": "hi"})
    assert unauth.status_code == 401

    # Authenticated emits status + error event when LLM key is absent
    with client.stream(
        "POST",
        "/api/chat/stream",
        headers=headers,
        json={"message": "find spicy veg food"},
    ) as resp:
        assert resp.status_code == 200
        assert "text/event-stream" in resp.headers["content-type"]
        body = "".join(resp.iter_text())

    assert "event: status" in body
    assert "event: error" in body or "event: done" in body
