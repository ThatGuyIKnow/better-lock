import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { makeRecipient, openRequest } from "./public/password-crypto.js";
import { promisify } from "node:util";
import { db, hash, siteTimeZone } from "./db.js";

export function createKey(name) {
  if (typeof name !== "string" || !name.trim() || name.trim().length > 80)
    throw Error("Enter a collaborator name (1–80 characters).");
  const token = randomBytes(32).toString("base64url");
  const result = db
    .prepare(
      "INSERT INTO users(token,name) VALUES (?,?) ON CONFLICT(name) DO NOTHING",
    )
    .run(hash(token), name.trim());
  if (!result.changes) throw Error("That collaborator name already has a key.");
  return token;
}

function listKeys() {
  const now = Date.now();
  const week = now - 7 * 86400000;
  return db
    .prepare(
      `SELECT users.token AS id, name, createdAt, login,
        (SELECT COUNT(*) FROM lock_activity WHERE owner=name AND at>=?) AS locksDay,
        (SELECT COUNT(*) FROM lock_activity WHERE owner=name AND at>=?) AS locksWeek,
        (SELECT COUNT(DISTINCT source) FROM checkout_baselines WHERE owner=name AND lastSync>=?) AS checkoutsWeek
       FROM users JOIN key_profiles ON owner=name
       ORDER BY locksWeek DESC, locksDay DESC, createdAt DESC, name COLLATE NOCASE`,
    )
    .all(now - 86400000, week, week);
}

const derive = promisify(scrypt);
const options = { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 };
const challenges = new Map();
let checking = false;
let attempts = [];
export async function administer(action, body, reply, profileLabel) {
  if (action === "challenge") {
    if (challenges.size >= 128)
      return reply(429, {
        error: "Too many pending admin requests. Retry in a minute.",
      });
    const id = randomBytes(16).toString("base64url");
    challenges.set(id, null);
    try {
      const recipient = await makeRecipient();
      challenges.set(id, recipient.privateKey);
      setTimeout(() => challenges.delete(id), 60000).unref();
      return reply(200, { id, publicKey: recipient.publicKey });
    } catch (e) {
      challenges.delete(id);
      throw e;
    }
  }
  const admin = db
    .prepare("SELECT salt,digest FROM key_admin WHERE id=1")
    .get();
  if (action === "status") return reply(200, { configured: !!admin });
  if (action === "setup" && admin)
    return reply(403, { error: "The admin password is already set." });
  if (action !== "setup" && !admin)
    return reply(409, { error: "Set the admin password first." });
  attempts = attempts.filter((t) => t > Date.now() - 60000);
  if (checking || attempts.length >= 5)
    return reply(429, { error: "Please retry in a minute." });
  checking = true;
  try {
    const privateKey = challenges.get(body?.id);
    if (!privateKey || Object.hasOwn(body, "password"))
      return reply(400, {
        error:
          "An encrypted admin request is required. Retry from Manage keys.",
      });
    challenges.delete(body.id);
    try {
      body = await openRequest(action, privateKey, body);
    } catch {
      return reply(400, { error: "Invalid encrypted admin request." });
    }
    const password = body?.password;
    if (
      typeof password !== "string" ||
      [...password].length < 10 ||
      password.length > 256
    )
      return reply(400, {
        error: "Use an admin password of 10–256 characters.",
      });
    const salt = admin?.salt ?? randomBytes(16);
    const digest = await derive(password, salt, 32, options);
    if (action === "setup") {
      const result = db
        .prepare("INSERT OR IGNORE INTO key_admin VALUES (1,?,?)")
        .run(salt, digest);
      if (!result.changes)
        return reply(409, { error: "The admin password is already set." });
      return reply(201, { configured: true });
    }
    if (!timingSafeEqual(admin.digest, digest)) {
      attempts.push(Date.now());
      return reply(403, { error: "Incorrect admin password." });
    }
    if (action === "list") return reply(200, { keys: listKeys(), timeZone: siteTimeZone() });
    if (action === "time-zone") {
      const zone = typeof body.timeZone === "string" ? body.timeZone.trim() : "";
      if (!zone || zone.length > 128 || /^[+-]/.test(zone))
        return reply(400, { error: "Choose a named time zone such as Europe/Stockholm." });
      let timeZone;
      try {
        timeZone = new Intl.DateTimeFormat("en", { timeZone: zone }).resolvedOptions().timeZone;
      } catch {
        return reply(400, { error: "Unknown time zone. Choose a name such as Europe/Stockholm." });
      }
      db.prepare("UPDATE site_clock SET zone=? WHERE id=1").run(timeZone);
      return reply(200, { timeZone });
    }
    if (action === "revoke") {
      if (typeof body.keyId !== "string" || !/^[a-f0-9]{64}$/.test(body.keyId))
        return reply(400, { error: "Select a valid key." });
      db.exec("BEGIN IMMEDIATE");
      try {
        const owner = db
          .prepare("DELETE FROM users WHERE token=? RETURNING name")
          .get(body.keyId);
        if (owner) {
          db.prepare("DELETE FROM lock_activity WHERE owner=?").run(owner.name);
          db.prepare("DELETE FROM paper_locks WHERE owner=?").run(owner.name);
          db.prepare("DELETE FROM locks WHERE owner=?").run(owner.name);
          db.prepare("DELETE FROM checkout_baselines WHERE owner=?").run(
            owner.name,
          );
          db.prepare("DELETE FROM observations WHERE owner=?").run(owner.name);
          db.prepare("DELETE FROM identities WHERE owner=?").run(owner.name);
          db.prepare("DELETE FROM key_profiles WHERE owner=?").run(owner.name);
        }
        db.exec("COMMIT");
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
      return reply(200, { keys: listKeys() });
    }
    let login, display;
    if (body.profile) {
      const match =
        typeof body.profile === "string" &&
        body.profile
          .trim()
          .match(/^https:\/\/github\.com\/([a-z0-9][a-z0-9-]{0,38})\/?$/i);
      if (!match)
        throw Error(
          "Enter a GitHub profile URL such as https://github.com/octocat.",
        );
      login = match[1];
      display = await profileLabel(login);
    }
    const name =
      body.name == null || body.name === ""
        ? (login ?? "Lab member " + randomBytes(5).toString("hex"))
        : body.name;
    db.exec("BEGIN IMMEDIATE");
    let token;
    try {
      token = createKey(name);
      if (login) {
        const linked = db
          .prepare(
            "UPDATE OR IGNORE key_profiles SET login=?,label=? WHERE owner=?",
          )
          .run(login, display, name.trim());
        if (!linked.changes)
          throw Error("That GitHub profile already belongs to a lab key.");
      }
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
    return reply(201, { token, name: name.trim(), keys: listKeys() });
  } finally {
    checking = false;
  }
}
