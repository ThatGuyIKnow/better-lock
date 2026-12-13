const { checkNotifications } = require("./notifications.cjs");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const vscode = require("vscode");

async function until(description, check) {
  const end = Date.now() + 20000;
  while (Date.now() < end) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw Error("Timed out waiting for " + description);
}

exports.run = async () => {
  const root = vscode.workspace.workspaceFolders[0].uri.fsPath;
  const config = JSON.parse(
    await fs.readFile(path.join(process.env.XDG_CONFIG_HOME, "better-lock/client.json")),
  );
  const repo = process.env.BL_TEST_REPO;
  const api = async (action, branch = "main", payload = {}, token = config.token) => {
    const result = await fetch(config.server + "/api/" + action, {
      method: "POST",
      headers: { authorization: "Bearer " + token, "content-type": "application/json" },
      body: JSON.stringify({ repo, branch, ...payload }),
    });
    const data = await result.json();
    assert.equal(result.status, 200, data.error);
    return data;
  };
  const git = (...args) => execFileSync("git", args, { cwd: root, stdio: "pipe" });
  const held = vscode.Uri.file(path.join(root, "sections/held.tex"));
  const edited = vscode.Uri.file(path.join(root, "sections/edit.tex"));
  const extension = vscode.extensions.getExtension("ThatGuyIKnow.better-lock");
  assert.ok(extension);
  await extension.activate();
  await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(held));
  const warnings = () =>
    vscode.languages.getDiagnostics(held).filter((d) => d.source === "Better Lock");
  await until("section and paper conflict diagnostic", () =>
    warnings().some((d) => /Locked by Reviewer.*Paper locked by Reviewer/.test(d.message)),
  );
  await until("lock owner in document symbols", async () =>
    (await vscode.commands.executeCommand("vscode.executeDocumentSymbolProvider", held))?.some(
      (s) => s.children?.some((c) => c.name.includes("🔒 Locked by Reviewer")),
    ),
  );

  await checkNotifications(root, until);

  const reviewer = process.env.BL_TEST_REVIEWER;
  assert.match((await api("view")).paperLock.ageWarning, /Reviewer/);
  await api("unlock-paper", "main", {}, reviewer);
  await api("unlock", "main", { file: "sections/held.tex" }, reviewer);
  await until("cleared diagnostics", () => !warnings().length);

  const doc = await vscode.workspace.openTextDocument(edited);
  await vscode.window.showTextDocument(doc);
  async function edit(text) {
    const change = new vscode.WorkspaceEdit();
    change.insert(edited, new vscode.Position(0, 0), text);
    assert.ok(await vscode.workspace.applyEdit(change));
    assert.ok(await doc.save());
  }
  const file = "sections/edit.tex";
  const lock = async () => (await api("view")).locks[file];
  await edit("First edit\n");
  await checkNotifications(root, until, "Keep editing without a lock");
  await new Promise(resolve => setTimeout(resolve, 4500));
  assert.equal(await lock(), undefined);
  git("restore", file);
  await until("clean file reloaded", () => doc.getText() === "Original\n");
  await new Promise(resolve => setTimeout(resolve, 4500));
  await edit("Accepted edit\n");
  await checkNotifications(root, until, "Lock file");
  await until("automatic lock", async () => (await lock())?.automatic);
  assert.equal((await api("view", "topic")).locks[file], undefined);
  await api("unlock", "main", { file });
  assert.equal(await lock(), undefined);
  await edit("Second edit\n");
  await checkNotifications(root, until, "Lock file");
  await until("relock after manual release", async () => (await lock())?.automatic);
  git("add", file);
  git("-c", "commit.gpgsign=false", "commit", "-m", "Outside editor");
  git("push", "origin", "main");
  await until("five-minute release after external push", async () => {
    const remaining = (await lock())?.releaseAt - Date.now();
    return remaining > 270000 && remaining <= 300000;
  });
  await api("lock", "main", { file });
  git("switch", "topic");
  await until("branch checkout loaded", () => doc.getText() === "Original\n");
  await edit("Branch edit\n");
  await checkNotifications(root, until, "Lock file");
  await until(
    "automatic lock on the new branch",
    async () => (await api("view", "topic")).locks[file]?.automatic,
  );
  assert.equal((await lock()).manual, true);
};
