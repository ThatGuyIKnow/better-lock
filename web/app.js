import { $ } from "./dom.js";
import { projectRoute, navigate } from "./routes.js";
import { updateDailyQuote } from "./daily-quote.js";
import * as admin from "./admin.js";
import { request, cacheReady, saveToken, token } from "./session.js";
import { openLibrary, loadOwnedLocks } from "./library.js";
import { open, connect, update } from "./workspace.js";

let routeVersion = 0;
updateDailyQuote();
window.addEventListener("credentialexpired", (event) => {
  connect();
  promptForKey(event.detail);
});
async function rememberKey(value) {
  const credential = value.trim() || token;
  const account = await request("account", {}, credential);
  saveToken(credential);
  return account;
}
function promptForKey(message = "") {
  $("account-error").textContent = message;
  if (!$("dialog").open) $("dialog").showModal();
}
$("dialog").oncancel = (event) => event.preventDefault();
$("credentials").onsubmit = async (e) => {
  e.preventDefault();
  const f = $("credentials");
  try {
    await rememberKey(f.elements.token.value);
    f.reset();
    $("dialog").close();
    renderRoute();
  } catch (error) {
    $("account-error").textContent = error.message;
  }
};
setInterval(() => {
  if (!document.hidden) updateDailyQuote();
  if (!document.hidden && token && !$("repository-library").hidden) loadOwnedLocks();
  if (!document.hidden && !$("workspace").hidden && !$("board").hidden && !$("board").inert)
    update();
}, 5000);
window.addEventListener("storage", (event) => {
  if (
    (event.key === "token" || event.key === null) &&
    (localStorage.getItem("token") || "") !== token
  )
    location.reload();
});
window.addEventListener("focus", () => {
  if (token && !$("repository-library").hidden) loadOwnedLocks();
  if (!$("board").hidden && !$("workspace").hidden && !$("board").inert) update();
});
async function acceptInvite() {
  const credential = new URLSearchParams(location.hash.slice(1)).get("key");
  if (credential === null) return;
  history.replaceState(null, "", location.pathname + location.search);
  try {
    if (!/^[A-Za-z0-9_-]{43}$/.test(credential)) throw Error("Invalid sign-in link.");
    const account = await request("account", {}, credential);
    if (
      token &&
      token !== credential &&
      !window.confirm("Switch the saved lab key to " + (account.label ?? account.owner) + "?")
    )
      return;
    saveToken(credential);
    return "Signed in as " + (account.label ?? account.owner) + ".";
  } catch (e) {
    $("account-error").textContent = e.message;
    return e.message;
  }
}

async function renderRoute() {
  const version = ++routeVersion;
  if (location.hash === "#keys") {
    location.replace(new URL("admin", location.href));
    return;
  }
  const legacy = new URLSearchParams(location.hash.slice(1));
  if (legacy.get("repo")) {
    history.replaceState(
      null,
      "",
      projectRoute(
        { repo: legacy.get("repo"), branch: legacy.get("branch") },
        legacy.get("page") === "settings",
      ),
    );
  } else if (["#repositories", "#my-locks"].includes(location.hash)) {
    history.replaceState(null, "", "./");
  }
  const managing = location.pathname.endsWith("/admin");
  const library = location.pathname.endsWith("/");
  const params = new URLSearchParams(location.search);
  const project = location.pathname.endsWith("/repo") && params.get("user") && params.get("repo");
  $("repository-library").hidden = !library;
  $("workspace").hidden = managing || library;
  $("menu-link").hidden = !project;
  $("key-management").hidden = !managing;
  admin.reset();
  if (!managing && !token) {
    promptForKey($("account-error").textContent);
    return;
  }
  await cacheReady;
  if (version !== routeVersion) return;
  if (library) {
    connect();
    await openLibrary();
    return;
  }
  if (!managing) {
    if (project) {
      open(
        {
          repo: [params.get("host") || "github.com", params.get("user"), params.get("repo")].join(
            "/",
          ),
          branch: params.get("branch") || undefined,
        },
        params.get("page") === "settings",
      );
    } else connect();
    return;
  }
  connect();
  await admin.open();
}
document.addEventListener("click", (event) => {
  const link = event.target.closest(".brand, #menu-link, #saved a");
  if (
    !link ||
    event.defaultPrevented ||
    event.button ||
    event.metaKey ||
    event.ctrlKey ||
    event.shiftKey ||
    event.altKey
  )
    return;
  event.preventDefault();
  navigate(link.href);
});
window.addEventListener("popstate", renderRoute);
if (new URLSearchParams(location.hash.slice(1)).has("key")) {
  acceptInvite().then((message) => {
    renderRoute();
    if (message) $("status").textContent = message;
  });
} else renderRoute();
