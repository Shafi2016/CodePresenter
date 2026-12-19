import "dotenv/config";
// Run after npm run build. This test uses only local services.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "playwright";
import WebSocket from "ws";

const port = process.env.SMOKE_PORT || "18971";
const base = "http://127.0.0.1:" + port;
const server = spawn(process.execPath, ["--input-type=module", "-e",
  "process.on('disconnect', () => process.exit()); await import('./dist/index.js');", "dist/index.js"
], {
  windowsHide: true,
  stdio: ["ignore", "inherit", "inherit", "ipc"],
  env: { ...process.env, PORT: port, JUPYTER_PORT: String(Number(port) + 1), OPENAI_API_KEY: "" },
});
let browser, ws;
try {
  for (let i = 0; i < 80; i++) {
    if (server.exitCode !== null) throw new Error("Server failed to start");
    if (await fetch(base + "/api/health").then(r => r.ok).catch(() => false)) break;
    await delay(200);
  }
  assert.equal((await fetch(base + "/api/health")).status, 200);
  assert.equal((await fetch(base + "/api/health", { headers: { Origin: "https://example.org" } })).status, 403);
  const notebook = await readFile("examples/first-lesson.ipynb");
  const form = new FormData();
  form.set("notebook", new Blob([notebook]), "first-lesson.ipynb");
  const upload = await fetch(base + "/api/notebooks/upload", { method: "POST", body: form });
  assert.ok(upload.ok, "Notebook upload failed");
  const lesson = await upload.json();
  assert.equal(lesson.cells.length, 3);
  console.log("Notebook imported");

  const iris = await readFile("examples/iris.py", "utf8");
  ws = new WebSocket(base.replace("http:", "ws:") + "/ws", { origin: base });
  const result = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Python execution timed out")), 55000);
    timer.unref();
    ws.on("error", reject);
    ws.on("message", raw => {
      const message = JSON.parse(raw.toString());
      if (message.type === "connection_ack") ws.send(JSON.stringify({ type: "start_kernel" }));
      if (message.type === "kernel_started") ws.send(JSON.stringify({
        type: "execute_request",
        content: { cellId: "count", code: lesson.cells[1].content + "\n" + iris },
      }));
      if (message.type === "error") reject(new Error(message.content.error));
      if (message.type === "execute_result") {
        clearTimeout(timer);
        resolve(message.content);
      }
    });
  });
  assert.equal(result.status, "ok", JSON.stringify(result.outputs));
  const stdout = result.outputs.filter(o => o.name === "stdout").flatMap(o => o.text).join("\n");
  assert.match(stdout, /^15\s+Iris test accuracy: \d+\.\d%/);
  console.log(stdout);
  ws.close();

  browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL || undefined });
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.goto(base + "/code/notebook/" + lesson.id);
  await page.getByText("How many handshakes?", { exact: true }).first().waitFor({ timeout: 15000 });
  const text = await page.locator("body").innerText();
  console.log("Lesson visible in the browser");
  assert.deepEqual(errors, []);
  assert.match(text, /handshakes/i);
  await browser.close();

  const render = await fetch(base + "/api/video/render", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ cells: [lesson.cells[1]], voice: "none", videoSpeed: 90 }),
  });
  assert.ok(render.ok);
  const { statusUrl } = await render.json();
  let job;
  for (let i = 0; i < 120; i++) {
    await delay(1000);
    job = await (await fetch(base + statusUrl)).json();
    if (job.status === "complete" || job.error) break;
  }
  assert.equal(job.status, "complete", job.error || job.message);
  const video = Buffer.from(await (await fetch(base + job.downloadUrl)).arrayBuffer());
  assert.equal(video.toString("ascii", 4, 8), "ftyp");
  console.log("MP4 ready", video.length, "bytes");
} finally {
  ws?.close();
  await browser?.close();
  if (server.connected) {
    const stopped = once(server, "exit");
    server.disconnect();
    await stopped;
  }
}
