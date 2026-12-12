// Chai Catch: catch falling tea leaves in your basket in an Assam tea garden.
(() => {
  const canvas = document.getElementById("game");
  const ctx = canvas.getContext("2d");
  const W = canvas.width, H = canvas.height;
  const $ = (id) => document.getElementById(id);

  // ---- config from the server (ConfigMap-driven) ----
  const DIFF = { easy: 0.75, normal: 1, hard: 1.35 };
  let speedMul = 1;
  let theme = "#34A853";
  fetch("/api/info").then((r) => r.json()).then((c) => {
    $("title").textContent = c.title; document.title = c.title;
    $("welcome").textContent = c.welcome;
    showWhere(c);
    $("m-ver").textContent = c.version; $("m-diff").textContent = c.difficulty;
    if (/^#[0-9a-f]{3,8}$/i.test(c.themeColor)) { theme = c.themeColor; document.documentElement.style.setProperty("--theme", theme); }
    speedMul = DIFF[c.difficulty] || 1;
  }).catch(() => {});

  // ---- "Where am I running?" card (Downward API values from the Deployment) ----
  function showWhere(c) {
    const inCluster = c.namespace !== "unknown";
    $("where-title").textContent = inCluster ? "Running on Kubernetes" : "Running outside Kubernetes";
    const show = (id, v) => { $(id).textContent = v && v !== "unknown" ? v : "–"; };
    show("m-ns", c.namespace); show("m-pod", c.pod); show("m-ip", c.podIP); show("m-node", c.node);
    const bootedAt = Date.now() - c.uptimeSeconds * 1000;
    const tick = () => {
      const s = Math.floor((Date.now() - bootedAt) / 1000), h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60;
      $("m-up").textContent = (h ? `${h}h ` : "") + (h || m ? `${m}m ` : "") + `${s % 60}s`;
    };
    tick(); setInterval(tick, 1000);
  }

  // ---- state ----
  const basket = { x: W / 2, y: H - 70, w: 86, h: 40, vx: 0 };
  let items = [], particles = [], score = 0, lives = 3, level = 1;
  let running = false, last = 0, spawnTimer = 0, shake = 0, targetX = null;
  const keys = new Set();

  // ---- input ----
  addEventListener("keydown", (e) => {
    if (["ArrowLeft", "ArrowRight", "a", "d", "A", "D"].includes(e.key)) { keys.add(e.key.toLowerCase()); e.preventDefault(); }
    if ((e.key === " " || e.key === "Enter") && !running && !$("start").hidden) start();
  });
  addEventListener("keyup", (e) => keys.delete(e.key.toLowerCase()));
  const toCanvasX = (clientX) => { const r = canvas.getBoundingClientRect(); return ((clientX - r.left) / r.width) * W; };
  canvas.addEventListener("pointerdown", (e) => { targetX = toCanvasX(e.clientX); canvas.setPointerCapture(e.pointerId); });
  canvas.addEventListener("pointermove", (e) => { if (e.buttons || e.pointerType === "mouse") targetX = toCanvasX(e.clientX); });
  canvas.addEventListener("pointerup", () => { if (!matchMedia("(pointer: fine)").matches) targetX = null; });

  // ---- spawning ----
  function spawn() {
    const r = Math.random();
    let kind = "leaf";
    if (r < 0.05) kind = "cup";
    else if (r < 0.13) kind = "gold";
    else if (r < 0.13 + Math.min(0.12 + level * 0.03, 0.38)) kind = "bug";
    const base = (110 + level * 18) * speedMul;
    items.push({
      kind, x: 30 + Math.random() * (W - 60), y: -30,
      vy: base * (0.8 + Math.random() * 0.5), sway: Math.random() * Math.PI * 2,
      rot: Math.random() * Math.PI, vr: (Math.random() - 0.5) * 3,
    });
  }

  function burst(x, y, color, n = 10) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, s = 60 + Math.random() * 140;
      particles.push({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s - 60, life: 0.6, color });
    }
  }

  // ---- update ----
  function update(dt) {
    const accel = 2600, maxV = 520;
    const dir = (keys.has("arrowright") || keys.has("d") ? 1 : 0) - (keys.has("arrowleft") || keys.has("a") ? 1 : 0);
    if (dir) { basket.vx += dir * accel * dt; targetX = null; }
    else if (targetX !== null) basket.vx = (targetX - basket.x) * 12;
    else basket.vx *= Math.pow(0.0005, dt);
    basket.vx = Math.max(-maxV * 1.6, Math.min(maxV * 1.6, basket.vx));
    basket.x = Math.max(basket.w / 2, Math.min(W - basket.w / 2, basket.x + basket.vx * dt));

    spawnTimer -= dt;
    if (spawnTimer <= 0) { spawn(); spawnTimer = Math.max(0.28, 0.9 - level * 0.06) / speedMul; }

    for (const it of items) {
      it.y += it.vy * dt; it.sway += dt * 2.2; it.rot += it.vr * dt;
      it.x += Math.sin(it.sway) * 30 * dt;
      const inX = Math.abs(it.x - basket.x) < basket.w / 2 + 6;
      const inY = it.y > basket.y - 18 && it.y < basket.y + 12;
      if (inX && inY && !it.done) {
        it.done = true;
        if (it.kind === "leaf") { score += 1; burst(it.x, it.y, "#2E7D32", 8); }
        if (it.kind === "gold") { score += 5; burst(it.x, it.y, "#F9AB00", 16); }
        if (it.kind === "cup") { lives = Math.min(5, lives + 1); burst(it.x, it.y, "#8D6E63", 12); }
        if (it.kind === "bug") { lives -= 1; shake = 0.35; burst(it.x, it.y, "#B3122B", 14); }
        level = 1 + Math.floor(score / 15);
      }
    }
    items = items.filter((it) => !it.done && it.y < H + 40);
    for (const p of particles) { p.x += p.vx * dt; p.y += p.vy * dt; p.vy += 400 * dt; p.life -= dt; }
    particles = particles.filter((p) => p.life > 0);
    shake = Math.max(0, shake - dt);
    if (lives <= 0) gameOver();
  }

  // ---- drawing ----
  function drawBackground(t) {
    const sky = ctx.createLinearGradient(0, 0, 0, H);
    sky.addColorStop(0, "#FFF4D6"); sky.addColorStop(0.55, "#E3F2E1"); sky.addColorStop(1, "#C8E6C9");
    ctx.fillStyle = sky; ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = "#FBBC04"; ctx.beginPath(); ctx.arc(W - 80, 90, 34, 0, Math.PI * 2); ctx.fill();
    // distant hills
    ctx.fillStyle = "#A5D6A7";
    ctx.beginPath(); ctx.moveTo(0, H - 190);
    for (let x = 0; x <= W; x += 20) ctx.lineTo(x, H - 190 - Math.sin(x / 70 + 1) * 26);
    ctx.lineTo(W, H); ctx.lineTo(0, H); ctx.fill();
    // tea garden with rows
    ctx.fillStyle = "#66BB6A";
    ctx.beginPath(); ctx.moveTo(0, H - 120);
    for (let x = 0; x <= W; x += 20) ctx.lineTo(x, H - 120 - Math.sin(x / 90) * 18);
    ctx.lineTo(W, H); ctx.lineTo(0, H); ctx.fill();
    ctx.strokeStyle = "rgba(27,94,32,.35)"; ctx.lineWidth = 4; ctx.lineCap = "round";
    for (let row = 0; row < 4; row++) {
      ctx.beginPath();
      for (let x = 0; x <= W; x += 16) {
        const y = H - 100 + row * 24 - Math.sin(x / 90 + row * 0.4) * 14;
        x === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
      }
      ctx.stroke();
    }
    // a gentle Brahmaputra shimmer at the very bottom
    ctx.fillStyle = "#4285F4"; ctx.fillRect(0, H - 14, W, 14);
    ctx.strokeStyle = "rgba(255,255,255,.6)"; ctx.lineWidth = 2;
    for (let i = 0; i < 6; i++) {
      const x = ((i * 97 + t * 0.03) % (W + 40)) - 20;
      ctx.beginPath(); ctx.moveTo(x, H - 7); ctx.quadraticCurveTo(x + 8, H - 11, x + 16, H - 7); ctx.stroke();
    }
  }

  function drawLeaf(it, gold) {
    ctx.save(); ctx.translate(it.x, it.y); ctx.rotate(it.rot);
    ctx.fillStyle = gold ? "#F9AB00" : "#2E7D32";
    if (gold) { ctx.shadowColor = "#FFD54F"; ctx.shadowBlur = 16; }
    ctx.beginPath(); ctx.moveTo(0, -16);
    ctx.quadraticCurveTo(13, -4, 0, 16); ctx.quadraticCurveTo(-13, -4, 0, -16); ctx.fill();
    ctx.shadowBlur = 0;
    ctx.strokeStyle = gold ? "#FFF3C4" : "#A5D6A7"; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(0, -12); ctx.lineTo(0, 14); ctx.stroke();
    ctx.restore();
  }

  function drawBug(it) {
    ctx.save(); ctx.translate(it.x, it.y); ctx.rotate(Math.sin(it.sway) * 0.3);
    ctx.strokeStyle = "#3E2723"; ctx.lineWidth = 2;
    for (const s of [-1, 1]) for (const k of [-6, 0, 6]) { ctx.beginPath(); ctx.moveTo(0, k); ctx.lineTo(s * 15, k + 4); ctx.stroke(); }
    ctx.fillStyle = "#B3122B"; ctx.beginPath(); ctx.ellipse(0, 2, 11, 13, 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = "#3E2723"; ctx.beginPath(); ctx.arc(0, -11, 6, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = "#3E2723"; ctx.beginPath(); ctx.moveTo(0, -10); ctx.lineTo(0, 14); ctx.stroke();
    ctx.fillStyle = "#1C1B1A"; for (const [x, y] of [[-5, 0], [5, 4], [-4, 8]]) { ctx.beginPath(); ctx.arc(x, y, 2, 0, Math.PI * 2); ctx.fill(); }
    ctx.restore();
  }

  function drawCup(it) {
    ctx.save(); ctx.translate(it.x, it.y);
    ctx.fillStyle = "#fff"; ctx.strokeStyle = "#8D6E63"; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.moveTo(-12, -8); ctx.lineTo(12, -8); ctx.lineTo(9, 12); ctx.lineTo(-9, 12); ctx.closePath(); ctx.fill(); ctx.stroke();
    ctx.beginPath(); ctx.arc(14, 1, 5, -Math.PI / 2, Math.PI / 2); ctx.stroke();
    ctx.fillStyle = "#A1663A"; ctx.fillRect(-10, -6, 20, 5);
    ctx.strokeStyle = "rgba(120,100,90,.6)"; ctx.lineWidth = 2;
    for (const x of [-4, 4]) { ctx.beginPath(); ctx.moveTo(x, -12); ctx.quadraticCurveTo(x + 4, -17, x, -22); ctx.stroke(); }
    ctx.restore();
  }

  function drawBasket() {
    const { x, y, w, h } = basket;
    ctx.save(); ctx.translate(x, y);
    ctx.fillStyle = "#A1887F";
    ctx.beginPath(); ctx.moveTo(-w / 2, -h / 2); ctx.lineTo(w / 2, -h / 2); ctx.lineTo(w / 2 - 12, h / 2); ctx.lineTo(-w / 2 + 12, h / 2); ctx.closePath(); ctx.fill();
    ctx.strokeStyle = "#6D4C41"; ctx.lineWidth = 2;
    for (let i = -h / 2 + 8; i < h / 2; i += 8) { ctx.beginPath(); ctx.moveTo(-w / 2 + 4, i); ctx.lineTo(w / 2 - 4, i); ctx.stroke(); }
    for (let i = -w / 2 + 12; i < w / 2; i += 12) { ctx.beginPath(); ctx.moveTo(i, -h / 2); ctx.lineTo(i * 0.8, h / 2); ctx.stroke(); }
    // gamosa-red rim
    ctx.fillStyle = "#B3122B"; ctx.fillRect(-w / 2 - 3, -h / 2 - 5, w + 6, 7);
    ctx.fillStyle = "#fff"; for (let i = -w / 2 + 6; i < w / 2; i += 14) ctx.fillRect(i, -h / 2 - 3, 4, 3);
    ctx.restore();
  }

  function drawHud() {
    ctx.fillStyle = "rgba(255,255,255,.85)";
    ctx.beginPath(); ctx.roundRect(10, 10, 130, 40, 12); ctx.fill();
    ctx.beginPath(); ctx.roundRect(W - 150, 10, 140, 40, 12); ctx.fill();
    ctx.fillStyle = "#1C1B1A"; ctx.font = "700 22px system-ui, sans-serif"; ctx.textBaseline = "middle";
    ctx.fillText(`🍃 ${score}`, 22, 31);
    ctx.textAlign = "right"; ctx.fillText("❤️".repeat(Math.max(0, lives)) || "-", W - 20, 31); ctx.textAlign = "left";
    ctx.font = "600 13px system-ui, sans-serif"; ctx.fillStyle = theme;
    ctx.fillText(`Level ${level}`, 14, 64);
  }

  function draw(t) {
    ctx.save();
    if (shake > 0) ctx.translate((Math.random() - 0.5) * 10 * shake, (Math.random() - 0.5) * 10 * shake);
    drawBackground(t);
    for (const it of items) {
      if (it.kind === "leaf") drawLeaf(it, false);
      else if (it.kind === "gold") drawLeaf(it, true);
      else if (it.kind === "bug") drawBug(it);
      else drawCup(it);
    }
    drawBasket();
    for (const p of particles) { ctx.globalAlpha = Math.max(0, p.life / 0.6); ctx.fillStyle = p.color; ctx.fillRect(p.x - 2, p.y - 2, 4, 4); }
    ctx.globalAlpha = 1;
    ctx.restore();
    drawHud();
  }

  function loop(t) {
    const dt = Math.min(0.05, (t - last) / 1000 || 0); last = t;
    if (running) update(dt);
    draw(t);
    requestAnimationFrame(loop);
  }

  // ---- game flow ----
  function start() {
    items = []; particles = []; score = 0; lives = 3; level = 1; spawnTimer = 0.5;
    basket.x = W / 2; basket.vx = 0;
    $("start").hidden = true; $("over").hidden = true; running = true;
  }

  function gameOver() {
    running = false;
    $("final").textContent = score;
    $("over").hidden = false;
    $("save").hidden = score === 0;
    const saved = localStorage.getItem("chai-name"); if (saved) $("name").value = saved;
    loadBoard();
  }

  async function loadBoard() {
    try {
      const r = await fetch("/api/scores"); const d = await r.json();
      const ol = $("board"); ol.innerHTML = "";
      d.scores.forEach((s) => { const li = document.createElement("li"); li.textContent = s.name; const b = document.createElement("b"); b.textContent = s.score; li.appendChild(b); ol.appendChild(li); });
      $("board-pod").textContent = `Leaderboard kept in memory by pod ${d.pod}`;
    } catch { $("board-pod").textContent = "Leaderboard unavailable"; }
  }

  $("save").addEventListener("submit", async (e) => {
    e.preventDefault();
    const name = $("name").value.trim(); if (!name) return;
    localStorage.setItem("chai-name", name);
    await fetch("/api/scores", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name, score }) }).catch(() => {});
    $("save").hidden = true; loadBoard();
  });
  $("play").addEventListener("click", start);
  $("again").addEventListener("click", start);

  requestAnimationFrame(loop);
})();
