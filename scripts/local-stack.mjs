import { spawn } from "node:child_process";
import http from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const distDir = path.resolve(repoRoot, "../meeting-room-web/dist");
const apiDir = path.resolve(repoRoot, "../meeting-room-api");

const apiPort = Number(process.env.API_PORT ?? 3100);
const webPort = Number(process.env.PORT ?? 8080);

const mimeTypes = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon"
};

function shutdown(code) {
  for (const child of children) {
    try {
      child.kill("SIGTERM");
    } catch {}
  }
  server.close(() => process.exit(code));
  setTimeout(() => process.exit(code), 2000).unref();
}

const api = spawn(process.execPath, ["src/server.js"], {
  cwd: apiDir,
  env: { ...process.env, PORT: String(apiPort) },
  stdio: "inherit"
});

const server = http.createServer(async (request, response) => {
  if (request.url.startsWith("/api/")) {
    const proxyRequest = http.request(
      {
        host: "127.0.0.1",
        port: apiPort,
        path: request.url,
        method: request.method,
        headers: request.headers
      },
      (proxyResponse) => {
        response.writeHead(proxyResponse.statusCode, proxyResponse.headers);
        proxyResponse.pipe(response);
      }
    );
    proxyRequest.on("error", () => {
      response.writeHead(502, { "content-type": "application/json; charset=utf-8" });
      response.end(JSON.stringify({ error: "服务暂时不可用" }));
    });
    request.pipe(proxyRequest);
    return;
  }

  try {
    const url = new URL(request.url, `http://127.0.0.1:${webPort}`);
    const relativePath = url.pathname === "/" ? "index.html" : url.pathname.slice(1);
    const filePath = path.resolve(distDir, relativePath);
    if (!filePath.startsWith(distDir)) {
      throw new Error("path traversal");
    }
    const body = await readFile(filePath);
    response.writeHead(200, {
      "content-type": mimeTypes[path.extname(filePath)] ?? "application/octet-stream"
    });
    response.end(body);
  } catch {
    response.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
    response.end("Not found");
  }
});

const children = [api];
api.on("exit", (code) => {
  console.error(`[local-stack] api process exited with code ${code}`);
  shutdown(1);
});
process.on("SIGINT", () => shutdown(0));
process.on("SIGTERM", () => shutdown(0));

server.listen(webPort, "127.0.0.1", () => {
  console.log(`[local-stack] web http://127.0.0.1:${webPort} -> dist, api http://127.0.0.1:${apiPort}`);
});
