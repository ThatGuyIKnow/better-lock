import { profileLabel } from "./github.js";
import { administer } from "./keys.js";
import http from "node:http";
import { db, hash } from "./db.js";
import { repoId, inventory } from "./repo.js";
import { createAssetHandler } from "./server/assets.js";
import { confirmRemoteReleases } from "./server/releases.js";
import { getScope, projectSettings, validBranch } from "./server/settings.js";
import { applyLocks } from "./server/locks.js";
export { confirmRemoteReleases };

export function createServer(list = inventory, label = profileLabel) {
  const serveAsset = createAssetHandler();
  const server = http.createServer(async (req, res) => {
    const reply = (status, data) =>
      res
        .writeHead(status, {
          "Content-Type": "application/json",
          "Cache-Control": "no-store",
        })
        .end(JSON.stringify(data));
    try {
      if (req.method === "GET") return serveAsset(req, res, reply);
      if (
        req.method !== "POST" ||
        ![
          "/api/keys/challenge",
          "/api/keys/status",
          "/api/keys/setup",
          "/api/keys/create",
          "/api/keys/list",
          "/api/keys/time-zone",
          "/api/keys/revoke",
          "/api/account",
          "/api/my-locks",
          "/api/scopes",
          "/api/settings",
          "/api/view",
          "/api/lock",
          "/api/unlock",
          "/api/lock-paper",
          "/api/unlock-paper",
          "/api/sync",
          "/api/editor-sync",
        ].includes(req.url)
      )
        return reply(404, { error: "Unknown operation." });
      const token = (req.headers.authorization || "").match(/^Bearer ([A-Za-z0-9_-]+)$/)?.[1];
      const lookupUser = () =>
        token && db.prepare("SELECT name FROM users WHERE token=?").get(hash(token))?.name;
      const denied = () => reply(401, { error: "Enter a valid collaborator key to connect." });
      const keyAdmin = req.url.startsWith("/api/keys/");
      if (!keyAdmin && !lookupUser())
        return reply(401, { error: "Enter your collaborator key to connect." });
      let body = "",
        bytes = 0;
      req.setEncoding("utf8");
      for await (const chunk of req) {
        bytes += Buffer.byteLength(chunk);
        if (bytes > (keyAdmin ? 8192 : 1024 * 1024))
          return reply(413, { error: "Request too large." });
        body += chunk;
      }
      const b = JSON.parse(body);
      if (keyAdmin) return await administer(req.url.split("/").pop(), b, reply, label);
      const user = lookupUser();
      if (!user) return denied();
      if (req.url === "/api/account") {
        if (b.login !== undefined)
          return reply(403, {
            error: "The operator assigns the GitHub profile when creating the key.",
          });
        return reply(
          200,
          db.prepare("SELECT owner,login,label FROM key_profiles WHERE owner=?").get(user),
        );
      }
      if (req.url === "/api/my-locks") {
        const locks = db
          .prepare(
            `
          WITH owned AS (
            SELECT repo, branch, file, MIN(heldSince) AS heldSince,
                   MAX(source='manual') AS manual, MAX(source<>'manual') AS automatic
            FROM locks WHERE owner=? AND (releaseAt IS NULL OR releaseAt>?)
            GROUP BY repo, branch, file
            UNION ALL
            SELECT repo, branch, NULL, heldSince, 1, 0 FROM paper_locks WHERE owner=?
          )
          SELECT owned.*, repositories.nickname FROM owned
          LEFT JOIN repositories USING(repo)
          ORDER BY repo, branch, file
        `,
          )
          .all(user, Date.now(), user);
        return reply(200, locks);
      }
      if (req.url === "/api/scopes")
        return reply(200, db.prepare("SELECT repo,folder,depth,nickname FROM repositories").all());
      const repo = repoId(b.repo);
      if (req.url === "/api/settings")
        return await projectSettings({ repo, body: b, list, lookupUser, denied, reply });
      if (!getScope(repo))
        return reply(404, {
          code: "scope_missing",
          repo,
          error: "Set the folder and depth for this repository first.",
        });
      if ((req.url !== "/api/view" || b.branch !== undefined) && !validBranch(b.branch))
        throw Error("Select a branch before accessing its locks.");
      const inventory = await list(repo, b.branch ?? getScope(repo).startBranch ?? undefined);
      if (!lookupUser()) return denied();
      const scope = getScope(repo);
      const operation = req.url === "/api/editor-sync" ? "/api/sync" : req.url;
      if (
        operation === "/api/sync" &&
        (b.scope?.folder !== scope.folder || b.scope?.depth !== scope.depth)
      )
        return reply(409, {
          error: "Repository settings changed. Sync again.",
        });
      const { status, data } = applyLocks({
        operation,
        body: b,
        repo,
        user,
        scope,
        inventory,
      });
      return reply(status, data);
    } catch (e) {
      return reply(400, { error: e.message });
    }
  });
  let checkingRemote = false;
  const timer = setInterval(async () => {
    db.prepare("DELETE FROM lock_activity WHERE at<?").run(Date.now() - 7 * 86400000);
    db.prepare("DELETE FROM locks WHERE releaseAt<=?").run(Date.now());
    if (checkingRemote) return;
    checkingRemote = true;
    try {
      await confirmRemoteReleases(list);
    } catch (error) {
      console.error("Could not check pending lock releases:", error.message);
    } finally {
      checkingRemote = false;
    }
  }, 15000);
  timer.unref();
  server.once("close", () => clearInterval(timer));
  return server;
}

if (import.meta.main || process.argv[1] === new URL(import.meta.url).pathname) {
  const host = process.env.HOST || "127.0.0.1",
    port = Number(process.env.PORT || 3000);
  createServer().listen(port, host, () =>
    console.log("Better Lock listening on http://" + host + ":" + port),
  );
}
