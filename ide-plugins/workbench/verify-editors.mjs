// Run the installed VSIX in isolated editor profiles against a disposable server.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const exec = promisify(execFile);
const workbench = path.dirname(fileURLToPath(import.meta.url));
const tmp = await mkdtemp(path.join(tmpdir(), "better-lock-editor-"));
process.env.DATA_DIR = path.join(tmp, "data");
const { db, hash } = await import("../../db.js");
const { createServer } = await import("../../server.js");
const server = createServer(async (_repo, branch = "main") => ({
  files: ["sections/edit.tex", "sections/held.tex"],
  branch,
  defaultBranch: "main",
  branches: ["main", "topic"],
}));
const token = randomBytes(32).toString("base64url");
const reviewer = randomBytes(32).toString("base64url");
for (const [key, name] of [
  [token, "Editor"],
  [reviewer, "Reviewer"],
]) {
  db.prepare("INSERT INTO users VALUES (?,?)").run(hash(key), name);
}

try {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const url = "http://127.0.0.1:" + server.address().port;
  for (const name of ["code", "codium"]) {
    const dir = path.join(tmp, name);
    const checkout = path.join(dir, "paper");
    const remote = path.join(dir, "remote.git");
    const repo = "github.com/example/" + name + "-paper";
    const env = {
      ...process.env,
      XDG_CONFIG_HOME: path.join(dir, "config"),
      BL_TEST_REPO: repo,
      BL_TEST_REVIEWER: reviewer,
    };
    const config = path.join(env.XDG_CONFIG_HOME, "better-lock");
    await mkdir(config, { recursive: true });
    await writeFile(path.join(config, "client.json"), JSON.stringify({ server: url, token }), {
      mode: 0o600,
    });
    await mkdir(path.join(checkout, "sections"), { recursive: true });
    const git = (...args) => exec("git", args, { cwd: checkout, env });
    await git("init", "--bare", remote);
    await git("init", "-b", "main");
    await git("config", "user.name", "Fixture");
    await git("config", "user.email", "fixture@example.invalid");
    for (const file of ["edit", "held"])
      await writeFile(path.join(checkout, "sections", file + ".tex"), "Original\n");
    await git("add", "sections");
    await git("-c", "commit.gpgsign=false", "commit", "-m", "Fixture");
    await git("remote", "add", "origin", "https://" + repo);
    await git("remote", "set-url", "--push", "origin", remote);
    await git("push", "-u", "origin", "main");
    await git("branch", "topic");
    await git("push", "origin", "topic");

    db.prepare(
      "INSERT INTO repositories(repo,folder,depth,cooldown,warningAfter,warningUnit) VALUES (?,'sections',0,5,1,'minutes')",
    ).run(repo);
    db.prepare(
      "INSERT INTO locks(repo,branch,file,owner,source,heldSince) VALUES (?,'main','sections/held.tex','Reviewer','manual',?)",
    ).run(repo, Date.now() - 120000);
    db.prepare("INSERT INTO paper_locks VALUES (?,'main','Reviewer',?)").run(
      repo,
      Date.now() - 120000,
    );
    const cli = path.join(workbench, "editors", name, "bin", name);
    const profile = [
      "--user-data-dir",
      path.join(dir, "profile"),
      "--extensions-dir",
      path.join(dir, "extensions"),
    ];
    await exec(
      cli,
      [...profile, "--install-extension", path.resolve(workbench, "../vscode/better-lock.vsix")],
      { env },
    );
    const args = [
      ...profile,
      "--wait",
      "--disable-gpu",
      "--remote-debugging-port=0",
      "--disable-workspace-trust",
      "--skip-welcome",
      "--extensionDevelopmentPath=" + path.join(workbench, "driver"),
      "--extensionTestsPath=" + path.join(workbench, "driver", "suite.cjs"),
      checkout,
    ];
    try {
      await exec(cli, args, { env, timeout: 150000, maxBuffer: 8 * 1024 * 1024 });
    } catch (error) {
      console.error(error.stdout, error.stderr);
      throw new Error(name + " failed its extension-host checks", { cause: error.code });
    }
    assert.ok(
      db.prepare("SELECT lastSync FROM checkout_baselines WHERE repo=?").get(repo)?.lastSync,
    );
    console.log(name + " passed installed-VSIX checks");
  }
} finally {
  server.close();
  await rm(tmp, { recursive: true, force: true, maxRetries: 5 });
}
