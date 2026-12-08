// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

// The bench's page. Besides its own code it fetches two things at run time,
// both from this machine and never from a third party: the landmark model,
// an asset of the manifest (`python3 tools/fetch-assets.py`), and the
// WebAssembly of the MediaPipe package. The build passes without the model;
// the page then says how to get it.
import { cpSync, createReadStream, existsSync, statSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { extname, join, normalize, resolve } from "node:path";
import { defineConfig, type Plugin } from "vite";

const here = import.meta.dirname;
const repository = resolve(here, "../..");
const wasm = [resolve(here, "node_modules/@mediapipe/tasks-vision/wasm"), resolve(repository, "node_modules/@mediapipe/tasks-vision/wasm")].find((path) => existsSync(path));

/** Folders of this machine served under a path of the page. */
const folders: Record<string, string | undefined> = {
  "/mediapipe/": wasm,
  "/models/": resolve(repository, "assets/mediapipe"),
};

const types: Record<string, string> = { ".js": "text/javascript", ".wasm": "application/wasm", ".task": "application/octet-stream" };

function serve(request: IncomingMessage, response: ServerResponse, next: () => void): void {
  const path = (request.url ?? "").split("?")[0];
  for (const [prefix, folder] of Object.entries(folders)) {
    if (!path.startsWith(prefix)) continue;
    const file = folder && normalize(join(folder, path.slice(prefix.length)));
    if (!file || !file.startsWith(folder) || !existsSync(file) || !statSync(file).isFile()) {
      // Said plainly: the server would otherwise answer with the page itself.
      response.statusCode = 404;
      response.end("not found");
      return;
    }
    response.setHeader("Content-Type", types[extname(file)] ?? "application/octet-stream");
    response.setHeader("Content-Length", statSync(file).size);
    createReadStream(file).pipe(response);
    return;
  }
  next();
}

function runtimeFiles(): Plugin {
  let out = resolve(here, "dist");
  return {
    name: "osage-gaze-runtime-files",
    configResolved(config) {
      out = resolve(config.root, config.build.outDir);
    },
    configureServer(server) {
      server.middlewares.use(serve);
    },
    closeBundle() {
      for (const [prefix, folder] of Object.entries(folders)) {
        if (folder && existsSync(folder)) cpSync(folder, join(out, prefix), { recursive: true });
      }
    },
  };
}

export default defineConfig({
  base: "./",
  plugins: [runtimeFiles()],
  build: { rollupOptions: { input: { index: resolve(here, "index.html"), view: resolve(here, "view.html") } } },
});
