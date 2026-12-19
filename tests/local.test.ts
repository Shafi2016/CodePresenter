import { test } from "node:test";
import assert from "node:assert/strict";
import type { IncomingMessage, Server } from "node:http";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { localRequest } from "../server/local-only";
import { NotebookStore } from "../server/storage";

test("only local same-origin requests can use the Python server", () => {
  const server = { address: () => ({ port: 8080 }) } as Server;
  const check = (headers: object, remoteAddress = "127.0.0.1") => localRequest({
    headers: { host: "127.0.0.1:8080", ...headers },
    socket: { remoteAddress },
  } as IncomingMessage, server);
  assert.ok(check({}));
  assert.ok(check({ origin: "http://127.0.0.1:8080" }));
  assert.ok(check({ host: "localhost:8080", origin: "http://localhost:8080" }));
  assert.equal(check({ host: "example.org:8080" }), false);
  assert.equal(check({ origin: "null" }), false);
  assert.equal(check({ origin: "http://127.0.0.1:9000" }), false);
  assert.equal(check({ "sec-fetch-site": "cross-site" }), false);
  assert.equal(check({}, "192.0.2.1"), false);
});

test("saved Python notebook edits survive a restart and paths stay local", async t => {
  const dir = mkdtempSync(join(tmpdir(), "codepresenter-test-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const store = new NotebookStore(dir);
  const notebook = await store.createNotebook({ title: "Example", path: "../external.ipynb" });
  assert.equal(notebook.path, "lesson-1.ipynb");
  const content = "n = 6\nprint(n * 7)";
  await store.updateNotebook(notebook.id, {
    title: "Edited",
    cells: [{ id: "first", type: "code", content }],
  });
  const doc = JSON.parse(readFileSync(join(dir, notebook.path), "utf8"));
  assert.equal(doc.cells[0].source, content);
  assert.equal(doc.metadata.kernelspec.name, "python3");
  const reopened = new NotebookStore(dir);
  const saved = await reopened.getNotebook(notebook.id);
  assert.equal(saved?.title, "Edited");
  assert.equal(saved?.cells[0].content, content);
  await reopened.deleteNotebook(notebook.id);
  assert.deepEqual(readdirSync(dir), []);
});
