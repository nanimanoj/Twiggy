"""Pydantic schemas for conversational AI ordering endpoints."""

from typing import Any

from pydantic import BaseModel, Field


class ChatRequest(BaseModel):
    message: str = Field(min_length=1, max_length=2000)
    session_id: str | None = Field(default=None, max_length=64)
    delivery_address: str | None = Field(default=None, max_length=500)


class ToolTraceEntry(BaseModel):
    tool: str
    arguments: dict[str, Any]
    ok: bool
    error_code: str | None = None


class ChatResponse(BaseModel):
    session_id: str
    reply: str
    confirmation_step: str
    requires_high_value_confirmation: bool
    cards: dict[str, Any]
    tool_trace: list[ToolTraceEntry]
    provider: str
    model: str
    usage: dict[str, int] | None = None


class ChatSessionSummary(BaseModel):
    session_id: str
    title: str
    confirmation_step: str
    requires_high_value_confirmation: bool
    created_at: str
    updated_at: str


class ChatMessageOut(BaseModel):
    id: str
    role: str
    content: str
    tool_calls: list[dict[str, Any]] | None = None
    created_at: str


class ChatSessionDetailResponse(ChatSessionSummary):
    messages: list[ChatMessageOut]
