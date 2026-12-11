import { db, siteTimeZone } from "../db.js";
import { fileScope } from "../scope.js";
import { unitMinutes } from "./settings.js";
import { syncCheckout } from "./checkout.js";

export function applyLocks({ operation, repo, user, body, scope, inventory }) {
  const { files: tree, signatures: remoteFiles, branch, branches, defaultBranch } = inventory;
  const inv = { ...scope, files: fileScope(tree, scope) };
  const rows = (name = branch) =>
    db
      .prepare("SELECT file,owner,source,heldSince,releaseAt FROM locks WHERE repo=? AND branch=?")
      .all(repo, name);
  const insertClaim = db.prepare(
    "INSERT INTO locks(repo,branch,file,owner,source,heldSince) VALUES (?,?,?,?,?,?) ON CONFLICT(repo,branch,file,source) DO UPDATE SET releaseAt=NULL WHERE locks.owner=excluded.owner",
  );
  function claim(branch, file, source) {
    const previous = db
      .prepare(
        "SELECT heldSince FROM locks WHERE repo=? AND branch=? AND file=? AND owner=? LIMIT 1",
      )
      .get(repo, branch, file, user);
    insertClaim.run(repo, branch, file, user, source, previous ? previous.heldSince : Date.now());
  }
  let tracking = false;
  const files = new Set(inv.files);
  db.exec("BEGIN IMMEDIATE");
  try {
    db.prepare("DELETE FROM locks WHERE releaseAt<=?").run(Date.now());
    db.prepare("UPDATE locks SET branch=? WHERE repo=? AND branch=''").run(defaultBranch, repo);
    const labels = new Map(
      db
        .prepare("SELECT owner,label FROM key_profiles WHERE label IS NOT NULL")
        .all()
        .map((row) => [row.owner, row.label]),
    );
    const existing = rows();
    for (const file of fileScope(
      existing.map((r) => r.file),
      inv,
    ))
      files.add(file);
    const owners = new Map(existing.map((r) => [r.file, r.owner]));
    if (operation === "/api/sync") {
      tracking = syncCheckout({ repo, user, branch, body, scope, remoteFiles, rows, claim });
    } else if (operation === "/api/lock-paper" || operation === "/api/unlock-paper") {
      const current = db
        .prepare("SELECT owner FROM paper_locks WHERE repo=? AND branch=?")
        .get(repo, branch);
      if (current && current.owner !== user) {
        db.exec("ROLLBACK");
        return {
          status: 409,
          data: {
            error: "Paper locked by " + (labels.get(current.owner) ?? current.owner) + ".",
          },
        };
      }
      if (operation === "/api/lock-paper")
        db.prepare("INSERT OR IGNORE INTO paper_locks VALUES (?,?,?,?)").run(
          repo,
          branch,
          user,
          Date.now(),
        );
      else
        db.prepare("DELETE FROM paper_locks WHERE repo=? AND branch=? AND owner=?").run(
          repo,
          branch,
          user,
        );
    } else if (operation !== "/api/view") {
      if (!files.has(body.file)) throw Error("This file is outside the configured scope.");
      if (owners.has(body.file) && owners.get(body.file) !== user) {
        db.exec("ROLLBACK");
        return {
          status: 409,
          data: {
            error:
              "Locked by " + (labels.get(owners.get(body.file)) ?? owners.get(body.file)) + ".",
          },
        };
      }
      if (operation === "/api/lock") claim(branch, body.file, "manual");
      else {
        db.prepare("DELETE FROM locks WHERE repo=? AND branch=? AND file=? AND owner=?").run(
          repo,
          branch,
          body.file,
          user,
        );
        db.prepare(
          "UPDATE observations SET eligible=0 WHERE repo=? AND branch=? AND file=? AND owner=?",
        ).run(repo, branch, body.file, user);
      }
    }
    const locks = Object.create(null);
    const releases = new Map();
    for (const { file, owner, source, heldSince, releaseAt } of rows()) {
      releases.set(file, Math.max(releases.get(file) ?? 0, releaseAt ?? Infinity));
      if (!fileScope([file], inv).length) continue;
      locks[file] ??= {
        owner,
        manual: false,
        automatic: false,
        heldSince,
      };
      if (labels.has(owner)) locks[file].displayName = labels.get(owner);
      locks[file][source === "manual" ? "manual" : "automatic"] = true;
    }
    for (const [file, deadline] of releases)
      if (locks[file] && Number.isFinite(deadline)) locks[file].releaseAt = deadline;
    const paperLock =
      db
        .prepare("SELECT owner,heldSince FROM paper_locks WHERE repo=? AND branch=?")
        .get(repo, branch) ?? null;
    if (paperLock) paperLock.displayName = labels.get(paperLock.owner) ?? paperLock.owner;
    if (scope.warningAfter > 0) {
      const cutoff = Date.now() - scope.warningAfter * unitMinutes.get(scope.warningUnit) * 60000;
      const unit = scope.warningAfter === 1 ? scope.warningUnit.slice(0, -1) : scope.warningUnit;
      for (const [file, lock] of [
        ...Object.entries(locks),
        ...(paperLock ? [["the paper", paperLock]] : []),
      ]) {
        if (lock.heldSince != null && lock.heldSince <= cutoff)
          lock.ageWarning =
            (lock.displayName ?? lock.owner) +
            " has held " +
            file +
            " on " +
            branch +
            " for at least " +
            scope.warningAfter +
            " " +
            unit +
            ".";
      }
    }
    const knownBranches = db
      .prepare(
        "SELECT branch FROM locks WHERE repo=? UNION SELECT branch FROM paper_locks WHERE repo=?",
      )
      .all(repo, repo)
      .map((r) => r.branch);
    db.exec("COMMIT");
    return {
      status: 200,
      data: {
        repo,
        user,
        displayName: labels.get(user) ?? user,
        timeZone: siteTimeZone(),
        ...inv,
        branch,
        defaultBranch,
        branches: [...new Set([...branches, ...knownBranches, branch])].sort(),
        files: [...new Set([...inv.files, ...Object.keys(locks)])].sort(),
        locks,
        paperLock,
        ...(operation === "/api/sync" ? { tracking } : {}),
      },
    };
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
}
