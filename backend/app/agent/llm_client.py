"""Unified LLM provider adapter (`LLM_PROVIDER=gemini` default, plus `openai`)."""

from dataclasses import dataclass, field
import json
from typing import Any, Protocol
import uuid

from fastapi import status

from app.core.config import get_settings
from app.core.exceptions import AppError


@dataclass(frozen=True)
class ToolSpec:
    name: str
    description: str
    parameters_json_schema: dict[str, Any]


@dataclass(frozen=True)
class ToolCallRequest:
    call_id: str
    name: str
    arguments: dict[str, Any]
    thought_signature: bytes | None = None


@dataclass(frozen=True)
class LLMMessage:
    role: str  # "user" | "assistant" | "tool"
    content: str = ""
    tool_calls: list[ToolCallRequest] = field(default_factory=list)
    tool_call_id: str | None = None
    tool_name: str | None = None


@dataclass(frozen=True)
class LLMUsage:
    prompt_tokens: int = 0
    completion_tokens: int = 0
    total_tokens: int = 0


@dataclass(frozen=True)
class LLMResponse:
    text: str = ""
    tool_calls: list[ToolCallRequest] = field(default_factory=list)
    usage: LLMUsage | None = None


class LLMProvider(Protocol):
    provider_name: str
    model_name: str

    def generate(
        self,
        *,
        system_prompt: str,
        messages: list[LLMMessage],
        tools: list[ToolSpec],
    ) -> LLMResponse: ...


def _strip_additional_properties(schema: Any) -> Any:
    """Gemini FunctionDeclaration rejects some JSON Schema keywords like `additionalProperties` / `exclusiveMinimum`."""
    if isinstance(schema, dict):
        return {
            k: _strip_additional_properties(v)
            for k, v in schema.items()
            if k
            not in {
                "additionalProperties",
                "$schema",
                "title",
                "exclusiveMinimum",
                "exclusiveMaximum",
            }
        }
    if isinstance(schema, list):
        return [_strip_additional_properties(item) for item in schema]
    return schema


class GeminiProvider:
    """Official `google-genai` tool-calling adapter."""

    def __init__(self, api_key: str, model_name: str) -> None:
        if not api_key:
            raise AppError(
                code="LLM_NOT_CONFIGURED",
                message="GEMINI_API_KEY is not configured. Set it in .env to use live chat.",
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            )
        from google import genai  # lazy import so tests stay fast without live SDK

        self._genai = genai
        self._client = genai.Client(api_key=api_key)
        self.provider_name = "gemini"
        self.model_name = model_name

    def generate(
        self,
        *,
        system_prompt: str,
        messages: list[LLMMessage],
        tools: list[ToolSpec],
    ) -> LLMResponse:
        from google.genai import types

        func_decls = [
            types.FunctionDeclaration(
                name=t.name,
                description=t.description,
                parameters=_strip_additional_properties(t.parameters_json_schema),
            )
            for t in tools
        ]
        contents: list[Any] = []
        for msg in messages:
            if msg.role == "user":
                contents.append(types.Content(role="user", parts=[types.Part(text=msg.content)]))
            elif msg.role == "assistant":
                parts: list[Any] = []
                if msg.content:
                    parts.append(types.Part(text=msg.content))
                for tc in msg.tool_calls:
                    part_kwargs: dict[str, Any] = {
                        "function_call": types.FunctionCall(name=tc.name, args=tc.arguments)
                    }
                    if tc.thought_signature is not None:
                        part_kwargs["thought_signature"] = tc.thought_signature
                    parts.append(types.Part(**part_kwargs))
                if parts:
                    contents.append(types.Content(role="model", parts=parts))
            elif msg.role == "tool":
                try:
                    parsed = json.loads(msg.content) if msg.content else {}
                except json.JSONDecodeError:
                    parsed = {"result": msg.content}
                contents.append(
                    types.Content(
                        role="user",
                        parts=[
                            types.Part(
                                function_response=types.FunctionResponse(
                                    name=msg.tool_name or "tool",
                                    response=parsed if isinstance(parsed, dict) else {"result": parsed},
                                )
                            )
                        ],
                    )
                )

        config = types.GenerateContentConfig(
            system_instruction=system_prompt,
            tools=[types.Tool(function_declarations=func_decls)] if func_decls else None,
            temperature=0.2,
        )
        try:
            resp = self._client.models.generate_content(
                model=self.model_name,
                contents=contents,
                config=config,
            )
        except AppError:
            raise
        except Exception as exc:
            err_code = getattr(exc, "code", None)
            err_text = str(exc).lower()
            if err_code in (401, 403) or "api_key" in err_text or "api key" in err_text or "unauthenticated" in err_text:
                raise AppError(
                    code="LLM_AUTH_ERROR",
                    message="AI assistant authentication failed. Please check the configured Gemini API key.",
                    status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                ) from exc
            if err_code == 429 or "quota" in err_text or "rate limit" in err_text or "resource_exhausted" in err_text:
                raise AppError(
                    code="LLM_RATE_LIMITED",
                    message="AI assistant is temporarily busy. Please try again in a moment.",
                    status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                ) from exc
            raise AppError(
                code="LLM_PROVIDER_ERROR",
                message="AI assistant is temporarily unavailable. Please try again shortly.",
                status_code=status.HTTP_502_BAD_GATEWAY,
            ) from exc

        text_parts: list[str] = []
        tool_calls: list[ToolCallRequest] = []
        candidates = getattr(resp, "candidates", None) or []
        if candidates and getattr(candidates[0], "content", None):
            for part in candidates[0].content.parts or []:
                if getattr(part, "text", None):
                    text_parts.append(part.text)
                fc = getattr(part, "function_call", None)
                if fc is not None and getattr(fc, "name", None):
                    tool_calls.append(
                        ToolCallRequest(
                            call_id=f"call_{uuid.uuid4().hex[:12]}",
                            name=fc.name,
                            arguments=dict(fc.args or {}),
                            thought_signature=getattr(part, "thought_signature", None),
                        )
                    )

        usage: LLMUsage | None = None
        um = getattr(resp, "usage_metadata", None)
        if um is not None:
            p_tok = int(getattr(um, "prompt_token_count", 0) or 0)
            c_tok = int(getattr(um, "candidates_token_count", 0) or 0)
            t_tok = int(getattr(um, "total_token_count", p_tok + c_tok) or (p_tok + c_tok))
            usage = LLMUsage(prompt_tokens=p_tok, completion_tokens=c_tok, total_tokens=t_tok)

        return LLMResponse(text="\n".join(text_parts).strip(), tool_calls=tool_calls, usage=usage)


