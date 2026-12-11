import { db, hash } from "../db.js";
import { inventory } from "../repo.js";

// A laptop can sleep between git push and the helper's next clean report.
export async function confirmRemoteReleases(list = inventory) {
  const groups = db
    .prepare(
      "SELECT DISTINCT repo,branch FROM locks WHERE remoteTarget IS NOT NULL AND releaseAt IS NULL",
    )
    .all();
  for (const { repo, branch } of groups) {
    let remote;
    try {
      remote = await list(repo, branch);
    } catch {
      continue;
    }
    if (!remote.signatures || !remote.branches.includes(branch)) continue;
    const pending = db
      .prepare(
        "SELECT file,owner,source,remoteTarget FROM locks WHERE repo=? AND branch=? AND remoteTarget IS NOT NULL AND releaseAt IS NULL",
      )
      .all(repo, branch);
    db.exec("BEGIN IMMEDIATE");
    try {
      const { cooldown } = db.prepare("SELECT cooldown FROM repositories WHERE repo=?").get(repo);
      for (const row of pending) {
        if ((remote.signatures.get(row.file) ?? hash("deleted")) !== row.remoteTarget) continue;
        db.prepare(
          "UPDATE locks SET releaseAt=?,remoteTarget=NULL WHERE repo=? AND branch=? AND file=? AND source=? AND owner=?",
        ).run(Date.now() + cooldown * 60000, repo, branch, row.file, row.source, row.owner);
        db.prepare(
          "UPDATE observations SET eligible=0 WHERE repo=? AND branch=? AND file=? AND source=? AND owner=? AND signature=?",
        ).run(repo, branch, row.file, row.source, row.owner, row.remoteTarget);
      }
      db.exec("COMMIT");
    } catch (e) {
      db.exec("ROLLBACK");
      throw e;
    }
  }
}
