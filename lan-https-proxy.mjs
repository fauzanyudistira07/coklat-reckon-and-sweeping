import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import path from "node:path";

const ROOT = path.dirname(new URL(import.meta.url).pathname);
const HTTPS_PORT = Number(process.env.SOLU_HTTPS_PORT || 3443);
const HTTP_PORT = Number(process.env.SOLU_HTTP_PORT || 3080);
const FRONTEND_PORT = Number(process.env.SOLU_FRONTEND_PORT || 3010);
const BACKEND_PORT = Number(process.env.SOLU_BACKEND_PORT || 8010);

const options = {
  key: fs.readFileSync(path.join(ROOT, ".certs/lan-key.pem")),
  cert: fs.readFileSync(path.join(ROOT, ".certs/lan-cert.pem")),
};

function targetPortFor(urlPath = "/") {
  if (urlPath.startsWith("/api/") || urlPath.startsWith("/ws/")) {
    return BACKEND_PORT;
  }
  return FRONTEND_PORT;
}

function handleHttp(req, res, proto) {
  const targetPort = targetPortFor(req.url || "/");
  const headers = {
    ...req.headers,
    host: `127.0.0.1:${targetPort}`,
    "x-forwarded-proto": proto,
    "x-forwarded-host": req.headers.host || "",
  };

  const proxyReq = http.request(
    {
      hostname: "127.0.0.1",
      port: targetPort,
      path: req.url || "/",
      method: req.method,
      headers,
    },
    (proxyRes) => {
      res.writeHead(proxyRes.statusCode || 502, proxyRes.headers);
      proxyRes.pipe(res, { end: true });
    }
  );

  proxyReq.on("error", (err) => {
    if (!res.headersSent) {
      res.writeHead(502, { "Content-Type": "text/plain" });
    }
    res.end(`Upstream proxy error: ${err.message}`);
  });

  req.pipe(proxyReq, { end: true });
}

function handleUpgrade(req, socket, head) {
  const targetPort = targetPortFor(req.url || "/");
  const upstream = net.connect(targetPort, "127.0.0.1", () => {
    const rawHeaders = Object.entries(req.headers)
      .map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(", ") : v}`)
      .join("\r\n");
    upstream.write(
      `${req.method} ${req.url} HTTP/${req.httpVersion}\r\n${rawHeaders}\r\n\r\n`
    );
    if (head && head.length > 0) upstream.write(head);
    upstream.pipe(socket);
    socket.pipe(upstream);
  });

  upstream.on("error", () => socket.destroy());
  socket.on("error", () => upstream.destroy());
}

const httpsServer = https.createServer(options, (req, res) => handleHttp(req, res, "https"));
httpsServer.on("upgrade", handleUpgrade);
httpsServer.listen(HTTPS_PORT, "0.0.0.0", () => {
  console.log(`SOLU LAN HTTPS Proxy listening on https://0.0.0.0:${HTTPS_PORT} -> frontend:${FRONTEND_PORT}, backend:${BACKEND_PORT}`);
});

const httpServer = http.createServer((req, res) => handleHttp(req, res, req.headers["x-forwarded-proto"] || "http"));
httpServer.on("upgrade", handleUpgrade);
httpServer.listen(HTTP_PORT, "127.0.0.1", () => {
  console.log(`SOLU Tunnel HTTP Proxy listening on http://127.0.0.1:${HTTP_PORT} -> frontend:${FRONTEND_PORT}, backend:${BACKEND_PORT}`);
});
