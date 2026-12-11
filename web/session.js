export let token = localStorage.getItem("token") || "";
// Only recent confirmed reads are eligible for an instant paint. Every visit revalidates.
const snapshotLifetime = 10000;
const snapshotStore = "better-lock:recent-results";
let snapshots = new Map();
let snapshotOwner = "";
export let cacheReady = restoreSnapshots(token);
async function restoreSnapshots(credential) {
  snapshots = new Map();
  snapshotOwner = "";
  if (!credential || !globalThis.crypto?.subtle) return;
  try {
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(credential));
    if (credential !== token) return;
    snapshotOwner = Array.from(new Uint8Array(digest), (byte) =>
      byte.toString(16).padStart(2, "0"),
    ).join("");
    const stored = JSON.parse(sessionStorage.getItem(snapshotStore));
    if (stored?.owner === snapshotOwner) {
      for (const [key, entry] of stored.entries) {
        if (entry.expires > Date.now() && entry.expires <= Date.now() + snapshotLifetime)
          snapshots.set(key, entry);
      }
    }
  } catch {
    /* Storage is optional; in-tab navigation still uses memory. */
  }
}
export function snapshot(key) {
  const entry = snapshots.get(key);
  return entry?.expires > Date.now() ? entry.data : null;
}
export function storeSnapshot(key, data) {
  for (const [route, entry] of snapshots) {
    if (entry.expires <= Date.now()) snapshots.delete(route);
  }
  if (data === null) snapshots.delete(key);
  else snapshots.set(key, { data, expires: Date.now() + snapshotLifetime });
  if (snapshotOwner) {
    try {
      sessionStorage.setItem(
        snapshotStore,
        JSON.stringify({ owner: snapshotOwner, entries: [...snapshots] }),
      );
    } catch {
      /* Large views can still be reused in memory. */
    }
  }
}
function clearSnapshots() {
  snapshots.clear();
  snapshotOwner = "";
  sessionStorage.removeItem(snapshotStore);
}
export function saveToken(value) {
  if (value.trim() !== token) {
    clearSnapshots();
    token = value.trim();
    cacheReady = restoreSnapshots(token);
    window.dispatchEvent(new Event("credentialchange"));
  }
  if (token) localStorage.setItem("token", token);
  else localStorage.removeItem("token");
}
export function invalidateSnapshots() {
  snapshots.clear();
  storeSnapshot("my-locks", null);
}
export async function request(action, payload, credential = token) {
  const res = await fetch("api/" + action, {
    method: "POST",
    headers: {
      Authorization: "Bearer " + credential,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
  });
  const data = await res.json();
  if (res.status === 401 && credential && credential === token && !action.startsWith("keys/")) {
    saveToken("");
    window.dispatchEvent(new CustomEvent("credentialexpired", { detail: data.error }));
  }
  if (!res.ok)
    throw Object.assign(Error(data.error), {
      code: data.code,
      repo: data.repo,
      status: res.status,
    });
  return data;
}
