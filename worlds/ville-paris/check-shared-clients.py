# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0

"""Compare the browser's committed door revision with the live native and MCP observations."""
import argparse
import asyncio
import json
import os
from pathlib import Path

from visit_observers import observe

HERE = Path(__file__).resolve().parent


async def check(args):
    async with observe(args.binary_dir.resolve(), args.gateway, os.environ["OSAGE_DELEGATION"]) as compare:
        for transport in ("websocket", "webtransport"):
            browser = await asyncio.create_subprocess_exec("node", HERE / "visit/route/check-shared-live.mjs",
                                                           args.cdp, args.site, args.gateway, transport,
                                                           stdout=asyncio.subprocess.PIPE)
            try:
                output, _ = await asyncio.wait_for(browser.communicate(), 180)
            finally:
                if browser.returncode is None:
                    browser.terminate()
                    await browser.wait()
            if browser.returncode:
                raise RuntimeError(f"{transport} browser visit failed ({browser.returncode})")
            receipt = json.loads(output)
            print(json.dumps({"browser": receipt, **await compare(receipt)}), flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("cdp", "site", "gateway"):
        parser.add_argument(name)
    parser.add_argument("--binary-dir", type=Path, default=Path("target/debug"))
    if not all(os.environ.get(key) for key in ("OSAGE_VISIT_CREDENTIAL", "OSAGE_DELEGATION")):
        parser.error("Supply a pilot writer credential and an observer delegation in the environment")
    asyncio.run(check(parser.parse_args()))
