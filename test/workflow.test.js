import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import {
  mkdtempSync,
  writeFileSync,
  mkdirSync,
  rmSync,
  readFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import https from "node:https";
import { pathToFileURL } from "node:url";
import { once } from "node:events";
import { branchChanges } from "../lsp.js";

test("repository inventory, concurrent owners, local edits, commit, push and independent lock sources", async (t) => {
  const tmp = mkdtempSync(path.join(tmpdir(), "better-lock-"));
  t.after(() => rmSync(tmp, { recursive: true, force: true }));
  process.env.DATA_DIR = path.join(tmp, "state");
  const { createServer } = await import("../server.js");
  const { repoId } = await import("../repo.js");
  const { db, hash } = await import("../db.js");
  const repo = "github.com/group/paper";
  for (const url of [
    "git@github.com:Group/Paper.git",
    "ssh://git@github.com/group/paper",
    "ssh://git@github.com:22/group/paper",
    "ssh://git@ssh.github.com:443/group/paper",
    "https://github.com/group/paper/tree/main/sections",
    repo + "/",
  ])
    assert.equal(repoId(url), repo);
  assert.throws(() => repoId("file:///etc"));
  const checkout = path.join(tmp, "checkout"),
    bare = path.join(tmp, "paper.git");
  mkdirSync(checkout);
  const git = (...args) =>
    execFileSync("git", args, {
      cwd: checkout,
      stdio: ["ignore", "pipe", "pipe"],
    });
  git("init", "--bare", bare);
  git("init", "-b", "main");
  git("config", "user.name", "Test");
  git("config", "user.email", "test@localhost");
  git("config", "commit.gpgsign", "false");
  mkdirSync(path.join(checkout, "sections", "sub"), { recursive: true });
  const file = "sections/a.tex";
  for (const [name, value] of [
    [file, "v1"],
    ["sections/sub/deep.tex", "skip"],
  ])
    writeFileSync(path.join(checkout, name), value);
  git("add", ".");
  git("commit", "-m", "Initial");
  git("remote", "add", "origin", bare);
  git("push", "-u", "origin", "main");
  git("push", "origin", "main:refs/heads/review/draft");
  git("--git-dir=" + bare, "symbolic-ref", "HEAD", "refs/heads/main");
  // Serve a real Git smart-HTTP remote over loopback TLS for the inventory fetch.
  const key = path.join(tmp, "key"),
    cert = path.join(tmp, "cert");
  execFileSync(
    "openssl",
    [
      "req",
      "-x509",
      "-newkey",
      "rsa:2048",
      "-nodes",
      "-days",
      "1",
      "-subj",
      "/CN=localhost",
      "-addext",
      "subjectAltName=IP:127.0.0.1",
      "-keyout",
      key,
      "-out",
      cert,
    ],
    { stdio: "ignore" },
  );
  const gitServer = https.createServer(
    { key: readFileSync(key), cert: readFileSync(cert) },
    (req, res) => {
      const u = new URL(req.url, "https://localhost");
      const child = spawn("git", ["http-backend"], {
        env: {
          ...process.env,
          GIT_PROJECT_ROOT: tmp,
          GIT_HTTP_EXPORT_ALL: "1",
          REQUEST_METHOD: req.method,
          PATH_INFO: u.pathname,
          QUERY_STRING: u.search.slice(1),
          CONTENT_TYPE: req.headers["content-type"] || "",
        },
      });
      req.pipe(child.stdin);
      const chunks = [];
      child.stdout.on("data", (chunk) => chunks.push(chunk));
      child.on("close", () => {
        const out = Buffer.concat(chunks),
          end = out.indexOf("\r\n\r\n");
        for (const line of out.subarray(0, end).toString().split("\r\n")) {
          const i = line.indexOf(":");
          res.setHeader(line.slice(0, i), line.slice(i + 1).trim());
        }
        res.end(out.subarray(end + 4));
      });
    },
  );
  gitServer.listen(0, "127.0.0.1");
  await once(gitServer, "listening");
  t.after(() => gitServer.close());
  Object.assign(process.env, {
    GIT_CONFIG_COUNT: "1",
    GIT_CONFIG_KEY_0:
      "url.https://127.0.0.1:" +
      gitServer.address().port +
      "/paper.git.insteadOf",
    GIT_CONFIG_VALUE_0: "https://" + repo + ".git",
    GIT_SSL_CAINFO: cert,
  });
  for (const name of ["Ada", "Mo"])
    db.prepare("INSERT INTO users VALUES (?,?)").run(hash(name), name);
  const server = createServer();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const api = async (user, action, params = {}) => {
    const response = await fetch(
      "http://127.0.0.1:" + server.address().port + "/api/" + action,
      {
        method: "POST",
        headers: { Authorization: "Bearer " + user },
        body: JSON.stringify({ repo, file, branch: "main", ...params }),
      },
    );
    return [response.status, await response.json()];
  };
  assert.equal((await api("bad", "view"))[0], 401);
  assert.equal((await api("Ada", "view"))[0], 404);
  assert.equal(
    (await api("Ada", "settings", { folder: "../", depth: 0 }))[0],
    400,
  );
  assert.equal((await api("Ada", "account", { login: "alice" }))[0], 403);
  assert.equal((await api("Mo", "account", { login: "alice" }))[0], 403);
  const scope = { folder: "sections", depth: 0, cooldown: 5 };
  await api("Ada", "settings", { ...scope, depth: 1 });
  assert.deepEqual((await api("Mo", "view"))[1].files, [
    "sections/sub/deep.tex",
  ]);
  await api("Ada", "settings", scope);
  assert.deepEqual((await api("Mo", "settings"))[1].scope, {
    ...scope,
    nickname: null,
    startBranch: null,
    warningAfter: 0,
    warningUnit: "minutes",
  });
  await api("Ada", "settings", {
    ...scope,
    nickname: "Paper",
    startBranch: "review/draft",
  });
  const shared = (await api("Mo", "view", { branch: undefined }))[1];
  assert.equal(shared.branch, "review/draft");
  assert.equal(shared.nickname, "Paper");
  assert.equal((await api("Mo", "view"))[1].branch, "main");
  await api("Ada", "settings", { ...scope, nickname: "", startBranch: "" });
  assert.equal(
    (await api("Mo", "view", { branch: undefined }))[1].branch,
    "main",
  );
  const [status, view] = await api("Ada", "view");
  assert.equal(status, 200, view.error);
  assert.deepEqual(view.files, [file]);
  assert.deepEqual(view.branches, ["main", "review/draft"]);
  assert.equal((await api("Mo", "lock", { branch: "review/draft" }))[0], 200);
  assert.deepEqual((await api("Ada", "view"))[1].locks, {});
  assert.equal((await api("Ada", "lock", { branch: "review/draft" }))[0], 409);
  db.prepare("UPDATE key_profiles SET label=?, login=? WHERE owner=?").run(
    "Paper Author (@writer)",
    "writer",
    "Ada",
  );
  db.prepare("INSERT INTO identities VALUES (?,?,?,?)").run(
    repo,
    "Ada",
    "legacy",
    "Old repo identity",
  );
  assert.equal((await api("Ada", "identity", { login: "outsider" }))[0], 404);
  const paper = (await api("Mo", "lock-paper"))[1].paperLock;
  assert.equal(paper.owner, "Mo");
  assert.deepEqual((await api("Mo", "lock-paper"))[1].paperLock, paper);
  assert.equal(
    (await api("Ada", "view", { branch: "review/draft" }))[1].paperLock,
    null,
  );
  assert.equal((await api("Ada", "lock-paper"))[0], 409);
  assert.equal((await api("Ada", "unlock-paper"))[0], 409);
  const named = await api("Ada", "lock");
  assert.deepEqual(named[1].paperLock, paper);
  assert.deepEqual((await api("Mo", "my-locks"))[1].map(r => [r.branch, r.file]), [
    ["main", null], ["review/draft", file],
  ]);
  assert.deepEqual((await api("Ada", "my-locks"))[1].map(r => [r.branch, r.file]), [["main", file]]);
  const released = (await api("Mo", "unlock-paper"))[1];
  assert.equal(released.paperLock, null);
  assert.deepEqual(released.locks, named[1].locks);
  assert.equal(named[1].locks[file].displayName, "Paper Author (@writer)");
  assert.equal((await api("Mo", "unlock"))[0], 409);
  await api("Ada", "unlock");
  const race = await Promise.all(
    ["Ada", "Mo"].map((user) => api(user, "lock")),
  );
  assert.deepEqual(race.map((r) => r[0]).sort(), [200, 409]);
  const owner = race[0][0] === 200 ? "Ada" : "Mo";

  assert.equal(
    (await api(owner, "settings", { ...scope, warningAfter: -1 }))[0],
    400,
  );
  assert.equal(
    (await api(owner, "settings", { ...scope, warningUnit: "weeks" }))[0],
    400,
  );
  for (const [unit, minutes] of [
    ["minutes", 1],
    ["hours", 60],
    ["days", 1440],
  ]) {
    await api(owner, "settings", {
      ...scope,
      warningAfter: 2,
      warningUnit: unit,
    });
    db.prepare("UPDATE locks SET heldSince=? WHERE branch=?").run(
      Date.now() - minutes * 120000 + 30000,
      "main",
    );
    assert.equal(
      (await api(owner, "view"))[1].locks[file].ageWarning,
      undefined,
    );
    db.prepare("UPDATE locks SET heldSince=? WHERE branch=?").run(
      Date.now() - minutes * 120000,
      "main",
    );
    assert.match(
      (await api(owner, "view"))[1].locks[file].ageWarning,
      new RegExp("2 " + unit),
    );
  }
  assert.equal(
    (await api(owner, "view", { branch: "review/draft" }))[1].locks[file]
      .ageWarning,
    undefined,
  );
  await api(owner, "settings", { ...scope, warningAfter: 0 });
  assert.equal((await api(owner, "view"))[1].locks[file].ageWarning, undefined);
  await api(owner, "settings", {
    ...scope,
    warningAfter: 1,
    warningUnit: "hours",
  });
  git("remote", "set-url", "origin", "git@github.com:group/paper.git");
  const prefs = path.join(tmp, "settings", "better-lock");
  mkdirSync(prefs, { recursive: true });
  writeFileSync(
    path.join(prefs, "client.json"),
    JSON.stringify({
      server: "http://127.0.0.1:" + server.address().port,
      token: owner === "Mo" ? "Ada" : "Mo",
    }),
  );
  const child = spawn(
    process.execPath,
    [new URL("../lsp.js", import.meta.url).pathname],
    {
      cwd: checkout,
      env: { ...process.env, XDG_CONFIG_HOME: path.dirname(prefs) },
      stdio: ["pipe", "pipe", "inherit"],
    },
  );
  t.after(() => child.kill());
  function send(method, params, id) {
    const body = JSON.stringify({ jsonrpc: "2.0", method, params, id });
    child.stdin.write(
      "Content-Length: " + Buffer.byteLength(body) + "\r\n\r\n" + body,
    );
  }
  const warning = new Promise((resolve, reject) => {
    const timeout = setTimeout(
      () => reject(Error("Missing editor conflict warning")),
      10000,
    );
    let output = "";
    child.stdout.on("data", (chunk) => {
      output += chunk;
      if (
        output.includes("window/showMessageRequest") &&
        output.includes('"title":"Dismiss"') &&
        output.includes("at least 1 hour.") &&
        output.includes("textDocument/publishDiagnostics") &&
        output.includes('"severity":2') &&
        output.includes(
          "Locked by " + (owner === "Ada" ? "Paper Author (@writer)" : owner),
        )
      ) {
        clearTimeout(timeout);
        resolve();
      }
    });
  });
  send(
    "initialize",
    {
      rootUri: pathToFileURL(checkout).href,
      capabilities: {
        textDocument: { documentSymbol: { dynamicRegistration: true } },
      },
    },
    1,
  );
  send("initialized", {});
  const uri = pathToFileURL(path.join(checkout, file)).href;
  send("textDocument/didOpen", {
    textDocument: { uri, text: "Introduction\n" },
  });
  await warning;
  async function expectMessage(fragment, trigger) {
    let output = "";
    const received = new Promise((resolve, reject) => {
      function onData(chunk) {
        output += chunk;
        if (output.includes(fragment)) {
          clearTimeout(timer);
          child.stdout.off("data", onData);
          resolve();
        }
      }
      const timer = setTimeout(() => {
        child.stdout.off("data", onData);
        reject(Error("Missing LSP output: " + fragment));
      }, 10000);
      child.stdout.on("data", onData);
    });
    await Promise.all([received, trigger()]);
  }
  await expectMessage('"name":"🔒 Locked by ', () =>
    send("textDocument/documentSymbol", { textDocument: { uri } }, 2),
  );
  await expectMessage('"method":"client/unregisterCapability"', () =>
    api(owner, "unlock"),
  );
  await expectMessage('"id":3,"result":[]', () =>
    send("textDocument/documentSymbol", { textDocument: { uri } }, 3),
  );
  await expectMessage("Paper locked by ", () =>
    api(owner, "lock-paper"),
  );
  const newSection = pathToFileURL(
    path.join(checkout, "sections/new-section.tex"),
  ).href;
  await expectMessage(
    "sections/new-section.tex — Paper locked by ",
    () =>
      send("textDocument/didOpen", {
        textDocument: { uri: newSection, text: "" },
      }),
  );
  await expectMessage('"method":"client/unregisterCapability"', () =>
    api(owner, "unlock-paper"),
  );
  child.stdin.end();
  await once(child, "exit");
  // The LSP has exited, but its parent (the editor in production) is still alive.
  const editorUser = owner === "Mo" ? "Ada" : "Mo";
  async function waitForClaim() {
    const deadline = Date.now() + 15000;
    while (Date.now() < deadline) {
      const lock = (await api(editorUser, "view"))[1].locks[file];
      if (lock?.automatic && lock.owner === editorUser) return;
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
    assert.fail("Observer did not claim the saved edit");
  }
  writeFileSync(path.join(checkout, file), "edit with LSP stopped");
  await waitForClaim();
  await api(editorUser, "unlock");
  await new Promise((resolve) => setTimeout(resolve, 5000));
  assert.equal((await api(editorUser, "view"))[1].locks[file], undefined);
  writeFileSync(path.join(checkout, file), "another edit after website unlock");
  await waitForClaim();
  await api(editorUser, "unlock");
  git("restore", file);
  git("remote", "set-url", "origin", bare);
  assert.deepEqual(
    (await branchChanges(checkout, "origin")).changes[0].files,
    [],
  );
  const fresh = "sections/new.tex";
  writeFileSync(path.join(checkout, file), "v2");
  writeFileSync(path.join(checkout, fresh), "new");
  const sync = async () =>
    api("Mo", "sync", {
      scope,
      checkout: "0".repeat(64),
      changes: (await branchChanges(checkout, "origin", scope)).changes,
    });
  assert.deepEqual((await sync())[1].locks, {}); // The checkout already had these edits when added.
  writeFileSync(path.join(checkout, file), "changed again");
  writeFileSync(path.join(checkout, fresh), "new revision");
  const first = (await sync())[1].locks[fresh];
  assert.ok(first.heldSince > 0);
  assert.ok(!Object.hasOwn(first, "keyCreatedAt"));
  assert.equal((await sync())[1].locks[fresh].heldSince, first.heldSince);
  assert.equal((await api("Ada", "unlock"))[0], 409);
  await api("Mo", "unlock", { file: fresh });
  assert.equal((await sync())[1].locks[fresh], undefined);
  writeFileSync(path.join(checkout, fresh), "edited after website unlock");
  assert.ok((await sync())[1].locks[fresh].automatic);
  await api("Mo", "lock");
  git("add", ".");
  assert.equal((await sync())[1].locks[file].automatic, true);
  git("commit", "-m", "Edit");
  assert.equal((await sync())[1].locks[file].automatic, true);
  git("switch", "-c", "review/draft", "origin/review/draft");
  const switched = await branchChanges(checkout, "origin", scope);
  assert.equal(switched.branch, "review/draft");
  assert.deepEqual(
    switched.changes.find((c) => c.branch === "review/draft").files,
    [],
  );
  assert.ok(
    switched.changes.find((c) => c.branch === "main").files.includes(fresh),
  );
  const other = await api("Mo", "sync", {
    branch: switched.branch,
    scope,
    checkout: "0".repeat(64),
    changes: switched.changes,
  });
  assert.equal(other[1].locks[file].automatic, false);
  assert.equal((await api("Mo", "view"))[1].locks[file].automatic, true);
  git("switch", "main");
  git("push");
  // No helper report after the push: inspect the newly published Git tree.
  const { confirmRemoteReleases } = await import("../server.js");
  const signatures = new Map(
    git("--git-dir=" + bare, "ls-tree", "-rz", "refs/heads/main")
      .toString()
      .split("\0")
      .filter(Boolean)
      .map((line) => {
        const [info, file] = line.split("\t");
        const [mode, , oid] = info.split(" ");
        return [file, hash(mode + ":" + oid)];
      }),
  );
  await confirmRemoteReleases(async () => ({ branches: ["main"], signatures }));
  assert.ok((await api("Mo", "view"))[1].locks[fresh].releaseAt > Date.now());
  assert.equal((await sync())[1].locks[file].automatic, true);
  const deadline = db
    .prepare("SELECT releaseAt FROM locks WHERE source=? AND file=?")
    .get("0".repeat(64), file).releaseAt;
  assert.ok(Math.abs(deadline - Date.now() - 300000) < 2000);
  await sync();
  assert.equal(
    db
      .prepare("SELECT releaseAt FROM locks WHERE source=? AND file=?")
      .get("0".repeat(64), file).releaseAt,
    deadline,
  );
  writeFileSync(path.join(checkout, fresh), "continued working");
  assert.equal((await sync())[1].locks[fresh].releaseAt, undefined);
  await api("Mo", "unlock", { file: fresh });
  db.prepare("UPDATE locks SET releaseAt=1 WHERE releaseAt IS NOT NULL").run();
  const { heldSince, ...afterPush } = (await api("Mo", "view"))[1].locks[file];
  assert.ok(heldSince > 0);
  assert.deepEqual(afterPush, {
    owner: "Mo",
    automatic: false,
    manual: true,
  });
  assert.deepEqual((await api("Mo", "unlock"))[1].locks, {});
});
