#!/usr/bin/env node
/**
 * Lightweight zero-dependency static server for local WF2027 Dashboard preview.
 * Serves web/ at http://localhost:8080/ and data/ at http://localhost:8080/data/
 * (also supports http://localhost:8080/web/ for convenience).
 */

import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");
const WEB_DIR = path.join(REPO_ROOT, "web");
const DATA_DIR = path.join(REPO_ROOT, "data");
const PORT = Number(process.env.PORT) || 8080;

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".ico": "image/x-icon",
};

function resolveFilePath(rawUrl) {
  const urlPath = decodeURIComponent((rawUrl || "/").split("?")[0]);
  const safePath = path.posix.normalize(urlPath);

  if (safePath === "/" || safePath === "/web" || safePath === "/web/") {
    return path.join(WEB_DIR, "index.html");
  }
  if (safePath.startsWith("/data/")) {
    const rel = safePath.slice("/data/".length);
    const full = path.resolve(DATA_DIR, rel);
    return full.startsWith(DATA_DIR) ? full : null;
  }
  if (safePath.startsWith("/web/")) {
    const rel = safePath.slice("/web/".length);
    const full = path.resolve(WEB_DIR, rel);
    return full.startsWith(WEB_DIR) ? full : null;
  }
  const full = path.resolve(WEB_DIR, safePath.replace(/^\/+/, ""));
  return full.startsWith(WEB_DIR) ? full : null;
}

const server = http.createServer((req, res) => {
  const filePath = resolveFilePath(req.url);
  if (!filePath || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("404 Not Found");
    return;
  }

  const ext = path.extname(filePath).toLowerCase();
  res.writeHead(200, {
    "Content-Type": MIME_TYPES[ext] || "application/octet-stream",
    "Cache-Control": "no-store",
  });
  fs.createReadStream(filePath).pipe(res);
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`WF2027 Mission Control Dashboard running at http://localhost:${PORT}/`);
});
