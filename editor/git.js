import { fileScope } from "../scope.js";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { readFile, lstat, readlink } from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";

const exec = promisify(execFile);
export async function git(cwd, ...args) {
  return (
    await exec("git", args, {
      cwd,
      timeout: 15000,
      maxBuffer: 16 * 1024 * 1024,
    })
  ).stdout;
}
const names = (output) => output.split("\0").filter(Boolean);
async function workingFiles(root) {
  const all = new Set(names(await git(root, "ls-files", "--others", "--exclude-standard", "-z")));
  const add = (output) => names(output).forEach((f) => all.add(f));
  add(await git(root, "diff", "--no-ext-diff", "--no-renames", "--name-only", "-z"));
  add(await git(root, "diff", "--cached", "--no-ext-diff", "--no-renames", "--name-only", "-z"));
  return [...all];
}
async function committedFiles(root, oid, exclude) {
  const commits = (await git(root, "rev-list", oid, ...exclude))
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (commits.length) {
    const result = await new Promise((resolve, reject) => {
      const child = execFile(
        "git",
        [
          "diff-tree",
          "--stdin",
          "--root",
          "-m",
          "-r",
          "--no-commit-id",
          "--no-renames",
          "--name-only",
          "-z",
        ],
        { cwd: root, timeout: 15000, maxBuffer: 16 * 1024 * 1024 },
        (err, out) => (err ? reject(err) : resolve(out)),
      );
      child.stdin.on("error", () => {});
      child.stdin.end(commits.join("\n") + "\n");
    });
    return names(result);
  }
  return [];
}
async function currentBranch(root) {
  try {
    return (await git(root, "symbolic-ref", "--quiet", "HEAD")).trim().slice("refs/heads/".length);
  } catch (e) {
    if (e.code === 1) return null;
    throw e;
  }
}
export async function branchChanges(root, remote, scope) {
  const branch = await currentBranch(root);
  const local = (
    await git(
      root,
      "for-each-ref",
      "--format=%(refname) %(objectname)",
      "refs/heads",
      "refs/remotes/" + remote,
    )
  )
    .trim()
    .split("\n");
  const refs = new Map(local.map((line) => line.split(" ")));
  const byBranch = new Map();
  const working = new Set(branch ? await workingFiles(root) : []);
  if (branch) byBranch.set(branch, new Set(working));
  for (const [ref, oid] of refs) {
    if (!ref.startsWith("refs/heads/")) continue;
    const name = ref.slice("refs/heads/".length);
    const upstream = refs.get("refs/remotes/" + remote + "/" + name);
    if (oid === upstream) continue;
    const files = await committedFiles(
      root,
      oid,
      upstream ? ["^" + upstream] : ["--not", "--remotes=" + remote],
    );
    if (files.length) byBranch.set(name, new Set([...(byBranch.get(name) ?? []), ...files]));
  }
  const changes = [];
  for (const [name, paths] of byBranch) {
    const files = scope ? fileScope([...paths], scope) : [...paths];
    if (!scope || !files.length) {
      changes.push({ branch: name, files });
      continue;
    }
    const tip = refs.get("refs/heads/" + name);
    const tree = new Map();
    if (tip)
      for (const entry of names(await git(root, "ls-tree", "-rz", tip))) {
        const split = entry.indexOf("\t");
        tree.set(entry.slice(split + 1), entry.slice(0, split).split(" "));
      }
    const signatures = Object.create(null);
    const index = new Map();
    if (name === branch && files.some((f) => working.has(f))) {
      for (const entry of names(await git(root, "ls-files", "--stage", "-z"))) {
        const split = entry.indexOf("\t");
        index.set(entry.slice(split + 1), entry.slice(0, split).split(" ").slice(0, 2).join(":"));
      }
    }
    for (const file of files) {
      const entry = tree.get(file);
      const head = entry ? entry[0] + ":" + entry[2] : "deleted";
      let state = head;
      if (name === branch && working.has(file)) {
        const filename = path.join(root, file);
        const stat = await lstat(filename).catch((e) => {
          if (e.code !== "ENOENT" && e.code !== "ENOTDIR") throw e;
          return null;
        });
        if (!stat) state = "deleted";
        else if (stat.isFile() || stat.isSymbolicLink()) {
          const content = stat.isSymbolicLink()
            ? await readlink(filename, { encoding: "buffer" })
            : await readFile(filename);
          const mode = stat.isSymbolicLink() ? "120000" : stat.mode & 0o111 ? "100755" : "100644";
          const oid = createHash((tip?.length ?? 40) === 64 ? "sha256" : "sha1")
            .update("blob " + content.length + "\0")
            .update(content)
            .digest("hex");
          state = mode + ":" + oid;
        }
        const staged = index.get(file) ?? "deleted";
        if (staged !== head && staged !== state) state += ":" + staged;
      }
      signatures[file] = createHash("sha256").update(state).digest("hex");
    }
    changes.push({ branch: name, files, signatures });
  }
  if (branch !== (await currentBranch(root))) throw Error("Branch changed during sync; retrying.");
  return {
    branch,
    changes,
  };
}
