import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { createHash } from "node:crypto";
import path from "node:path";

export const dir = path.resolve(process.env.DATA_DIR || "data");
mkdirSync(dir, { recursive: true, mode: 0o700 });
export const hash = (value) => createHash("sha256").update(value).digest("hex");
export const db = new DatabaseSync(path.join(dir, "locks.sqlite"));
db.exec(`PRAGMA journal_mode=WAL;
  PRAGMA busy_timeout=5000;
  CREATE TABLE IF NOT EXISTS key_admin (id INTEGER PRIMARY KEY CHECK(id=1),salt BLOB NOT NULL,digest BLOB NOT NULL);
  CREATE TABLE IF NOT EXISTS site_clock (id INTEGER PRIMARY KEY CHECK(id=1), zone TEXT NOT NULL);
  INSERT OR IGNORE INTO site_clock VALUES (1,'Europe/Stockholm');
  CREATE TABLE IF NOT EXISTS users (token TEXT PRIMARY KEY, name TEXT UNIQUE NOT NULL);
  CREATE TABLE IF NOT EXISTS key_profiles(owner TEXT PRIMARY KEY, createdAt INTEGER, login TEXT COLLATE NOCASE UNIQUE, label TEXT);
  CREATE TRIGGER IF NOT EXISTS key_issued AFTER INSERT ON users BEGIN
    INSERT INTO key_profiles(owner,createdAt) VALUES (NEW.name,CAST(unixepoch('subsec')*1000 AS INTEGER));
  END;
  INSERT OR IGNORE INTO key_profiles(owner) SELECT name FROM users;
  CREATE TABLE IF NOT EXISTS repositories (repo TEXT PRIMARY KEY, folder TEXT NOT NULL, depth INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS identities (repo TEXT, owner TEXT, login TEXT COLLATE NOCASE NOT NULL, label TEXT NOT NULL, PRIMARY KEY(repo,owner), UNIQUE(repo,login));
  BEGIN IMMEDIATE;`);
try {
  const legacy = db.prepare("PRAGMA table_info(locks)").all();
  const migrate = legacy.length && !legacy.some((c) => c.name === "branch");
  if (migrate) db.exec("ALTER TABLE locks RENAME TO old_locks");
  db.exec(
    "CREATE TABLE IF NOT EXISTS locks (repo TEXT, branch TEXT NOT NULL, file TEXT, owner TEXT, source TEXT, PRIMARY KEY(repo,branch,file,source))",
  );
  if (migrate)
    db.exec(
      "INSERT INTO locks SELECT repo,'',file,owner,source FROM old_locks; DROP TABLE old_locks",
    );
  if (
    !db
      .prepare("PRAGMA table_info(locks)")
      .all()
      .some((c) => c.name === "heldSince")
  )
    db.exec("ALTER TABLE locks ADD COLUMN heldSince INTEGER");
  if (
    !db
      .prepare("PRAGMA table_info(locks)")
      .all()
      .some((c) => c.name === "releaseAt")
  )
    db.exec("ALTER TABLE locks ADD COLUMN releaseAt INTEGER");
  if (
    !db
      .prepare("PRAGMA table_info(repositories)")
      .all()
      .some((c) => c.name === "cooldown")
  )
    db.exec(
      "ALTER TABLE repositories ADD COLUMN cooldown INTEGER NOT NULL DEFAULT 5",
    );
  if (
    !db
      .prepare("PRAGMA table_info(repositories)")
      .all()
      .some((c) => c.name === "warningAfter")
  ) {
    db.exec(
      "ALTER TABLE repositories ADD COLUMN warningAfter INTEGER NOT NULL DEFAULT 0; ALTER TABLE repositories ADD COLUMN warningUnit TEXT NOT NULL DEFAULT 'minutes'",
    );
  }
  for (const column of ["nickname", "startBranch"]) {
    if (
      !db
        .prepare("PRAGMA table_info(repositories)")
        .all()
        .some((c) => c.name === column)
    )
      db.exec("ALTER TABLE repositories ADD COLUMN " + column + " TEXT");
  }
  if (
    !db
      .prepare("PRAGMA table_info(locks)")
      .all()
      .some((c) => c.name === "remoteTarget")
  )
    db.exec("ALTER TABLE locks ADD COLUMN remoteTarget TEXT");
  db.exec(`CREATE TABLE IF NOT EXISTS checkout_baselines (repo TEXT,owner TEXT,source TEXT,PRIMARY KEY(repo,owner,source));
    CREATE TABLE IF NOT EXISTS paper_locks (repo TEXT NOT NULL, branch TEXT NOT NULL, owner TEXT NOT NULL, heldSince INTEGER NOT NULL, PRIMARY KEY(repo,branch));
    CREATE TABLE IF NOT EXISTS observations (repo TEXT,owner TEXT,source TEXT,branch TEXT,file TEXT,signature TEXT,eligible INTEGER,
    PRIMARY KEY(repo,owner,source,branch,file));
    CREATE INDEX IF NOT EXISTS pending_release ON locks(releaseAt) WHERE releaseAt IS NOT NULL;`);
  if (!db.prepare("PRAGMA table_info(checkout_baselines)").all().some(c => c.name === "lastSync"))
    db.exec("ALTER TABLE checkout_baselines ADD COLUMN lastSync INTEGER");
  db.exec(`CREATE TABLE IF NOT EXISTS lock_activity(owner TEXT NOT NULL, at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS activity_by_key ON lock_activity(owner,at);
    CREATE INDEX IF NOT EXISTS activity_by_time ON lock_activity(at);
    CREATE TRIGGER IF NOT EXISTS record_section_lock AFTER INSERT ON locks
    WHEN NOT EXISTS (SELECT 1 FROM locks WHERE repo=NEW.repo AND branch=NEW.branch
      AND file=NEW.file AND owner=NEW.owner AND source<>NEW.source)
    BEGIN
      INSERT INTO lock_activity VALUES (NEW.owner, CAST(unixepoch('subsec')*1000 AS INTEGER));
    END;
    CREATE TRIGGER IF NOT EXISTS record_paper_lock AFTER INSERT ON paper_locks
    BEGIN
      INSERT INTO lock_activity VALUES (NEW.owner, CAST(unixepoch('subsec')*1000 AS INTEGER));
    END;`);
  db.exec("COMMIT");
} catch (error) {
  db.exec("ROLLBACK");
  throw error;
}
export function siteTimeZone() {
  return db.prepare("SELECT zone FROM site_clock WHERE id=1").get().zone;
}
