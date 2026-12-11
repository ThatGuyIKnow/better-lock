import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";

async function github(pathname) {
  const netrc = await readFile(path.join(homedir(), ".netrc"), "utf8").catch(
    (e) => {
      if (e.code === "ENOENT") return "";
      throw e;
    },
  );
  const entry = netrc
    .split(/(?:^|\s)machine\s+/)
    .slice(1)
    .find((s) => /^github\.com\s/i.test(s));
  const token = entry?.match(/\bpassword\s+(\S+)/)?.[1];
  const headers = {
    "User-Agent": "Better-Lock",
    Accept: "application/vnd.github+json",
  };
  if (token) headers.Authorization = "Bearer " + token;
  const response = await fetch("https://api.github.com" + pathname, {
    headers,
    redirect: "error",
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok)
    throw Error(
      "GitHub could not load collaborator information (HTTP " +
        response.status +
        ").",
    );
  return response.json();
}
export async function profileLabel(login) {
  const profile = await github("/users/" + encodeURIComponent(login));
  return profile.name?.trim()
    ? profile.name.trim() + " (@" + login + ")"
    : "@" + login;
}
