# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0

"""Match a browser door receipt against two live observers of the same Paris session."""
import asyncio
import base64
from contextlib import asynccontextmanager
import json
import os


async def read_native(pipe, expected=None):
    while line := await pipe.readline():
        state = json.loads(line)
        if state.get("connected") and expected is None:
            return state
        if (state.get("connected") and state["id"] == expected["object"]
                and state["revision"] == expected["revision"]):
            assert state["manifest_sha256"] == expected["manifest"]
            assert state["entity"] == expected["entity"]
            assert state["open"] == (expected["open"] == "true")
            return state
    raise RuntimeError("Native observer exited before the shared revision")


async def match_mcp(process, native):
    request_id = 0
    while True:
        request_id += 1
        request = {"jsonrpc": "2.0", "id": request_id, "method": "tools/call", "params": {"name": "observe"}}
        process.stdin.write(json.dumps(request).encode() + b"\n")
        await process.stdin.drain()
        line = await process.stdout.readline()
        if not line:
            raise RuntimeError("MCP observer exited before the shared revision")
        reply = json.loads(line)
        seen = reply.get("result", {}).get("structuredContent", {})
        if seen.get("connected"):
            entities = seen["entities"]
            assert not any(item["mine"] for item in entities), "Observer was assigned a controllable entity"
            components = [item["components"] for item in entities]
            frame = next((item["paris.world/1"] for item in components if "paris.world/1" in item), {})
            for item in entities:
                state = item["components"].get("paris.door/1", {})
                if state.get("id") == native["id"] and str(state.get("revision", "0")) == native["revision"]:
                    assert state.get("open", False) == native["open"]
                    assert str(item["entity"]) == native["entity"]
                    assert base64.b64decode(frame["manifestSha256"], validate=True).hex() == native["manifest_sha256"]
                    return state
        await asyncio.sleep(0.1)


@asynccontextmanager
async def observe(binary_dir, gateway, delegation):
    native = await asyncio.create_subprocess_exec(binary_dir / "ville-paris", "--visit-watch", gateway,
                                                  stdout=asyncio.subprocess.PIPE)
    children = [native]
    try:
        agent = await asyncio.create_subprocess_exec(binary_dir / "osage-agent-mcp", "--world", gateway,
                                                     stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE,
                                                     env={**os.environ, "OSAGE_DELEGATION": delegation})
        children.append(agent)
        previous = await asyncio.wait_for(read_native(native.stdout), 30)
        await asyncio.wait_for(match_mcp(agent, previous), 30)

        async def compare(receipt):
            nonlocal previous
            before = receipt["before"]
            assert previous["entity"] == before["entity"]
            assert previous["id"] == before["object"]
            assert previous["revision"] == before["revision"]
            assert previous["manifest_sha256"] == before["manifest"]
            assert previous["open"] == (before["open"] == "true")
            observation = await asyncio.wait_for(read_native(native.stdout, receipt["confirmed"]), 30)
            delegated = await asyncio.wait_for(match_mcp(agent, observation), 30)
            previous = observation
            return {"native": observation, "agent": delegated}

        yield compare
    finally:
        for child in reversed(children):
            if child.returncode is None:
                child.terminate()
            await child.wait()
