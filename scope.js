export function canonicalRepo(input) {
  let s = String(input)
    .trim()
    .replace(/^git@([^/:]+):/i, "https://$1/")
    .replace(/^ssh:\/\/git@ssh\.github\.com:443\//i, "https://github.com/")
    .replace(/^ssh:\/\/(?:git@)?([^/:]+):22\//i, "https://$1/")
    .replace(/^ssh:\/\/(?:git@)?/i, "https://");
  if (!s.includes("://")) s = "https://" + s;
  const u = new URL(s);
  if (
    !["https:", "http:", "git:"].includes(u.protocol) ||
    u.username ||
    u.password
  )
    throw Error("Use a repository URL on an enabled Git host.");
  let parts = u.pathname.replace(/^\/+|\/+$/g, "").split("/");
  if (u.hostname === "github.com" || u.hostname === "bitbucket.org")
    parts = parts.slice(0, 2);
  if (u.hostname === "gitlab.com" && parts.includes("-"))
    parts = parts.slice(0, parts.indexOf("-"));
  parts[parts.length - 1] = parts.at(-1).replace(/\.git$/i, "");
  if (
    parts.length < 2 ||
    parts.some((p) => !/^([\w.-]+)$/.test(p) || p === "." || p === "..")
  )
    throw Error("Include the repository owner and name.");
  if (u.hostname === "github.com") parts = parts.map((p) => p.toLowerCase());
  return [u.host, ...parts].join("/");
}
function folderPath(p) {
  if (
    typeof p !== "string" ||
    !p ||
    p.startsWith("/") ||
    /[\\:\x00-\x1f]/.test(p) ||
    p.split("/").some((s) => !s || s === "." || s === "..")
  )
    throw Error("Use a repository-relative folder.");
  return p;
}
export function fileScope(paths, cfg) {
  if (!cfg || typeof cfg.folder !== "string")
    throw Error("Config needs a folder.");
  const folder = cfg.folder === "." ? "" : folderPath(cfg.folder) + "/";
  const depth = cfg.depth ?? 0;
  if (!Number.isSafeInteger(depth) || depth < 0)
    throw Error("Config depth must be a nonnegative integer.");
  return paths
    .filter(
      (p) =>
        p.startsWith(folder) &&
        p.slice(folder.length).split("/").length === depth + 1,
    )
    .sort();
}
