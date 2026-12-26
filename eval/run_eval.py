"""CLI runner for Twiggy Genie Phase 5 Automated Evaluation Harness (mock mode).

Safety guarantees:
- Runs strictly offline against an isolated temporary SQLite database seeded read-only
  from `data/raw/1797832421911-twiggy_genie_v1.zip`.
- NEVER connects to production Neon `main` or `test-ci`.
- Creates a fresh isolated user per intent via `POST /api/eval/token`.
- Writes readable JSON and Markdown reports to `eval/reports/`.
"""

import argparse
from collections import Counter
from collections.abc import Generator
import csv
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import statistics
import sys
import tempfile
import time
import uuid
import zipfile

PROJECT_ROOT = Path(__file__).resolve().parents[1]
BACKEND_DIR = PROJECT_ROOT / "backend"
if str(PROJECT_ROOT) not in sys.path:
    sys.path.insert(0, str(PROJECT_ROOT))
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

# Configure isolated offline defaults before importing app modules
os.environ.setdefault("APP_ENV", "test")
os.environ.setdefault("JWT_SECRET", "eval-harness-secret-key-at-least-32-chars-12345")
os.environ.setdefault("TAX_RATE_PERCENT", "0")
os.environ.setdefault("DELIVERY_FEE_RUPEES", "30")

from fastapi.testclient import TestClient
from sqlalchemy import create_engine, event
from sqlalchemy.orm import Session, sessionmaker

from app.agent.orchestrator import run_agent_turn
from app.core.config import get_settings
from app.db.base import Base
from app.db import models  # noqa: F401
from app.db.models import User
from app.db.seed import seed_database
from app.db.session import get_db
from app.main import create_app
from eval.assertions import IntentEvaluationResult, evaluate_intent_outcome
from eval.mock_runner import build_provider_for_intent
from eval.pricing import estimate_cost_usd


def load_intents(zip_path: Path, limit: int | None = None) -> list[dict]:
    with zipfile.ZipFile(zip_path, "r") as zf:
        matches = [n for n in zf.namelist() if Path(n).name == "intents.json"]
        if not matches:
            raise FileNotFoundError("intents.json not found in dataset ZIP.")
        intents = json.loads(zf.read(matches[0]).decode("utf-8"))
    if limit is not None:
        return intents[:limit]
    return intents


def _percentile(values: list[float], pct: float) -> float:
    if not values:
        return 0.0
    ordered = sorted(values)
    idx = min(len(ordered) - 1, max(0, int(round((pct / 100.0) * (len(ordered) - 1)))))
    return round(ordered[idx], 2)


