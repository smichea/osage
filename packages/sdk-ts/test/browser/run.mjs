// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

// Driven by osage-server's ignored browser_controls_during_a_slow_draw test.
// Serve only the built SDK, its protobuf runtime and these test modules on loopback.
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { browserSample } from "../../bench/browser-memory.mjs";

const [url, mode, tier] = process.argv.slice(2);
const roots = {
  sdk: new URL("../../dist/", import.meta.url),
  proto: new URL(".", import.meta.resolve("@bufbuild/protobuf")),
};
const imports = { "@osage/sdk": "/sdk/index.js" };
for (const suffix of ["", "/codegenv2", "/wkt"]) {
  const name = "@bufbuild/protobuf" + suffix;
  imports[name] = import.meta.resolve(name).replace(roots.proto.href, "/proto/");
}

const page = `<!doctype html><meta charset="utf-8"><canvas width="640" height="360"></canvas>
<button disabled></button><script type="importmap">${JSON.stringify({ imports })}</script>
<script type="module">
const report = data => fetch("/result", {method:"POST", body:JSON.stringify(data)});
const fail = error => report({error:String(error?.stack ?? error)});
addEventListener("error", event => fail(event.error ?? event.message));
addEventListener("unhandledrejection", event => fail(event.reason));
import("/client.mjs").then(({run}) => run()).then(report, fail);
</script>`;

export async function launch(worker, assets = new Map(), { webgl = false, inspect = false } = {}) {
  if (!inspect && !/^ws:\/\/127\.0\.0\.1:\d+$/.test(url)) throw new Error("expected a local gateway");
  const result = Promise.withResolvers();
  const server = createServer(async (req, res) => {
    const path = req.url.split("?")[0];
    const host = "127.0.0.1:" + server.address().port;
    if (req.headers.host !== host) return res.writeHead(403).end();
    if (path === "/result" && req.method === "POST" && req.headers.origin === "http://" + host) {
      let json = "";
      for await (const chunk of req) {
        json += chunk;
        if (json.length > (inspect ? 4 * 1024 * 1024 : 4096)) return res.writeHead(413).end();
      }
      res.writeHead(204).end();
      result.resolve(json);
      return;
    }
    if (path === "/") return res.writeHead(200, { "Content-Type": "text/html" }).end(page);
    const extra = assets.get(path);
    if (extra) return res.writeHead(200, { "Content-Type": extra.type }).end(extra.body);
    const match = /^\/(sdk|proto)\/((?:[\w-]+\/)*[\w.-]+\.js)$/.exec(path);
    const file = match ? new URL(match[2], roots[match[1]])
      : ["/client.mjs", "/draw.mjs"].includes(path) ? new URL(path.slice(1), import.meta.url) : null;
    try {
      if (file) {
        const body = await readFile(file);
        return res.writeHead(200, { "Content-Type": "text/javascript" }).end(body);
      }
    } catch (error) {
      result.reject(error);
    }
    res.writeHead(404).end();
  });

  const profile = await mkdtemp(join(tmpdir(), "osage-browser-"));
  let browser, timer, exited;
  const samples = [], timers = [];
  try {
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const path = "http://127.0.0.1:" + server.address().port + "/?" + new URLSearchParams({ url, mode, tier, worker: worker ?? "" });
    browser = spawn("chromium", [
      "--headless", "--ozone-platform=headless", "--disable-background-networking",
      ...(webgl ? ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] : ["--disable-gpu"]),
      "--no-first-run", "--no-default-browser-check", "--disable-extensions", "--disable-sync",
      "--disable-component-update", "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1",
      "--user-data-dir=" + profile, path,
    ], { stdio: ["ignore", "ignore", "pipe"] });
    if (!inspect && process.env.OSAGE_BROWSER_MEMORY === "1") {
      const epoch = performance.now();
      for (const seconds of [4, 6, 8, 12, 16]) {
        timers.push(setTimeout(async () => {
          try {
            const s = await browserSample(browser.pid, epoch);
            samples.push({ atMs: Math.round(s.at), costMs: Math.round(s.cost), pssKiB: s.pss, processes: s.processes.length });
          } catch (error) {
            result.reject(error);
          }
        }, seconds * 1000));
      }
    }
    let diagnostics = "";
    browser.stderr.on("data", (chunk) => { diagnostics = (diagnostics + chunk).slice(-800); });
    exited = once(browser, "exit");
    exited.then(() => result.reject(new Error("Chromium exited " + diagnostics)), result.reject);
    timer = setTimeout(() => result.reject(new Error("browser timeout " + diagnostics)), inspect ? 90_000 : webgl ? 45_000 : 30_000);
    const data = JSON.parse(await result.promise);
    if (data.error) throw new Error(data.error);
    if (inspect) return data;
    const exercised = worker
      ? data.stalls === 0 && data.peak <= 2 && (webgl ? data.renderMs : data.poseMs)?.every(Number.isFinite) && data.actors === 512
      : data.stalls === 1 && Number.isFinite(data.recovered) &&
        (mode !== "latest" || (data.peak === 2 && data.replaced)) && (mode !== "fifo" || data.peak > 2);
    if (!data.terminal || !data.confirmed || !data.frames || !exercised) {
      throw new Error("missing browser evidence " + JSON.stringify(data));
    }
    if (samples.length !== timers.length) throw new Error("incomplete browser memory samples");
    if (samples.length) data.memory = samples;
    console.log(JSON.stringify(data));
  } finally {
    clearTimeout(timer);
    for (const id of timers) clearTimeout(id);
    server.close();
    if (browser?.pid) {
      browser.kill();
      await exited;
    }
    await rm(profile, { recursive: true, force: true, maxRetries: 4 });
  }
}

if (import.meta.main) await launch();
