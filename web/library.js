import { $ } from "./dom.js";
import { renderLibrary } from "./library-view.js";
import { request, snapshot, storeSnapshot, token } from "./session.js";
export const saved = [
  ...new Map(
    JSON.parse(localStorage.getItem("repos") || "[]").map((entry) => [entry.repo, entry]),
  ).values(),
];
async function refreshSavedNames() {
  if (!token) return;
  const credential = token;
  try {
    const scopes = await request("scopes", {});
    if (credential !== token) return;
    const names = new Map(scopes.map((s) => [s.repo, s.nickname]));
    for (const entry of saved) entry.nickname = names.get(entry.repo) ?? null;
    localStorage.setItem("repos", JSON.stringify(saved));
  } catch {
    /* The locally saved links still work when disconnected. */
  }
}
let ownedRead = null;
export function fetchOwnedLocks() {
  if (ownedRead) return ownedRead;
  const pending = request("my-locks", {})
    .then((locks) => {
      if (ownedRead === pending) storeSnapshot("my-locks", locks);
      return locks;
    })
    .finally(() => {
      if (ownedRead === pending) ownedRead = null;
    });
  ownedRead = pending;
  return pending;
}
let ownedRequest = 0;
let libraryLocks = null;
export async function loadOwnedLocks() {
  const requestId = ++ownedRequest;
  try {
    const locks = await fetchOwnedLocks();
    if (requestId !== ownedRequest || $("repository-library").hidden) return;
    libraryLocks = locks;
    $("locks-status").textContent = "";
    renderLibrary(saved, locks);
  } catch (error) {
    if (requestId !== ownedRequest || $("repository-library").hidden) return;
    $("locks-status").textContent = libraryLocks
      ? "Could not refresh locks. Showing the last result. " + error.message
      : error.message;
    renderLibrary(saved, libraryLocks);
  }
}

export function invalidateOwnedLocks() {
  ownedRead = null;
  ownedRequest++;
  storeSnapshot("my-locks", null);
}
window.addEventListener("credentialchange", () => {
  invalidateOwnedLocks();
  libraryLocks = null;
  $("saved").replaceChildren();
});
export async function openLibrary() {
  const credential = token;
  $("saved").replaceChildren();
  libraryLocks = snapshot("my-locks");
  $("locks-status").textContent = "";
  renderLibrary(saved, libraryLocks);
  await Promise.all([refreshSavedNames(), loadOwnedLocks()]);
  if (credential === token && !$("repository-library").hidden) renderLibrary(saved, libraryLocks);
}
