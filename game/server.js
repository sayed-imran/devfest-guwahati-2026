// Chai Catch - the app students containerize and run on Kubernetes.
// Zero dependencies on purpose: the Dockerfile stays tiny and the lesson stays
// about containers and Kubernetes, not npm.
//
// Every Kubernetes feature in the workshop has a hook here:
//   /healthz            liveness probe   (POST /chaos/sick makes it fail -> restart)
//   /readyz             readiness probe  (STARTUP_DELAY_SECONDS, POST /chaos/unready)
//   GAME_TITLE, THEME_COLOR, DIFFICULTY, WELCOME_MESSAGE   from a ConfigMap
//   RESET_TOKEN         from a Secret (needed to clear the leaderboard)
//   APP_VERSION + pod name, namespace, node and IP (Downward API) shown under the
//                       game -> watch rolling updates happen
//   SIGTERM handling    graceful shutdown during rollouts
//   In-memory leaderboard: delete the pod and it's gone. Ask the room why!

const http = require("http");
const fs = require("fs");
const os = require("os");
const path = require("path");

const env = (k, d) => (process.env[k] && process.env[k].trim()) || d;
const PORT = Number(env("PORT", "8080"));
const config = {
  title: env("GAME_TITLE", "Chai Catch"),
  themeColor: env("THEME_COLOR", "#34A853"),
  difficulty: env("DIFFICULTY", "normal"),           // easy | normal | hard
  welcome: env("WELCOME_MESSAGE", "Catch the tea leaves, dodge the bugs!"),
  version: env("APP_VERSION", "v1"),
  pod: env("POD_NAME", os.hostname()),
  node: env("NODE_NAME", "unknown"),
  namespace: env("POD_NAMESPACE", "unknown"),
  podIP: env("POD_IP", "unknown"),
};
const RESET_TOKEN = env("RESET_TOKEN", "");
const STARTUP_DELAY = Number(env("STARTUP_DELAY_SECONDS", "0"));

const startedAt = Date.now();
let healthy = true;       // flipped by /chaos/sick
let forcedUnready = false; // flipped by /chaos/unready
let draining = false;     // set on SIGTERM
const scores = [];        // [{name, score, at}]

const isReady = () =>
  !draining && !forcedUnready && Date.now() - startedAt >= STARTUP_DELAY * 1000;

const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".ico": "image/x-icon" };
const PUBLIC = path.join(__dirname, "public");

function send(res, status, body, headers = {}) {
  const isObj = typeof body === "object";
  res.writeHead(status, { "Content-Type": isObj ? "application/json" : "text/plain", ...headers });
  res.end(isObj ? JSON.stringify(body) : String(body));
}

function readBody(req) {
  return new Promise((resolve) => {
    let data = "";
    req.on("data", (c) => { data += c; if (data.length > 4096) req.destroy(); });
    req.on("end", () => { try { resolve(JSON.parse(data || "{}")); } catch { resolve({}); } });
  });
}

function serveStatic(req, res) {
  const urlPath = decodeURIComponent(new URL(req.url, "http://x").pathname);
  const file = path.normalize(path.join(PUBLIC, urlPath === "/" ? "index.html" : urlPath));
  if (!file.startsWith(PUBLIC)) return send(res, 403, "forbidden");
  fs.readFile(file, (err, buf) => {
    if (err) return send(res, 404, "not found");
    res.writeHead(200, { "Content-Type": MIME[path.extname(file)] || "application/octet-stream", "Cache-Control": "no-cache" });
    res.end(buf);
  });
}

const server = http.createServer(async (req, res) => {
  const { pathname } = new URL(req.url, "http://x");
  const started = Date.now();
  res.on("finish", () => {
    if (!pathname.startsWith("/healthz") && !pathname.startsWith("/readyz"))
      console.log(JSON.stringify({ msg: "request", method: req.method, path: pathname, status: res.statusCode, ms: Date.now() - started, pod: config.pod }));
  });

  // --- probes -----------------------------------------------------------
  if (pathname === "/healthz") return healthy ? send(res, 200, "ok") : send(res, 500, "sick");
  if (pathname === "/readyz") return isReady() ? send(res, 200, "ready") : send(res, 503, "not ready");

  // --- game API -----------------------------------------------------------
  if (pathname === "/api/info") return send(res, 200, { ...config, uptimeSeconds: Math.round((Date.now() - startedAt) / 1000) });

  if (pathname === "/api/scores" && req.method === "GET") return send(res, 200, { pod: config.pod, scores: scores.slice(0, 10) });

  if (pathname === "/api/scores" && req.method === "POST") {
    const { name, score } = await readBody(req);
    const clean = String(name || "anon").replace(/[^\p{L}\p{N} _.-]/gu, "").slice(0, 16) || "anon";
    const n = Math.max(0, Math.min(100000, Math.floor(Number(score) || 0)));
    scores.push({ name: clean, score: n, at: new Date().toISOString() });
    scores.sort((a, b) => b.score - a.score);
    scores.length = Math.min(scores.length, 50);
    return send(res, 201, { pod: config.pod, rank: scores.findIndex((s) => s.score === n && s.name === clean) + 1 });
  }

  if (pathname === "/api/scores/reset" && req.method === "POST") {
    if (!RESET_TOKEN) return send(res, 501, { error: "RESET_TOKEN not configured. Mount it from a Secret!" });
    if (req.headers["x-reset-token"] !== RESET_TOKEN) return send(res, 401, { error: "wrong token" });
    scores.length = 0;
    return send(res, 200, { ok: true, pod: config.pod });
  }

  // --- chaos switches, to watch Kubernetes react ----------------------------
  if (pathname === "/chaos/sick" && req.method === "POST") {
    healthy = false;
    console.log(JSON.stringify({ msg: "liveness will now fail", pod: config.pod }));
    return send(res, 200, { pod: config.pod, healthy });
  }
  if (pathname === "/chaos/unready" && req.method === "POST") {
    forcedUnready = !forcedUnready;
    return send(res, 200, { pod: config.pod, ready: isReady() });
  }

  if (req.method === "GET") return serveStatic(req, res);
  send(res, 405, "method not allowed");
});

server.listen(PORT, () => {
  console.log(JSON.stringify({ msg: "Chai Catch is brewing", port: PORT, ...config, startupDelay: STARTUP_DELAY }));
});

// Graceful shutdown: stop taking new traffic, finish what's in flight, exit.
function shutdown(signal) {
  if (draining) return;
  draining = true;
  console.log(JSON.stringify({ msg: "shutting down", signal, pod: config.pod }));
  setTimeout(() => server.close(() => process.exit(0)), 3000);
  setTimeout(() => process.exit(0), 10000).unref();
}
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
