# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0

"""Compare the browser's committed door revision with the live native and MCP observations."""
import argparse
import asyncio
import base64
import json
import os
from pathlib import Path

HERE = Path(__file__).resolve().parent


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


async def check(args):
    tools = args.binary_dir.resolve()
    children = []
    async def launch(*command, **kwargs):
        proc = await asyncio.create_subprocess_exec(*command, stdout=asyncio.subprocess.PIPE, **kwargs)
        children.append(proc)
        return proc
    try:
        native = await launch(tools / "ville-paris", "--visit-watch", args.gateway)
        agent = await launch(tools / "osage-agent-mcp", "--world", args.gateway, stdin=asyncio.subprocess.PIPE)
        previous = await asyncio.wait_for(read_native(native.stdout), 30)
        await asyncio.wait_for(match_mcp(agent, previous), 30)
        for transport in ([args.transport] if args.transport else ("websocket", "webtransport")):
            browser = await launch("node", HERE / "visit/route/check-shared-live.mjs",
                                   args.cdp, args.site, args.gateway, transport)
            output, _ = await asyncio.wait_for(browser.communicate(), 180)
            if browser.returncode:
                raise RuntimeError(f"{transport} browser visit failed ({browser.returncode})")
            receipt = json.loads(output)
            assert previous["entity"] == receipt["before"]["entity"]
            assert previous["id"] == receipt["before"]["object"]
            assert previous["revision"] == receipt["before"]["revision"]
            assert previous["manifest_sha256"] == receipt["before"]["manifest"]
            assert previous["open"] == (receipt["before"]["open"] == "true")
            observation = await asyncio.wait_for(read_native(native.stdout, receipt["confirmed"]), 30)
            delegated = await asyncio.wait_for(match_mcp(agent, observation), 30)
            print(json.dumps({"browser": receipt, "native": observation, "agent": delegated}), flush=True)
            previous = observation
    finally:
        for child in reversed(children):
            if child.returncode is None:
                child.terminate()
            await child.wait()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("cdp", "site", "gateway"):
        parser.add_argument(name)
    parser.add_argument("--binary-dir", type=Path, default=Path("target/debug"))
    parser.add_argument("--transport", choices=["websocket", "webtransport"], help="Exercise one browser transport")
    if not all(os.environ.get(key) for key in ("OSAGE_VISIT_CREDENTIAL", "OSAGE_DELEGATION")):
        parser.error("Supply a pilot writer credential and an observer delegation in the environment")
    asyncio.run(check(parser.parse_args()))
