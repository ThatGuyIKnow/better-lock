#!/usr/bin/env node
import { spawn } from "node:child_process";
import { readFile, realpath, mkdir, writeFile, rename } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createHash, randomUUID } from "node:crypto";
import { synchronize } from "./editor/sync.js";
import { run } from "./editor/protocol.js";
export { branchChanges } from "./editor/git.js";
export { synchronize };

function isRunning(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === "EPERM";
  }
}

// Zed can stop its language server while the editor and checkout stay open.
// The newest observer for this checkout takes over when its LSP goes away.
export async function startObserver(top, editorPid = process.ppid) {
  const directory = path.join(
    process.env.XDG_CONFIG_HOME || path.join(homedir(), ".config"),
    "better-lock",
    "observers",
  );
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const marker = path.join(directory, createHash("sha256").update(top).digest("hex"));
  const id = randomUUID();
  await writeFile(marker + "." + id, id, { mode: 0o600 });
  await rename(marker + "." + id, marker);
  const child = spawn(
    process.execPath,
    [
      fileURLToPath(import.meta.url),
      "--observe",
      top,
      String(process.pid),
      String(editorPid),
      marker,
      id,
    ],
    { detached: true, stdio: "ignore" },
  );
  child.unref();
  return child;
}

async function observe(top, helperPid, editorPid, marker, id) {
  for (;;) {
    await new Promise((resolve) => setTimeout(resolve, 4000));
    if ((await readFile(marker, "utf8").catch(() => null)) !== id) return;
    if (isRunning(helperPid)) continue;
    try {
      const state = await synchronize(top);
      if (!state || (!isRunning(editorPid) && !state.dirty.length)) return;
    } catch {
      if (!(await realpath(top).catch(() => null))) return;
    }
  }
}

if (process.argv[1] && (await realpath(process.argv[1])) === fileURLToPath(import.meta.url)) {
  if (process.argv[2] === "--observe") {
    const [, , , top, helper, editor, marker, id] = process.argv;
    await observe(top, Number(helper), Number(editor), marker, id);
  } else run(startObserver);
}
