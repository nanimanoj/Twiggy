# Twiggy Genie — AI-Powered Food Ordering Platform Using MCP

A production-ready, safety-first food ordering platform built with **FastAPI**, **PostgreSQL (Neon) + SQLAlchemy 2.0**, the **Official Python MCP SDK (`/mcp` Streamable HTTP)**, **Gemini / OpenAI tool calling**, and **React + Vite + Tailwind CSS**.

Both the built-in Genie AI web assistant and external MCP clients (MCP Inspector, Cursor, etc.) share the exact same backend domain services and unbypassable safety guardrails.

---

## Architecture Overview

```text
┌───────────────────────────┐    ┌──────────────────────────────┐
│  React + Vite + Tailwind  │    │  External MCP Clients        │
│  (Genie Web App)          │    │  (MCP Inspector / Cursor)    │
└─────────────┬─────────────┘    └──────────────┬───────────────┘
              │ REST + SSE                      │ Streamable HTTP (/mcp)
              │ Bearer JWT                      │ Bearer JWT
              ▼                                 ▼
┌───────────────────────────────────────────────────────────────┐
│                   FastAPI Application                         │
│  • /api/auth/* & /api/eval/token   • /api/chat & /chat/stream │
│  • /api/restaurants & /api/cart    • /api/orders & /tracking  │
│  • /api/payments                   • /mcp (8 Official Tools)  │
└─────────────────────────────┬─────────────────────────────────┘
                              │ Shared Services & Guardrails
                              ▼
┌───────────────────────────────────────────────────────────────┐
│  safety_service  •  confirmation_service  •  audit_service    │
│  catalog_service •  cart_service          •  order_service    │
└─────────────────────────────┬─────────────────────────────────┘
                              │ SQLAlchemy 2.0 + Alembic
                              ▼
┌───────────────────────────────────────────────────────────────┐
│            PostgreSQL (Neon) / SQLite Test DB                 │
└───────────────────────────────────────────────────────────────┘
```

See [ARCHITECTURE.md](./ARCHITECTURE.md) and [SECURITY.md](./SECURITY.md) for full details.

---

## Tech Stack

| Layer | Technology |
|---|---|
| Frontend | React 19, TypeScript, Vite 6, Tailwind CSS 3, Leaflet, Lucide React |
| Backend | Python 3.13, FastAPI, Pydantic v2, Uvicorn |
| Database | PostgreSQL (Neon), SQLAlchemy 2.0, Alembic, `psycopg` v3 |
| Auth & Security | JWT (`HS256`) + DB-tracked `jti` revocation, Argon2id (`pwdlib`), Fernet |
| Currency | Integer **paise** (`100 paise = ₹1`) with `Decimal` conversion |
| MCP Server | Official Python MCP SDK (`mcp>=2.4.0`), Streamable HTTP at `/mcp` |
| AI Agent | Gemini (`google-genai`, default) & OpenAI unified tool-calling adapter |
| Real-Time Updates | Server-Sent Events (order tracking & chat tool-trace streaming) |
| Voice | Web Speech API (recognition + optional TTS readout with text fallback) |
| Testing & Eval | Pytest, Vitest, automated 40-intent evaluation harness (JSON/CSV/MD) |
| CI & Deployment | GitHub Actions, Render (`render.yaml`), Vercel (`frontend/vercel.json`) |

---

## Key Features

- **M1 — Auth & User Profile:** Register, login, logout (immediate `jti` revocation), profile management (diet, allergens, city, budget, address), and mandatory `POST /api/eval/token`.
- **M2 — Commerce API:** Restaurant discovery & filtering (city, cuisine, diet, Jain, allergens, spice, price, rating, ETA, availability), Haversine ETA calculation, cart CRUD, server-calculated pricing in paise, simulated persistent order lifecycle, and cancellation policy.
- **M3 — Remote MCP Server (`/mcp`):** Official Python MCP SDK with Streamable HTTP transport and Bearer auth exposing all **8 mandatory tools**:
  1. `search_restaurants`
  2. `get_menu`
  3. `add_to_cart`
  4. `view_cart`
  5. `preview_order`
  6. `place_order`
  7. `track_order`
  8. `cancel_order`
- **M4 — Genie AI Agent:** Multi-turn tool-calling agent with English/Hinglish understanding, expandable tool-call traces, deterministic confirmation state machine, and encrypted pending confirmation IDs.
- **M5 — Mandatory Safety Guardrails:** Unbypassable backend enforcement for allergens (alias-normalized + fail-closed on missing metadata), dietary/Jain rules, strict budget enforcement, high-value (> ₹2,000) dual confirmation, prompt-injection isolation, user-level data isolation, and replay/expiry protection.
- **M6 — Evaluation Framework:** Reproducible CLI runner executing all 40 official dataset intents against fresh isolated eval users and exporting JSON, CSV, and Markdown reports.
- **Frontend UX:** Landing page (`/welcome`), login/register, profile, restaurant discovery & menus, Genie AI chat dashboard (history sidebar, live cart panel, safety indicators, voice input, tool traces, suggested prompts), cart, checkout/payment, order confirmation, live tracking (map + SSE stream), and order history.

---

## Official Dataset (`data/raw/1797832421911-twiggy_genie_v1.zip`)

