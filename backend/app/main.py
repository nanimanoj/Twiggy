"""FastAPI application entrypoint for Twiggy Genie (REST API + `/mcp` Streamable HTTP)."""

from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import Depends, FastAPI, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from sqlalchemy.orm import Session
from starlette.routing import Route

from app.api.advanced import router as advanced_router
from app.api.auth import router as auth_router
from app.api.cart import router as cart_router
from app.api.chat import router as chat_router
from app.api.eval import router as eval_router
from app.api.orders import router as orders_router
from app.api.payments import router as payments_router
from app.api.restaurants import router as restaurants_router
from app.core.config import get_settings
from app.core.exceptions import register_exception_handlers
from app.db.session import check_db_connection, get_db
from app.mcp.auth import DbProvider, MCPBearerAuthMiddleware
from app.mcp.server import build_mcp_transport_security, create_mcp_server


def create_app() -> FastAPI:
    settings = get_settings()
    settings.validate_runtime_security()

    # Lazily resolves FastAPI dependency_overrides[get_db] when present (pytest-friendly)
    def _db_provider_getter() -> DbProvider:
        return app.dependency_overrides.get(get_db, get_db)

    mcp_server = create_mcp_server(_db_provider_getter)
    mcp_starlette_app = mcp_server.streamable_http_app(
        streamable_http_path="/",
        stateless_http=True,
        json_response=True,
        transport_security=build_mcp_transport_security(),
    )
    mcp_asgi_handler = MCPBearerAuthMiddleware(
        mcp_starlette_app.routes[0].app,
        _db_provider_getter,
    )

    @asynccontextmanager
    async def lifespan(_: FastAPI) -> AsyncIterator[None]:
        async with mcp_server.session_manager.run():
            yield

    app = FastAPI(
        title=settings.app_name,
        version="0.1.0",
        description="Twiggy Genie — AI Food Ordering Platform using MCP",
        lifespan=lifespan,
    )

    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    register_exception_handlers(app)

    @app.get("/health", tags=["health"])
    def health(db: Session = Depends(get_db)) -> JSONResponse:
        try:
            db_ok = check_db_connection(db)
        except Exception:
            return JSONResponse(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                content={"status": "degraded", "database": "unreachable"},
            )
        return JSONResponse(
            status_code=status.HTTP_200_OK,
            content={
                "status": "ok" if db_ok else "degraded",
                "database": "connected" if db_ok else "error",
                "llm_provider": settings.llm_provider,
                "mcp_endpoint": "/mcp",
            },
        )

    app.include_router(auth_router)
    app.include_router(eval_router)
    app.include_router(restaurants_router)
    app.include_router(cart_router)
    app.include_router(orders_router)
    app.include_router(payments_router)
    app.include_router(chat_router)
    app.include_router(advanced_router)

    # Serve /mcp directly without 307 trailing-slash redirects
    app.router.routes.append(
        Route("/mcp", endpoint=mcp_asgi_handler, methods=["GET", "POST", "DELETE", "OPTIONS"])
    )
    app.router.routes.append(
        Route("/mcp/", endpoint=mcp_asgi_handler, methods=["GET", "POST", "DELETE", "OPTIONS"])
    )

    return app


app = create_app()
