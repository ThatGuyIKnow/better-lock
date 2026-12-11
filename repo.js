import { canonicalRepo } from "./scope.js";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { dir, hash } from "./db.js";
const exec = promisify(execFile);
const allowed = (process.env.GIT_HOSTS || "github.com,gitlab.com,bitbucket.org")
  .split(",")
  .map((s) => s.trim().toLowerCase());
export function repoId(input) {
  const repo = canonicalRepo(input);
  if (!allowed.includes(repo.split("/")[0]))
    throw Error("Use a repository URL on an enabled Git host.");
  return repo;
}
const cache = new Map(),
  pending = new Map();
async function cached(key, load) {
  if (cache.get(key)?.until > Date.now()) return cache.get(key).value;
  if (!pending.has(key))
    pending.set(
      key,
      load()
        .then((value) => {
          cache.set(key, { value, until: Date.now() + 60000 });
          return value;
        })
        .finally(() => pending.delete(key)),
    );
  return pending.get(key);
}
export async function inventory(repo, requested) {
  const cwd = path.join(dir, "repos", hash(repo));
  const git = async (...args) =>
    (
      await exec("git", ["-c", "http.followRedirects=false", ...args], {
        cwd,
        timeout: 60000,
        maxBuffer: 16 * 1024 * 1024,
        env: {
          ...process.env,
          GIT_TERMINAL_PROMPT: "0",
          GIT_ALLOW_PROTOCOL: "https",
        },
      })
    ).stdout;
  const url = "https://" + repo + ".git";
  try {
    const { heads, defaultBranch } = await cached(repo, async () => {
      await mkdir(cwd, { recursive: true });
      await git("init", "--bare", "--quiet");
      const refs = await git(
        "ls-remote",
        "--symref",
        url,
        "HEAD",
        "refs/heads/*",
      );
      const defaultBranch = refs.match(/^ref: refs\/heads\/(.+)\tHEAD$/m)?.[1];
      if (!defaultBranch) throw Error("Missing default branch");
      const heads = new Map();
      for (const [, oid, name] of refs.matchAll(
        /^([a-f0-9]+)\trefs\/heads\/(.+)$/gm,
      ))
        heads.set(name, oid);
      return { defaultBranch, heads };
    });
    const branch = requested ?? defaultBranch;
    const oid = heads.get(branch);
    const entries = oid
      ? await cached(repo + "@" + oid, async () => {
          const list = () => git("ls-tree", "-rz", oid);
          let tree;
          try {
            tree = await list();
          } catch {
            await git(
              "fetch",
              "--quiet",
              "--no-write-fetch-head",
              "--no-tags",
              "--depth=1",
              url,
              oid,
            );
            tree = await list();
          }
          return new Map(
            tree
              .split("\0")
              .filter((s) => /^100(?:644|755) blob /.test(s))
              .map((line) => {
                const sep = line.indexOf("\t");
                const [mode, , oid] = line.slice(0, sep).split(" ");
                return [line.slice(sep + 1), hash(mode + ":" + oid)];
              }),
          );
        })
      : new Map();
    return {
      branch,
      defaultBranch,
      branches: [...heads.keys()],
      signatures: entries,
      files: [...entries.keys()],
    };
  } catch {
    throw Error(
      "Could not read repository branches. Check the URL and server Git credentials.",
    );
  }
}
