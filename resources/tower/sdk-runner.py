"""
Per-employee Antigravity Python SDK worker spawned by local-bridge.mjs.
Runs with its working directory (cwd) pinned to the whitelisted floor project folder.
Reads newline-delimited JSON commands from stdin (`chat`, `cancel`, `close`)
and streams structured JSON events (`thought`, `tool_call`, `reply_delta`, `reply`, `cancelled`, `error`) on stdout.
"""
import asyncio
import json
import sys
import time
import traceback


def emit(payload: dict) -> None:
    sys.stdout.write(json.dumps(payload, ensure_ascii=False) + "\n")
    sys.stdout.flush()


async def execute_chat_turn(agent, prompt: str) -> None:
    emit({"type": "turn_start", "prompt": prompt})

    try:
        response = await agent.chat(prompt)

        async def stream_thoughts() -> None:
            try:
                async for thought in response.thoughts:
                    text = str(thought).strip()
                    if text:
                        emit({"type": "thought", "text": text[:300]})
            except asyncio.CancelledError:
                raise
            except Exception:
                pass

        async def stream_tools() -> None:
            try:
                async for call in response.tool_calls:
                    emit({
                        "type": "tool_call",
                        "name": getattr(call, "name", "tool"),
                        "args": getattr(call, "args", {}) or {},
                    })
            except asyncio.CancelledError:
                raise
            except Exception:
                pass

        async def stream_tokens() -> str:
            chunks: list[str] = []
            last_emit = time.monotonic()
            pending_chars = 0
            async for token in response:
                s = str(token)
                chunks.append(s)
                pending_chars += len(s)
                now = time.monotonic()
                if pending_chars >= 40 or (now - last_emit) >= 0.16:
                    emit({"type": "reply_delta", "text": "".join(chunks)[:3000]})
                    last_emit = now
                    pending_chars = 0
            return "".join(chunks)

        thoughts_task = asyncio.create_task(stream_thoughts())
        tools_task = asyncio.create_task(stream_tools())
        try:
            full_reply = await stream_tokens()
            await asyncio.gather(thoughts_task, tools_task, return_exceptions=True)
        except asyncio.CancelledError:
            thoughts_task.cancel()
            tools_task.cancel()
            await asyncio.gather(thoughts_task, tools_task, return_exceptions=True)
            raise

        emit({"type": "reply", "text": full_reply})
        emit({"type": "turn_done"})
    except asyncio.CancelledError:
        emit({"type": "cancelled"})
    except Exception as exc:
        emit({"type": "error", "error": str(exc)})


async def run_worker() -> None:
    try:
        from google.antigravity import Agent, LocalAgentConfig, CapabilitiesConfig
    except Exception as exc:
        emit({"type": "fatal", "error": f"google-antigravity SDK não instalado: {exc}"})
        return

    init_line = sys.stdin.readline()
    if not init_line:
        return
    init_cfg = json.loads(init_line)
    role_instructions = init_cfg.get("systemInstructions") or (
        "Você é um agente especialista da TelTech trabalhando no diretório atual do projeto. "
        "Responda em português de forma clara, objetiva e profissional."
    )
    allow_write = bool(init_cfg.get("allowWrite", True))

    config = LocalAgentConfig(
        system_instructions=role_instructions,
        capabilities=CapabilitiesConfig() if allow_write else None,
    )

    loop = asyncio.get_running_loop()
    active_task: asyncio.Task | None = None

    async with Agent(config) as agent:
        emit({"type": "ready"})

        while True:
            line = await loop.run_in_executor(None, sys.stdin.readline)
            if not line:
                break
            line = line.strip()
            if not line:
                continue

            try:
                cmd = json.loads(line)
            except Exception:
                continue

            action = cmd.get("action")
            if action == "close":
                if active_task and not active_task.done():
                    active_task.cancel()
                    await asyncio.gather(active_task, return_exceptions=True)
                break

            if action == "cancel":
                if active_task and not active_task.done():
                    active_task.cancel()
                continue

            if action == "chat":
                prompt = str(cmd.get("prompt") or "").strip()
                if not prompt:
                    continue
                if active_task and not active_task.done():
                    active_task.cancel()
                    await asyncio.gather(active_task, return_exceptions=True)
                active_task = asyncio.create_task(execute_chat_turn(agent, prompt))


if __name__ == "__main__":
    try:
        asyncio.run(run_worker())
    except Exception:
        emit({"type": "fatal", "error": traceback.format_exc()})
