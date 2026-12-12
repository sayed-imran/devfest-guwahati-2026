// Starts the real server and checks the behaviour Kubernetes relies on.
// Run:  npm test     (uses Node's built-in test runner, nothing to install)
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { once } = require("node:events");
const net = require("node:net");
const path = require("node:path");

async function freePort() {
  const s = net.createServer().listen(0);
  await once(s, "listening");
  const { port } = s.address();
  await new Promise((done) => s.close(done));
  return port;
}

async function startGame(t, env = {}) {
  const port = await freePort();
  const child = spawn(process.execPath, [path.join(__dirname, "..", "server.js")], {
    env: { PATH: process.env.PATH, PORT: String(port), ...env },
    stdio: ["ignore", "pipe", "inherit"],
  });
  t.after(() => child.kill("SIGKILL"));
  await once(child.stdout, "data");   // first log line = listening
  child.stdout.resume();
  const call = (url, options) => fetch(`http://127.0.0.1:${port}${url}`, options);
  return { child, call, post: (url, options) => call(url, { method: "POST", ...options }) };
}

test("serves the game page", async (t) => {
  const { call } = await startGame(t);
  const res = await call("/");
  assert.equal(res.status, 200);
  assert.match(await res.text(), /<canvas id="game"/);
});

test("shows ConfigMap and Downward API values", async (t) => {
  const { call } = await startGame(t, {
    GAME_TITLE: "Chai Rush", APP_VERSION: "abc1234", POD_NAME: "pod-1", POD_NAMESPACE: "ns-1", POD_IP: "10.0.0.9", NODE_NAME: "node-1",
  });
  const info = await (await call("/api/info")).json();
  assert.equal(info.title, "Chai Rush");
  assert.equal(info.version, "abc1234");
  assert.deepEqual([info.pod, info.namespace, info.podIP, info.node], ["pod-1", "ns-1", "10.0.0.9", "node-1"]);
});

test("liveness fails once the app is sick", async (t) => {
  const { call, post } = await startGame(t);
  assert.equal((await call("/healthz")).status, 200);
  await post("/chaos/sick");
  assert.equal((await call("/healthz")).status, 500);
});

test("readiness waits for the startup delay and can be toggled", async (t) => {
  const slow = await startGame(t, { STARTUP_DELAY_SECONDS: "60" });
  assert.equal((await slow.call("/readyz")).status, 503);

  const { call, post } = await startGame(t);
  assert.equal((await call("/readyz")).status, 200);
  await post("/chaos/unready");
  assert.equal((await call("/readyz")).status, 503);
});

test("leaderboard sorts scores and cleans names", async (t) => {
  const { call, post } = await startGame(t);
  await post("/api/scores", { body: JSON.stringify({ name: "low", score: 5 }) });
  await post("/api/scores", { body: JSON.stringify({ name: "<b>top</b>", score: 50 }) });
  const { scores } = await (await call("/api/scores")).json();
  assert.deepEqual(scores.map((s) => [s.name, s.score]), [["btopb", 50], ["low", 5]]);
});

test("leaderboard reset needs the token from the Secret", async (t) => {
  const { post } = await startGame(t, { RESET_TOKEN: "s3cret" });
  assert.equal((await post("/api/scores/reset")).status, 401);
  assert.equal((await post("/api/scores/reset", { headers: { "X-Reset-Token": "s3cret" } })).status, 200);
});

test("SIGTERM: stops being ready, then exits cleanly", async (t) => {
  const { child, call } = await startGame(t);
  const exited = once(child, "exit");
  child.kill("SIGTERM");
  await new Promise((done) => setTimeout(done, 300));
  assert.equal((await call("/readyz")).status, 503);
  const [code] = await exited;
  assert.equal(code, 0);
});
