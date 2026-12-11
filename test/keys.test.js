import { sealRequest } from "../public/password-crypto.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { once } from "node:events";

test("first visitor sets the admin password once and issues lab keys normally", async (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), "better-lock-admin-"));
  process.env.DATA_DIR = dir;
  const { createServer } = await import("../server.js");
  const server = createServer(undefined, async (login) => "@" + login).listen(
    0,
    "127.0.0.1",
  );
  await once(server, "listening");
  t.after(() => {
    server.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const base = "http://127.0.0.1:" + server.address().port;
  const page = await fetch(base);
  assert.equal(page.headers.get("cache-control"), "no-store");
  const html = await page.text();
  assert.doesNotMatch(html, /<button id="(?:manage|account)">/);
  for (const route of ["/repo?user=sample&repo=paper&branch=topic%2Fexample", "/connect"]) {
    assert.equal(await (await fetch(base + route)).text(), html);
  }
  const admin = await fetch(base + "/admin/");
  assert.equal(admin.url, base + "/admin");
  assert.equal(await admin.text(), html);
  const script = html.match(/src="([a-f0-9]{16}-app\.js)"/)[1];
  const js = await fetch(base + "/" + script);
  assert.match(js.headers.get("cache-control"), /immutable/);
  const bytes = Buffer.from(await js.arrayBuffer());
  assert.equal(
    script.slice(0, 16),
    (await import("node:crypto"))
      .createHash("sha256")
      .update(bytes)
      .digest("hex")
      .slice(0, 16),
  );
  async function raw(url, body = {}, token = "") {
    const response = await fetch(
      "http://127.0.0.1:" + server.address().port + "/api/" + url,
      {
        method: "POST",
        headers: { Authorization: "Bearer " + token },
        body: JSON.stringify(body),
      },
    );
    return { status: response.status, data: await response.json() };
  }
  async function post(url, body = {}, token = "") {
    if (
      ["keys/setup", "keys/create", "keys/list", "keys/time-zone", "keys/revoke"].includes(url)
    ) {
      const recipient = (await raw("keys/challenge")).data;
      body = await sealRequest(url.split("/")[1], recipient, body);
    }
    return raw(url, body, token);
  }
  const body = { password: "1234567890", name: "Writer" };
  assert.equal((await post("keys/create", body)).status, 409);
  assert.equal((await raw("keys/setup", body)).status, 400);
  assert.equal(
    (await post("keys/setup", { password: "123456789" })).status,
    400,
  );
  const challenge = (await raw("keys/challenge")).data;
  const envelope = await sealRequest("setup", challenge, body);
  assert.equal(
    (await raw("keys/setup", { ...envelope, ct: "AAAA" })).status,
    400,
  );
  assert.equal((await raw("keys/setup", envelope)).status, 400);
  assert.equal((await post("keys/setup", body)).status, 201);
  assert.equal((await post("keys/setup", body)).status, 403);
  const generated = await post("keys/create", { password: body.password });
  assert.equal(generated.status, 201);
  assert.match(generated.data.token, /^[A-Za-z0-9_-]{43}$/);
  assert.ok(generated.data.name);
  assert.equal((await post("keys/setup", body)).status, 403);
  assert.equal(
    (
      await post("keys/create", {
        ...body,
        password: "wrong password for test",
      })
    ).status,
    403,
  );
  assert.equal(
    (
      await post("keys/create", {
        ...body,
        profile: "https://github.com/group/repo",
      })
    ).status,
    400,
  );
  const created = await post("keys/create", {
    ...body,
    profile: "https://github.com/writer",
  });
  const account = (await post("account", {}, created.data.token)).data;
  assert.equal(account.login, "writer");
  assert.ok(!Object.hasOwn(account, "createdAt"));
  assert.equal(
    (
      await post("keys/create", {
        ...body,
        name: "Second",
        profile: "https://github.com/writer",
      })
    ).status,
    400,
  );
  assert.equal(created.status, 201);
  assert.equal((await post("scopes", {}, created.data.token)).status, 200);
  assert.equal((await post("keys/create", body)).status, 400);
  assert.equal(
    (await post("keys/create", { ...body, name: "Second" })).status,
    201,
  );
  const { db } = await import("../db.js");
  db.prepare(
    "INSERT INTO locks(repo,branch,file,owner,source) VALUES (?,?,?,?,?)",
  ).run("lab/paper", "main", "a", "Writer", "manual");
  db.prepare("INSERT INTO locks(repo,branch,file,owner,source) VALUES (?,?,?,?,?)")
    .run("lab/paper", "main", "a", "Writer", "checkout");
  db.prepare("INSERT INTO paper_locks VALUES (?,?,?,?)").run("lab/paper","main","Writer", Date.now());
  db.prepare("INSERT INTO lock_activity VALUES (?,?)").run("Writer", Date.now()-2*86400000);
  db.prepare("INSERT INTO lock_activity VALUES (?,?)").run("Writer", Date.now()-8*86400000);
  db.prepare("INSERT INTO checkout_baselines VALUES (?,?,?,?)").run("lab/paper","Writer","checkout",Date.now());
  const list = await post("keys/list", body);
  assert.equal(list.data.timeZone, "Europe/Stockholm");
  assert.equal((await raw("keys/time-zone", {timeZone:"UTC"}, created.data.token)).status, 400);
  assert.equal((await post("keys/time-zone", {...body, timeZone:"No/Such_Zone"})).status, 400);
  assert.equal((await post("keys/time-zone", {...body, timeZone:"America/New_York"})).status, 200);
  assert.equal((await post("keys/list", body)).data.timeZone, "America/New_York");
  const key = list.data.keys.find((k) => k.name === "Writer");
  assert.equal(key.login, "writer");
  assert.deepEqual([key.locksDay,key.locksWeek,key.checkoutsWeek],[2,3,1]);
  assert.ok(key.createdAt);
  assert.ok(!JSON.stringify(list.data).includes(created.data.token));
  const revoke = { password: body.password, keyId: key.id };
  assert.equal((await raw("keys/list", {}, created.data.token)).status, 400);
  assert.equal(
    (await post("keys/revoke", { ...revoke, password: "incorrect password" }))
      .status,
    403,
  );
  const revoked = await post("keys/revoke", revoke);
  assert.equal(revoked.status, 200);
  assert.ok(!revoked.data.keys.some((k) => k.id === key.id));
  assert.equal(
    db.prepare("SELECT count(*) AS n FROM locks WHERE owner=?").get("Writer").n,
    0,
  );
  for (const endpoint of ["account", "scopes", "sync"])
    assert.equal((await post(endpoint, {}, created.data.token)).status, 401);
  assert.equal((await post("scopes", {}, generated.data.token)).status, 200);
  const replacement = await post("keys/create", {
    ...body,
    profile: "https://github.com/writer",
  });
  assert.equal(replacement.status, 201);
  assert.equal(replacement.data.keys.find(k => k.name === "Writer").locksWeek, 0);
  await post("keys/revoke", revoke);
  assert.equal((await post("account", {}, replacement.data.token)).status, 200);
});