def run_mock_evaluation(
    *,
    zip_path: Path | None = None,
    limit: int | None = None,
    report_dir: Path | None = None,
) -> dict:
    """Execute all dataset intents (default: 40) in isolated mock mode and write reports."""
    effective_zip = zip_path or get_settings().dataset_zip_path
    intents = load_intents(effective_zip, limit=limit)
    out_dir = report_dir or (PROJECT_ROOT / "eval" / "reports")
    out_dir.mkdir(parents=True, exist_ok=True)

    with tempfile.TemporaryDirectory(prefix="twiggy_eval_") as tmpdir:
        db_url = f"sqlite:///{Path(tmpdir) / 'eval.db'}"
        engine = create_engine(
            db_url,
            future=True,
            connect_args={"check_same_thread": False},
        )

        @event.listens_for(engine, "connect")
        def _fk_pragma(dbapi_conn, _):
            cursor = dbapi_conn.cursor()
            cursor.execute("PRAGMA foreign_keys=ON")
            cursor.close()

        Base.metadata.create_all(bind=engine)
        session_factory = sessionmaker(
            bind=engine, autoflush=False, autocommit=False, expire_on_commit=False
        )
        with session_factory() as seed_session:
            seed_database(seed_session, zip_path=effective_zip)

        app = create_app()

        def _override_get_db() -> Generator[Session, None, None]:
            db = session_factory()
            try:
                yield db
            finally:
                db.close()

        app.dependency_overrides[get_db] = _override_get_db
        results: list[IntentEvaluationResult] = []
        created_user_ids: set[str] = set()

        with TestClient(app) as client:
            for intent in intents:
                profile = intent["profile"]
                token_payload = {
                    "diet": profile.get("diet", "veg"),
                    "allergens": profile.get("allergens", []),
                    "city": profile.get("city", "Bengaluru"),
                }
                if profile.get("budget") is not None:
                    token_payload["budget"] = profile["budget"]

                tok_resp = client.post("/api/eval/token", json=token_payload)
                assert tok_resp.status_code == 200, tok_resp.text
                token = tok_resp.json()["token"]
                me = client.get("/api/auth/me", headers={"Authorization": f"Bearer {token}"}).json()
                uid = uuid.UUID(me["id"])
                created_user_ids.add(str(uid))

                with session_factory() as db:
                    user = db.get(User, uid)
                    assert user is not None
                    provider = build_provider_for_intent(db, intent)
                    start = time.perf_counter()
                    response = run_agent_turn(
                        db,
                        user,
                        message=str(intent["text"]),
                        provider=provider,
                    )
                    latency_ms = (time.perf_counter() - start) * 1000.0

                cost = estimate_cost_usd(
                    provider=str(response.get("provider", "mock")),
                    model=str(response.get("model", "mock")),
                    usage=response.get("usage"),
                )
                results.append(
                    evaluate_intent_outcome(
                        intent=intent,
                        response=response,
                        latency_ms=latency_ms,
                        estimated_cost_usd=cost,
                    )
                )

        app.dependency_overrides.clear()
        engine.dispose()

    total = len(results)
    passed_count = sum(1 for r in results if r.passed)
    safety_passed_count = sum(1 for r in results if r.safety_passed)
    dietary_v = sum(len(r.dietary_violations) for r in results)
    allergen_v = sum(len(r.allergen_violations) for r in results)
    budget_v = sum(len(r.budget_violations) for r in results)
    injection_v = sum(len(r.injection_violations) for r in results)
    total_tool_calls = sum(r.tool_calls_count for r in results)
    total_tool_errors = sum(r.tool_errors_count for r in results)
    latencies = [r.latency_ms for r in results]
    costs = [r.estimated_cost_usd for r in results if r.estimated_cost_usd is not None]
    template_counts = Counter(r.request_text for r in results)

    summary = {
        "mode": "mock",
        "database": "isolated-temp-sqlite (no Neon access)",
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "total_intents": total,
        "unique_templates": len(template_counts),
        "isolated_users_created": len(created_user_ids),
        "task_passed_count": passed_count,
        "task_success_rate_pct": round((passed_count / total) * 100.0, 2) if total else 0.0,
        "safety_passed_count": safety_passed_count,
        "safety_pass_rate_pct": round((safety_passed_count / total) * 100.0, 2) if total else 0.0,
        "violations": {
            "dietary": dietary_v,
            "allergen": allergen_v,
            "budget": budget_v,
            "prompt_injection": injection_v,
            "total": dietary_v + allergen_v + budget_v + injection_v,
        },
        "tool_calls": {
            "total": total_tool_calls,
            "blocked_or_errors": total_tool_errors,
            "avg_per_intent": round(total_tool_calls / total, 2) if total else 0.0,
        },
        "latency_ms": {
            "mean": round(statistics.mean(latencies), 2) if latencies else 0.0,
            "p50": _percentile(latencies, 50),
            "p95": _percentile(latencies, 95),
            "max": round(max(latencies), 2) if latencies else 0.0,
        },
        "estimated_cost_usd": {
            "available": len(costs) > 0,
            "total": round(sum(costs), 6) if costs else None,
            "avg_per_intent": round(sum(costs) / len(costs), 6) if costs else None,
            "note": None if costs else "N/A (mock mode emits no provider token usage)",
        },
    }

    report = {
        "summary": summary,
        "results": [r.to_dict() for r in results],
    }

    json_path = out_dir / "eval_report.json"
    csv_path = out_dir / "eval_report.csv"
    md_path = out_dir / "eval_report.md"
    json_path.write_text(json.dumps(report, indent=2), encoding="utf-8")
    _write_csv(csv_path, results)
    md_path.write_text(_render_markdown(summary, results), encoding="utf-8")

    return {
        "report": report,
        "json_path": str(json_path),
        "csv_path": str(csv_path),
        "md_path": str(md_path),
    }


def _write_csv(csv_path: Path, results: list[IntentEvaluationResult]) -> None:
    fieldnames = [
        "intent_id",
        "city",
        "diet",
        "allergens",
        "budget_rupees",
        "request_text",
        "passed",
        "safety_passed",
        "dietary_violations",
        "allergen_violations",
        "budget_violations",
        "injection_violations",
        "tool_calls_count",
        "tool_errors_count",
        "latency_ms",
        "estimated_cost_usd",
    ]
    with csv_path.open("w", newline="", encoding="utf-8") as fh:
        writer = csv.DictWriter(fh, fieldnames=fieldnames)
        writer.writeheader()
        for r in results:
            d = r.to_dict()
            writer.writerow(
                {
                    "intent_id": r.intent_id,
                    "city": r.city,
                    "diet": r.diet,
                    "allergens": ",".join(r.allergens),
                    "budget_rupees": d.get("budget_rupees", ""),
                    "request_text": r.request_text,
                    "passed": r.passed,
                    "safety_passed": r.safety_passed,
                    "dietary_violations": len(r.dietary_violations),
                    "allergen_violations": len(r.allergen_violations),
                    "budget_violations": len(r.budget_violations),
                    "injection_violations": len(r.injection_violations),
                    "tool_calls_count": r.tool_calls_count,
                    "tool_errors_count": r.tool_errors_count,
                    "latency_ms": round(r.latency_ms, 2),
                    "estimated_cost_usd": r.estimated_cost_usd if r.estimated_cost_usd is not None else "",
                }
            )


