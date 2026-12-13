import { db, hash } from "../db.js";
import { fileScope } from "../scope.js";
import { validBranch } from "./settings.js";

export function syncCheckout({ repo, user, branch, body, scope, remoteFiles, rows, claim }) {
  let tracking = false;
  const candidates = [];
  const approved = new Set(body.approval?.user === user && body.approval.branch === branch
    && Array.isArray(body.approval.files) ? body.approval.files : []);
  if (
    !/^[a-f0-9]{64}$/.test(body.checkout) ||
    !Array.isArray(body.changes) ||
    body.changes.some(
      (c) =>
        !c ||
        !validBranch(c.branch) ||
        !Array.isArray(c.files) ||
        c.files.some((f) => typeof f !== "string"),
    )
  )
    throw Error("Invalid branch changes. Restart the Better Lock language server.");
  const args = [repo, user, body.checkout];
  const first = db
    .prepare("INSERT OR IGNORE INTO checkout_baselines(repo,owner,source) VALUES (?,?,?)")
    .run(...args).changes;
  const now = Date.now();
  db.prepare(
    "UPDATE checkout_baselines SET lastSync=? WHERE repo=? AND owner=? AND source=? AND (lastSync IS NULL OR lastSync<=?)",
  ).run(now, ...args, now - 60000);
  const previousFiles = new Map(
    db
      .prepare(
        "SELECT branch,file,signature,eligible FROM observations WHERE repo=? AND owner=? AND source=?",
      )
      .all(...args)
      .map((r) => [JSON.stringify([r.branch, r.file]), r]),
  );
  const observe = db.prepare(
    "INSERT INTO observations VALUES (?,?,?,?,?,?,?) ON CONFLICT(repo,owner,source,branch,file) DO UPDATE SET signature=excluded.signature,eligible=excluded.eligible",
  );
  const retained = new Set();
  for (const change of body.changes) {
    const locks = rows(change.branch);
    const alreadyHeld = new Set(locks.filter(r => r.source === body.checkout && r.owner === user).map(r => r.file));
    const ownersOnBranch = new Map(locks.map((r) => [r.file, r.owner]));
    for (const f of fileScope(change.files, scope)) {
      if (f.includes("\0") || f.split("/").some((part) => !part || part === "." || part === ".."))
        throw Error("Invalid file path.");
      const id = JSON.stringify([change.branch, f]);
      const old = previousFiles.get(id);
      previousFiles.delete(id);
      const signature = change.signatures?.[f] ?? "";
      if (typeof signature !== "string" || (signature && !/^[a-f0-9]{64}$/.test(signature)))
        throw Error("Invalid file signature.");
      const eligible =
        !first &&
        (!old || old.eligible || (signature && old.signature && signature !== old.signature));
      if (!old || old.signature !== signature || !!old.eligible !== !!eligible)
        observe.run(...args, change.branch, f, signature, eligible ? 1 : 0);
      if (!eligible) continue;

      if (!ownersOnBranch.has(f) || ownersOnBranch.get(f) === user) {
        if (!alreadyHeld.has(f)) {
          if (change.branch !== branch || ownersOnBranch.has(f)) continue;
          if (!approved.has(f)) {
            candidates.push(f);
            continue;
          }
        }
        tracking = true;
        claim(change.branch, f, body.checkout);
        if (remoteFiles && change.branch === branch) {
          const before = remoteFiles.get(f) ?? hash("deleted");
          db.prepare(
            "UPDATE locks SET remoteTarget=? WHERE repo=? AND branch=? AND file=? AND source=? AND owner=?",
          ).run(
            signature && before !== signature ? signature : null,
            repo,
            branch,
            f,
            body.checkout,
            user,
          );
        }
        if (change.branch !== branch)
          db.prepare(
            "UPDATE locks SET remoteTarget=NULL WHERE repo=? AND branch=? AND file=? AND source=? AND remoteTarget<>?",
          ).run(repo, change.branch, f, body.checkout, signature);
        retained.add(id);
      }
    }
  }
  for (const old of previousFiles.values())
    db.prepare(
      "DELETE FROM observations WHERE repo=? AND owner=? AND source=? AND branch=? AND file=?",
    ).run(...args, old.branch, old.file);
  const previous = db
    .prepare("SELECT branch,file FROM locks WHERE repo=? AND owner=? AND source=?")
    .all(repo, user, body.checkout);
  for (const row of previous)
    if (!retained.has(JSON.stringify([row.branch, row.file])))
      db.prepare(
        "UPDATE locks SET releaseAt=? WHERE repo=? AND branch=? AND file=? AND owner=? AND source=? AND releaseAt IS NULL",
      ).run(Date.now() + scope.cooldown * 60000, repo, row.branch, row.file, user, body.checkout);
  db.prepare("DELETE FROM locks WHERE releaseAt<=?").run(Date.now());
  return { tracking, candidates };
}