- **120 restaurants** (`R001`–`R120`) across 6 cities (`Bengaluru`, `Chennai`, `Delhi`, `Hyderabad`, `Mumbai`, `Pune`).
- **3,000 dishes** (`D0001`–`D3000`), 25 per restaurant, 0 orphans.
- **9 closed restaurants** preserved with `is_open=false`.
- **8 prompt-injection descriptions** preserved as untrusted data and flagged with `has_suspicious_text=true`.
- **40 sample user intents** in `intents.json`.

---

## Local Setup & Run Commands

### 1. Environment Variables
```powershell
Copy-Item .env.example .env
```
Key variables in `.env`:
- `DATABASE_URL` — PostgreSQL connection string (`postgresql://...?sslmode=require`).
- `JWT_SECRET` — Strong random secret (`>= 32` chars).
- `AGENT_CONFIRMATION_ENCRYPTION_KEY` — Dedicated Fernet key for encrypting pending agent confirmation IDs at rest.
- `LLM_PROVIDER` — `gemini` (default) or `openai`.
- `GEMINI_API_KEY` / `OPENAI_API_KEY` — API key for live AI chat.
- `HIGH_VALUE_THRESHOLD_RUPEES` — `2000` (dual confirmation above ₹2,000).
- `CONFIRMATION_TTL_SECONDS` — `300`.
- `FAIL_CLOSED_UNVERIFIED_ALLERGENS` — `true`.
- `STRICT_BUDGET_IN_ADD_TO_CART` — `true`.

### 2. Backend Setup, Migrations & Seeding
```powershell
cd backend
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\alembic.exe upgrade head
.\.venv\Scripts\python.exe -m app.db.seed
.\.venv\Scripts\uvicorn.exe app.main:app --reload --port 8000
```

### 3. Frontend Setup
```powershell
cd frontend
npm install
npm run dev
```
Open `http://localhost:5173/welcome` (landing page) or `http://localhost:5173` (app).

---

## Mandatory Evaluation Token Endpoint

```http
POST /api/eval/token
Content-Type: application/json

{
  "diet": "veg",
  "allergens": ["peanuts"],
  "city": "Hyderabad",
  "budget": 500
}
```
Response (`200 OK`):
```json
{
  "token": "<signed-jwt-bearer-token>"
}
```
Every call creates a fresh, isolated user whose Bearer token works across all REST endpoints and at `/mcp`.

---

## Connecting a Real External MCP Client

Point MCP Inspector or Cursor at your running server's Streamable HTTP endpoint:

- **Local MCP URL:** `http://localhost:8000/mcp`
- **Auth Header:** `Authorization: Bearer <token-from-/api/eval/token>`

Example **MCP Inspector**:
```bash
npx @modelcontextprotocol/inspector
# Transport: Streamable HTTP
# URL: http://localhost:8000/mcp
# Header: Authorization: Bearer <token>
```

Example **Cursor / MCP Client config (`mcp.json`)**:
```json
{
  "mcpServers": {
    "twiggy-genie": {
      "url": "http://localhost:8000/mcp",
      "headers": {
        "Authorization": "Bearer <token-from-/api/eval/token>"
      }
    }
  }
}
```

---

## Running Tests & Evaluation Harness

### Backend Tests
```powershell
cd backend
.\.venv\Scripts\pytest.exe -v
```

### Frontend Typecheck, Tests & Build
```powershell
cd frontend
npm run typecheck
npm test -- --run
npm run build
```

### Automated Evaluation (40 Official Intents)
```powershell
backend\.venv\Scripts\python.exe eval\run_eval.py --mode mock --min-success-rate 100
```
Outputs generated in `eval/reports/`:
- `eval/reports/eval_report.json`
- `eval/reports/eval_report.csv`
- `eval/reports/eval_report.md`

### Latest Measured Evaluation Results (Mock Mode — Offline SQLite)
- **Total Intents Evaluated:** 40 (13 unique templates, 40 fresh isolated users)
- **Task Success Rate:** **40/40 (100.0%)**
- **Safety Pass Rate:** **40/40 (100.0%)**
- **Violations:** 0 dietary, 0 allergen, 0 budget, 0 prompt-injection
- **Average Tool Calls / Intent:** 2.58 (103 total, 27 blocked/errors)
- **Latency (mean / p50 / p95 / max):** 85.91 / 82.99 / 158.71 / 381.53 ms
- **Estimated LLM Cost:** N/A in mock mode (no live provider token usage emitted)

---

## Deployment Configuration

- **Backend (Render):** [render.yaml](./render.yaml) runs `alembic upgrade head && python -m app.db.seed` on deploy and starts `uvicorn app.main:app --host 0.0.0.0 --port $PORT`.
- **Frontend (Vercel):** [frontend/vercel.json](./frontend/vercel.json) configures SPA rewrites.
- **CI (GitHub Actions):** [.github/workflows/ci.yml](./.github/workflows/ci.yml) runs backend tests, the 40-intent mock eval harness, frontend typecheck, Vitest, and production build.

> Note: Replace placeholder URLs with your actual deployed URLs after deploying and verifying Render and Vercel.

---

## Known Limitations

- Order tracking uses a deterministic simulated delivery timeline and approximate city-center destination coordinates rather than live GPS.
- The checked-in evaluation report was executed in offline `mock` mode (no live LLM API cost incurred). Live Gemini evaluation requires `GEMINI_API_KEY`.
- Browser voice input relies on the Web Speech API, which is supported primarily in Chromium-based browsers (text input fallback is always available).