class OpenAIProvider:
    """Official `openai` tool-calling adapter."""

    def __init__(self, api_key: str, model_name: str) -> None:
        if not api_key:
            raise AppError(
                code="LLM_NOT_CONFIGURED",
                message="OPENAI_API_KEY is not configured. Set it in .env to use OpenAI.",
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            )
        from openai import OpenAI

        self._client = OpenAI(api_key=api_key)
        self.provider_name = "openai"
        self.model_name = model_name

    def generate(
        self,
        *,
        system_prompt: str,
        messages: list[LLMMessage],
        tools: list[ToolSpec],
    ) -> LLMResponse:
        oai_messages: list[dict[str, Any]] = [{"role": "system", "content": system_prompt}]
        for msg in messages:
            if msg.role == "user":
                oai_messages.append({"role": "user", "content": msg.content})
            elif msg.role == "assistant":
                entry: dict[str, Any] = {"role": "assistant", "content": msg.content or None}
                if msg.tool_calls:
                    entry["tool_calls"] = [
                        {
                            "id": tc.call_id,
                            "type": "function",
                            "function": {
                                "name": tc.name,
                                "arguments": json.dumps(tc.arguments),
                            },
                        }
                        for tc in msg.tool_calls
                    ]
                oai_messages.append(entry)
            elif msg.role == "tool":
                oai_messages.append(
                    {
                        "role": "tool",
                        "tool_call_id": msg.tool_call_id or "call_unknown",
                        "content": msg.content,
                    }
                )

        oai_tools = [
            {
                "type": "function",
                "function": {
                    "name": t.name,
                    "description": t.description,
                    "parameters": t.parameters_json_schema,
                },
            }
            for t in tools
        ]
        completion = self._client.chat.completions.create(
            model=self.model_name,
            messages=oai_messages,
            tools=oai_tools if oai_tools else None,
            temperature=0.2,
        )
        choice = completion.choices[0].message
        tool_calls: list[ToolCallRequest] = []
        for tc in choice.tool_calls or []:
            try:
                args = json.loads(tc.function.arguments or "{}")
            except json.JSONDecodeError:
                args = {}
            tool_calls.append(
                ToolCallRequest(
                    call_id=tc.id,
                    name=tc.function.name,
                    arguments=args if isinstance(args, dict) else {},
                )
            )
        usage: LLMUsage | None = None
        raw_usage = getattr(completion, "usage", None)
        if raw_usage is not None:
            p_tok = int(getattr(raw_usage, "prompt_tokens", 0) or 0)
            c_tok = int(getattr(raw_usage, "completion_tokens", 0) or 0)
            t_tok = int(getattr(raw_usage, "total_tokens", p_tok + c_tok) or (p_tok + c_tok))
            usage = LLMUsage(prompt_tokens=p_tok, completion_tokens=c_tok, total_tokens=t_tok)

        return LLMResponse(text=(choice.content or "").strip(), tool_calls=tool_calls, usage=usage)


def get_llm_provider() -> LLMProvider:
    """Instantiate the configured LLM provider (`LLM_PROVIDER=gemini` default)."""
    settings = get_settings()
    if settings.llm_provider == "local":
        from app.agent.local_provider import LocalGenieProvider

        return LocalGenieProvider()
    if settings.llm_provider == "gemini":
        return GeminiProvider(settings.gemini_api_key.strip(), settings.gemini_model)
    if settings.llm_provider == "openai":
        return OpenAIProvider(settings.openai_api_key.strip(), settings.openai_model)
    raise AppError(
        code="LLM_NOT_CONFIGURED",
        message=f"Unsupported LLM_PROVIDER '{settings.llm_provider}'.",
        status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
    )
