import { canonicalRepo } from "../scope.js";
import { branchChanges, git } from "./git.js";
import { readFile, realpath } from "node:fs/promises";
import { hostname, homedir } from "node:os";
import { createHash } from "node:crypto";
import path from "node:path";

async function setting(root, name, fallback) {
  try {
    return (await git(root, "config", "--get", name)).trim();
  } catch (e) {
    if (e.code === 1) return fallback;
    throw e;
  }
}
export async function synchronize(root, approval) {
  let top;
  try {
    top = await realpath((await git(root, "rev-parse", "--show-toplevel")).trim());
  } catch (e) {
    if (e.stderr?.includes("not a git repository")) return null;
    throw e;
  }
  const remote = await setting(top, "betterlock.remote", "origin");
  let repo;
  try {
    repo = canonicalRepo((await git(top, "remote", "get-url", remote)).trim());
  } catch {
    return null;
  }
  const prefs = JSON.parse(
    await readFile(
      path.join(
        process.env.XDG_CONFIG_HOME || path.join(homedir(), ".config"),
        "better-lock",
        "client.json",
      ),
      "utf8",
    ),
  );
  const location = new URL(prefs.server);
  if (
    location.protocol !== "https:" &&
    !(
      location.protocol === "http:" &&
      ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname)
    )
  )
    throw Error("Use HTTPS for the server URL, or HTTP on localhost.");

  const checkout = createHash("sha256")
    .update(hostname() + "\0" + top)
    .digest("hex");
  location.pathname = location.pathname.replace(/\/?$/, "/");
  async function post(action, body) {
    const response = await fetch(new URL("api/" + action, location), {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(70000),
      headers: {
        Authorization: "Bearer " + prefs.token,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    });
    const data = await response.json();
    if (!response.ok) throw Error(data.error);
    return data;
  }
  const scope = (await post("scopes", {})).find((s) => s.repo === repo);
  if (!scope) return null;
  const { branch, changes } = await branchChanges(top, remote, scope);
  if (!branch) return { top, data: { locks: {} }, dirty: [] };
  const scoped = changes.filter((c) => c.files.length);
  const data = await post("editor-sync", {
    repo,
    branch,
    scope,
    changes: scoped,
    approval: approval?.server === location.href && approval.repo === repo && approval.branch === branch
      ? { user: approval.user, branch, files: [approval.file] } : undefined,
    checkout,
  });
  return { top, server: location.href, data, dirty: data.tracking === false ? [] : scoped };
}
