import { db } from "../db.js";
import { fileScope } from "../scope.js";

export const unitMinutes = new Map([
  ["minutes", 1],
  ["hours", 60],
  ["days", 1440],
]);

export function validBranch(name) {
  return (
    typeof name === "string" &&
    name.length > 0 &&
    name.length <= 1024 &&
    !/[\x00-\x20\x7f]/.test(name)
  );
}

export function getScope(repo) {
  return db
    .prepare(
      "SELECT folder,depth,cooldown,nickname,startBranch,warningAfter,warningUnit FROM repositories WHERE repo=?",
    )
    .get(repo);
}

export async function projectSettings({ repo, body, list, lookupUser, denied, reply }) {
  if (body.folder !== undefined || body.depth !== undefined) {
    const scope = { folder: body.folder, depth: body.depth ?? 0 };
    fileScope([], scope);
    const cooldown = body.cooldown ?? getScope(repo)?.cooldown ?? 5;
    if (
      !Number.isSafeInteger(cooldown) ||
      cooldown < 0 ||
      !Number.isSafeInteger(Date.now() + cooldown * 60000)
    )
      throw Error("Enter a nonnegative cooldown in whole minutes.");
    const prior = getScope(repo);
    const warningAfter =
      body.warningAfter === undefined ? (prior?.warningAfter ?? 0) : body.warningAfter;
    const warningUnit =
      body.warningUnit === undefined ? (prior?.warningUnit ?? "minutes") : body.warningUnit;
    if (
      !Number.isSafeInteger(warningAfter) ||
      warningAfter < 0 ||
      !unitMinutes.has(warningUnit) ||
      !Number.isSafeInteger(warningAfter * unitMinutes.get(warningUnit) * 60000)
    )
      throw Error("Choose a whole number of minutes, hours, or days for the lock warning.");
    const nickname = body.nickname === undefined ? (prior?.nickname ?? null) : body.nickname;
    const startBranch =
      body.startBranch === undefined ? (prior?.startBranch ?? null) : body.startBranch;
    if (nickname !== null && (typeof nickname !== "string" || nickname.length > 100))
      throw Error("Use a nickname of up to 100 characters.");
    if (startBranch && !validBranch(startBranch)) throw Error("Enter a valid starting branch.");
    if (startBranch && startBranch !== prior?.startBranch) {
      const result = await list(repo);
      if (!result.branches.includes(startBranch))
        throw Error("Choose a branch on the remote repository.");
      if (!lookupUser()) return denied();
    }
    db.prepare(
      "INSERT INTO repositories(repo,folder,depth,cooldown,nickname,startBranch,warningAfter,warningUnit) VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(repo) DO UPDATE SET folder=excluded.folder,depth=excluded.depth,cooldown=excluded.cooldown,nickname=excluded.nickname,startBranch=excluded.startBranch,warningAfter=excluded.warningAfter,warningUnit=excluded.warningUnit",
    ).run(
      repo,
      scope.folder,
      scope.depth,
      cooldown,
      nickname?.trim() || null,
      startBranch || null,
      warningAfter,
      warningUnit,
    );
  }
  return reply(200, { repo, scope: getScope(repo) ?? null });
}
