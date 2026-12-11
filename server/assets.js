import { readFileSync } from "node:fs";
import { hash, siteTimeZone } from "../db.js";

export function createAssetHandler() {
  const readAsset = (name) => readFileSync(new URL("../public/" + name, import.meta.url));
  let html = readAsset("index.html").toString();
  const assets = new Map();
  for (const [name, type] of [
    ["box-keeper.png", "image/png"],
    ["bricolage-wordmark.ttf", "font/ttf"],
    ["bricolage-license.txt", "text/plain"],
    ["favicon.svg", "image/svg+xml"],
    ["password-crypto.js", "text/javascript"],
    ["app.js", "text/javascript"],
    ["style.css", "text/css"],
  ]) {
    const body = readAsset(name);
    const versioned = hash(body).slice(0, 16) + "-" + name;
    html = html.replaceAll('"' + name + '"', '"' + versioned + '"');
    assets.set("/" + versioned, {
      body,
      type,
      cache: "public, max-age=31536000, immutable",
    });
    assets.set("/" + name, { body, type, cache: "no-store" });
  }
  assets.set("/", { body: html, type: "text/html", cache: "no-store" });
  for (const route of ["/admin", "/repo", "/connect"]) assets.set(route, assets.get("/"));
  assets.set("/suggest-quotes", {
    body: readAsset("suggest-quotes.html"),
    type: "text/html",
    cache: "no-store",
  });
  return (req, res, reply) => {
    const path = req.url.split("?")[0];
    if (path === "/admin/") {
      res.writeHead(308, { Location: "../admin" }).end();
      return;
    }
    const asset = assets.get(path);
    if (!asset) return reply(404, { error: "Page not found." });
    res
      .writeHead(200, {
        "Content-Type": asset.type,
        "Cache-Control": asset.cache,
        "Content-Security-Policy": "default-src 'self'; frame-ancestors 'none'; base-uri 'none'",
        "X-Content-Type-Options": "nosniff",
      })
      .end(
        asset === assets.get("/")
          ? asset.body.replace("{{siteTimeZone}}", siteTimeZone())
          : asset.body,
      );
  };
}