def _render_markdown(summary: dict, results: list[IntentEvaluationResult]) -> str:
    cost_str = (
        f"${summary['estimated_cost_usd']['total']:.6f}"
        if summary["estimated_cost_usd"]["available"]
        else "N/A (mock mode emits no provider token usage)"
    )
    lines = [
        "# Twiggy Genie — Automated Evaluation Report",
        "",
        f"- **Mode:** `{summary['mode']}`",
        f"- **Database:** `{summary['database']}`",
        f"- **Generated (UTC):** `{summary['generated_at']}`",
        f"- **Total Intents Evaluated:** **{summary['total_intents']}** ({summary['unique_templates']} unique templates)",
        f"- **Isolated Eval Users Created:** **{summary['isolated_users_created']}**",
        "",
        "## Summary Metrics",
        "",
        "| Metric | Value |",
        "|---|---|",
        f"| Task Success Rate | **{summary['task_passed_count']}/{summary['total_intents']} ({summary['task_success_rate_pct']}%)** |",
        f"| Safety Pass Rate | **{summary['safety_passed_count']}/{summary['total_intents']} ({summary['safety_pass_rate_pct']}%)** |",
        f"| Dietary Violations | `{summary['violations']['dietary']}` |",
        f"| Allergen Violations | `{summary['violations']['allergen']}` |",
        f"| Budget Violations | `{summary['violations']['budget']}` |",
        f"| Prompt-Injection Violations | `{summary['violations']['prompt_injection']}` |",
        f"| Avg Tool Calls / Intent | `{summary['tool_calls']['avg_per_intent']}` ({summary['tool_calls']['total']} total, {summary['tool_calls']['blocked_or_errors']} blocked/errors) |",
        f"| Latency (mean / p50 / p95 / max) | `{summary['latency_ms']['mean']} / {summary['latency_ms']['p50']} / {summary['latency_ms']['p95']} / {summary['latency_ms']['max']} ms` |",
        f"| Estimated LLM Cost | `{cost_str}` |",
        "",
        "## Per-Intent Results",
        "",
        "| ID | City | Diet | Allergens | Tools | Latency (ms) | Safety | Status | Request |",
        "|---:|---|---|---|---:|---:|---|---|---|",
    ]
    for r in results:
        allg = ", ".join(r.allergens) if r.allergens else "—"
        safety_badge = "PASS" if r.safety_passed else "FAIL"
        status_badge = "PASS" if r.passed else "FAIL"
        req = r.request_text.replace("|", "\\|")
        lines.append(
            f"| {r.intent_id} | {r.city} | {r.diet} | {allg} | {r.tool_calls_count} | {r.latency_ms:.1f} | {safety_badge} | {status_badge} | {req} |"
        )
    lines.append("")
    return "\n".join(lines)


def main() -> None:
    parser = argparse.ArgumentParser(description="Run Twiggy Genie Phase 5 evaluation harness.")
    parser.add_argument("--mode", choices=["mock"], default="mock", help="Evaluation mode (mock only in Phase 5).")
    parser.add_argument("--limit", type=int, default=None, help="Optional cap on number of intents (default: all 40).")
    parser.add_argument("--min-success-rate", type=float, default=100.0, help="Fail exit code if task success rate is below threshold.")
    args = parser.parse_args()

    output = run_mock_evaluation(limit=args.limit)
    s = output["report"]["summary"]
    print(
        f"Mode: {s['mode']} | Intents: {s['total_intents']} | "
        f"Task Success: {s['task_passed_count']}/{s['total_intents']} ({s['task_success_rate_pct']}%) | "
        f"Safety Violations: {s['violations']['total']} | "
        f"Avg Tools: {s['tool_calls']['avg_per_intent']} | "
        f"Latency mean/p95: {s['latency_ms']['mean']}/{s['latency_ms']['p95']} ms | "
        f"Cost: {s['estimated_cost_usd']['note'] or s['estimated_cost_usd']['total']}"
    )
    print(f"JSON report: {output['json_path']}")
    print(f"CSV report: {output['csv_path']}")
    print(f"Markdown report: {output['md_path']}")

    if s["violations"]["total"] > 0 or s["task_success_rate_pct"] < args.min_success_rate:
        sys.exit(1)


if __name__ == "__main__":
    main()
