import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { synchronize } from "../lsp.js";

test("Zed only sends the key and an empty scope lookup for an unregistered repository", async (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), "better-lock-opt-in-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const root = path.join(dir, "private-work");
  mkdirSync(root);
  execFileSync("git", ["init", "-q", root]);
  execFileSync("git", [
    "-C",
    root,
    "remote",
    "add",
    "origin",
    "git@github.com:private/undisclosed.git",
  ]);
  writeFileSync(path.join(root, "unshared.tex"), "private changes");
  process.env.XDG_CONFIG_HOME = dir;
  mkdirSync(path.join(dir, "better-lock"));
  writeFileSync(
    path.join(dir, "better-lock", "client.json"),
    JSON.stringify({ server: "https://lab.invalid", token: "fixture-key" }),
  );
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    calls.push([String(url), options.headers.Authorization, options.body]);
    return Response.json([
      { repo: "github.com/lab/registered", folder: ".", depth: 0 },
    ]);
  });
  assert.equal(await synchronize(root), null);
  assert.deepEqual(calls, [
    ["https://lab.invalid/api/scopes", "Bearer fixture-key", "{}"],
  ]);
});
