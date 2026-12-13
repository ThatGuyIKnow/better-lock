// web/dom.js
var $ = (id) => document.getElementById(id);
function el(tag, text) {
  const node = document.createElement(tag);
  node.textContent = text;
  return node;
}
function age(timestamp) {
  if (timestamp == null) return "age unknown";
  const seconds = Math.max(0, Math.floor((Date.now() - timestamp) / 1e3));
  for (const [unit, size] of [
    ["year", 31536e3],
    ["day", 86400],
    ["hour", 3600],
    ["minute", 60]
  ]) {
    const n = Math.floor(seconds / size);
    if (n) return n + " " + unit + (n === 1 ? "" : "s");
  }
  return seconds + " second" + (seconds === 1 ? "" : "s");
}

// web/routes.js
function projectRoute(entry, edit = false) {
  const [host, user, ...name] = entry.repo.split("/");
  const params = new URLSearchParams({ user, repo: name.join("/") });
  if (host !== "github.com") params.set("host", host);
  if (entry.branch) params.set("branch", entry.branch);
  if (edit) params.set("page", "settings");
  return "./repo?" + params.toString();
}
function navigate(url) {
  history.pushState(null, "", url);
  window.dispatchEvent(new PopStateEvent("popstate"));
}

// web/daily-quote.js
var strunk = "https://www.gutenberg.org/files/37134/37134-h/37134-h.htm";
var franklin = "https://www.gutenberg.org/files/43855/43855-h/43855-h.htm";
var quotes = [
  ["Omit needless words.", "William Strunk Jr.", strunk + "#Rule_13"],
  ["Use the active voice.", "William Strunk Jr.", strunk + "#Rule_10"],
  ["Put statements in positive form.", "William Strunk Jr.", strunk + "#Rule_11"],
  ["Keep related words together.", "William Strunk Jr.", strunk + "#Rule_16"],
  ["Vigorous writing is concise.", "William Strunk Jr.", strunk + "#Rule_13"],
  ["Lost time is never found again.", "Poor Richard", franklin],
  ["Many a little makes a mickle.", "Poor Richard", franklin + "#Page_23"],
  ["A small leak will sink a great ship.", "Poor Richard", franklin + "#Page_23"]
];
var quoteCalendar = new Intl.DateTimeFormat("sv-SE", {
  timeZone: $("keeper-panel").dataset.zone,
  year: "numeric",
  month: "2-digit",
  day: "2-digit"
});
var lastQuoteDate;
function updateDailyQuote() {
  const date = quoteCalendar.format(/* @__PURE__ */ new Date());
  if (date === lastQuoteDate) return;
  lastQuoteDate = date;
  const day = Date.parse(date + "T00:00:00Z") / 864e5;
  const order = quotes.slice();
  let seed = Math.floor(day / order.length) + 1;
  for (let i = order.length - 1; i > 0; i--) {
    seed = Math.imul(seed, 1664525) + 1013904223 >>> 0;
    const j = Math.floor(seed / 4294967296 * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  const [line, author, source] = order[day % order.length];
  $("daily-quote").textContent = "\u201C" + line + "\u201D";
  $("quote-source").textContent = author;
  $("quote-source").href = source;
}

// web/session.js
var token = localStorage.getItem("token") || "";
var snapshotLifetime = 1e4;
var snapshotStore = "better-lock:recent-results";
var snapshots = /* @__PURE__ */ new Map();
var snapshotOwner = "";
var cacheReady = restoreSnapshots(token);
async function restoreSnapshots(credential) {
  snapshots = /* @__PURE__ */ new Map();
  snapshotOwner = "";
  if (!credential || !globalThis.crypto?.subtle) return;
  try {
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(credential));
    if (credential !== token) return;
    snapshotOwner = Array.from(
      new Uint8Array(digest),
      (byte) => byte.toString(16).padStart(2, "0")
    ).join("");
    const stored = JSON.parse(sessionStorage.getItem(snapshotStore));
    if (stored?.owner === snapshotOwner) {
      for (const [key, entry] of stored.entries) {
        if (entry.expires > Date.now() && entry.expires <= Date.now() + snapshotLifetime)
          snapshots.set(key, entry);
      }
    }
  } catch {
  }
}
function snapshot(key) {
  const entry = snapshots.get(key);
  return entry?.expires > Date.now() ? entry.data : null;
}
function storeSnapshot(key, data) {
  for (const [route, entry] of snapshots) {
    if (entry.expires <= Date.now()) snapshots.delete(route);
  }
  if (data === null) snapshots.delete(key);
  else snapshots.set(key, { data, expires: Date.now() + snapshotLifetime });
  if (snapshotOwner) {
    try {
      sessionStorage.setItem(
        snapshotStore,
        JSON.stringify({ owner: snapshotOwner, entries: [...snapshots] })
      );
    } catch {
    }
  }
}
function clearSnapshots() {
  snapshots.clear();
  snapshotOwner = "";
  sessionStorage.removeItem(snapshotStore);
}
function saveToken(value) {
  if (value.trim() !== token) {
    clearSnapshots();
    token = value.trim();
    cacheReady = restoreSnapshots(token);
    window.dispatchEvent(new Event("credentialchange"));
  }
  if (token) localStorage.setItem("token", token);
  else localStorage.removeItem("token");
}
function invalidateSnapshots() {
  snapshots.clear();
  storeSnapshot("my-locks", null);
}
async function request(action, payload, credential = token) {
  const res = await fetch("api/" + action, {
    method: "POST",
    headers: {
      Authorization: "Bearer " + credential,
      "Content-Type": "application/json"
    },
    body: JSON.stringify(payload)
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
      status: res.status
    });
  return data;
}

// web/admin.js
async function protectedAdminRequest(action, body) {
  const script = document.querySelector("script[data-password-module]");
  const { sealRequest } = await import(new URL(script.dataset.passwordModule, document.baseURI));
  const recipient = await request("keys/challenge", {}, "");
  return request("keys/" + action, await sealRequest(action, recipient, body), "");
}
var loginForm = $("keyform");
var issueForm = $("issue-form");
var adminPassword = "";
var issuedName = "";
var managerVersion = 0;
function clearIssued() {
  issuedName = "";
  $("issued").value = "";
  $("invite-link").value = "";
  $("result-label").hidden = true;
}
function reset() {
  managerVersion++;
  adminPassword = "";
  clearIssued();
  loginForm.reset();
  issueForm.reset();
  loginForm.hidden = false;
  $("key-tools").hidden = true;
  $("key-tools").disabled = false;
  $("key-list").replaceChildren();
  $("key-status").textContent = "";
}
async function open() {
  const version = managerVersion;
  $("unlock-manager").disabled = true;
  try {
    const { configured } = await request("keys/status", {}, "");
    if (version !== managerVersion) return;
    $("confirm-label").hidden = configured;
    loginForm.elements.confirm.required = !configured;
    loginForm.elements.password.autocomplete = configured ? "current-password" : "new-password";
    $("unlock-manager").textContent = configured ? "View keys" : "Set admin password";
    $("unlock-manager").disabled = false;
    loginForm.elements.password.focus();
  } catch (error) {
    if (version === managerVersion) $("key-status").textContent = error.message;
  }
}
function renderKeys(keys) {
  $("no-keys").hidden = keys.length > 0;
  $("key-list").replaceChildren(
    ...keys.map((key) => {
      const row = el("li", ""), details = el("div", "");
      const issued = key.createdAt == null ? "Issue date unknown" : "Issued " + age(key.createdAt) + " ago";
      details.append(
        el("strong", key.name),
        el("small", [key.login && "@" + key.login, issued].filter(Boolean).join(" \xB7 "))
      );
      const revoke = el("button", "Revoke");
      details.append(
        el("br", ""),
        el(
          "small",
          "New locks: " + key.locksDay + " in 24 hours \xB7 " + key.locksWeek + " in 7 days \xB7 Active plugin checkouts in 7 days: " + key.checkoutsWeek
        )
      );
      revoke.setAttribute("aria-label", "Revoke key for " + key.name);
      revoke.onclick = () => {
        if (!window.confirm(
          "Revoke the key for " + key.name + " and release all locks held by this key?"
        ))
          return;
        runAdmin(async (version) => {
          const result = await protectedAdminRequest("revoke", {
            password: adminPassword,
            keyId: key.id
          });
          if (version !== managerVersion) return;
          if (issuedName === key.name) clearIssued();
          renderKeys(result.keys);
          $("key-status").textContent = "Key revoked for " + key.name + ".";
        });
      };
      row.append(details, revoke);
      return row;
    })
  );
}
async function runAdmin(operation) {
  const version = managerVersion;
  $("key-status").textContent = "";
  $("unlock-manager").disabled = true;
  $("key-tools").disabled = true;
  try {
    await operation(version);
  } catch (error) {
    if (version === managerVersion) $("key-status").textContent = error.message;
  } finally {
    if (version === managerVersion) {
      $("unlock-manager").disabled = false;
      $("key-tools").disabled = false;
    }
  }
}
loginForm.onsubmit = (event) => {
  event.preventDefault();
  runAdmin(async (version) => {
    const password = loginForm.elements.password.value;
    if (loginForm.elements.confirm.required) {
      if (password !== loginForm.elements.confirm.value) throw Error("The passwords must match.");
      await protectedAdminRequest("setup", { password });
      if (version !== managerVersion) return;
      loginForm.elements.confirm.required = false;
      $("confirm-label").hidden = true;
      $("unlock-manager").textContent = "View keys";
    }
    const result = await protectedAdminRequest("list", { password });
    if (version !== managerVersion) return;
    adminPassword = password;
    loginForm.reset();
    loginForm.hidden = true;
    $("key-tools").hidden = false;
    $("site-zone").value = result.timeZone;
    const zones = /* @__PURE__ */ new Set([
      "UTC",
      result.timeZone,
      ...Intl.supportedValuesOf?.("timeZone") ?? []
    ]);
    $("time-zones").replaceChildren(...Array.from(zones, (zone) => new Option(zone, zone)));
    renderKeys(result.keys);
  });
};
$("clock-form").onsubmit = (event) => {
  event.preventDefault();
  runAdmin(async (version) => {
    const result = await protectedAdminRequest("time-zone", {
      password: adminPassword,
      timeZone: $("site-zone").value
    });
    if (version !== managerVersion) return;
    $("site-zone").value = result.timeZone;
    $("key-status").textContent = "Site time zone saved: " + result.timeZone;
  });
};
issueForm.onsubmit = (event) => {
  event.preventDefault();
  runAdmin(async (version) => {
    const result = await protectedAdminRequest("create", {
      password: adminPassword,
      name: issueForm.elements.name.value.trim(),
      profile: issueForm.elements.profile.value.trim()
    });
    if (version !== managerVersion) return;
    renderKeys(result.keys);
    issueForm.reset();
    issuedName = result.name;
    $("issued").value = result.token;
    const link = new URL("./", location.href);
    link.hash = "key=" + result.token;
    $("invite-link").value = link.href;
    $("result-label").hidden = false;
    $("invite-link").select();
    $("key-status").textContent = "Send the private sign-in link to " + result.name + ".";
  });
};

// web/library-view.js
function renderLibrary(saved2, locks) {
  const entries = new Map(saved2.map((entry) => [entry.repo, { ...entry, locks: [] }]));
  for (const lock of locks ?? []) {
    if (!entries.has(lock.repo))
      entries.set(lock.repo, { repo: lock.repo, nickname: lock.nickname, locks: [] });
    entries.get(lock.repo).locks.push(lock);
  }
  const nav = $("saved");
  const pending = locks === null && !$("locks-status").textContent;
  nav.toggleAttribute("data-locks-pending", pending);
  const rows = new Map([...nav.children].map((row) => [row.dataset.repo, row]));
  for (const entry of entries.values()) {
    let row = rows.get(entry.repo);
    if (!row) {
      row = document.createElement("section");
      row.dataset.repo = entry.repo;
      const details2 = document.createElement("details");
      details2.append(el("summary", "My locks"), el("div", ""));
      const box = el("span", "");
      box.className = "archive-box";
      box.setAttribute("aria-hidden", "true");
      const bands = el("span", "");
      bands.className = "packing-bands";
      const label = el("span", "");
      label.className = "archive-label";
      box.append(bands, label);
      const branchLabel2 = el("span", "");
      branchLabel2.className = "repo-branch";
      row.append(el("a", ""), details2, el("small", ""), box, branchLabel2);
      nav.append(row);
    }
    rows.delete(entry.repo);
    const [link, details, empty, , branchLabel] = row.children;
    branchLabel.textContent = entry.branch ? "\u2442 " + entry.branch : "";
    branchLabel.hidden = !entry.branch;
    link.href = projectRoute(entry);
    link.textContent = entry.nickname || entry.repo;
    link.title = entry.repo;
    details.hidden = !entry.locks.length;
    empty.hidden = entry.locks.length > 0;
    empty.textContent = pending ? "Checking locks\u2026" : locks === null ? "Lock status unavailable" : "No locks held by you";
    details.firstChild.textContent = "My locks (" + entry.locks.length + ")";
    const content = details.lastChild;
    const serial = JSON.stringify(entry.locks);
    if (content.dataset.serial !== serial) {
      content.dataset.serial = serial;
      content.replaceChildren();
      let previousBranch, list;
      for (const lock of entry.locks) {
        if (!list || previousBranch !== lock.branch) {
          previousBranch = lock.branch;
          const branch = el("a", lock.branch || "Default branch");
          branch.href = projectRoute(lock);
          list = el("ul", "");
          content.append(branch, list);
        }
        const item = el("li", "");
        const source = lock.manual && lock.automatic ? "Website + Plugin" : lock.manual ? "Website" : "Plugin";
        item.append(el("strong", lock.file ?? "Paper"), el("small", source));
        if (lock.heldSince != null) {
          const time = el("span", "");
          time.dataset.since = lock.heldSince;
          item.lastChild.append(" \xB7 ", time);
        }
        list.append(item);
      }
    }
    for (const time of content.querySelectorAll("[data-since]"))
      time.textContent = age(Number(time.dataset.since));
  }
  for (const obsolete of rows.values()) obsolete.remove();
}

// web/library.js
var saved = [
  ...new Map(
    JSON.parse(localStorage.getItem("repos") || "[]").map((entry) => [entry.repo, entry])
  ).values()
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
  }
}
var ownedRead = null;
function fetchOwnedLocks() {
  if (ownedRead) return ownedRead;
  const pending = request("my-locks", {}).then((locks) => {
    if (ownedRead === pending) storeSnapshot("my-locks", locks);
    return locks;
  }).finally(() => {
    if (ownedRead === pending) ownedRead = null;
  });
  ownedRead = pending;
  return pending;
}
var ownedRequest = 0;
var libraryLocks = null;
async function loadOwnedLocks() {
  const requestId = ++ownedRequest;
  try {
    const locks = await fetchOwnedLocks();
    if (requestId !== ownedRequest || $("repository-library").hidden) return;
    libraryLocks = locks;
    $("locks-status").textContent = "";
    renderLibrary(saved, locks);
  } catch (error) {
    if (requestId !== ownedRequest || $("repository-library").hidden) return;
    $("locks-status").textContent = libraryLocks ? "Could not refresh locks. Showing the last result. " + error.message : error.message;
    renderLibrary(saved, libraryLocks);
  }
}
function invalidateOwnedLocks() {
  ownedRead = null;
  ownedRequest++;
  storeSnapshot("my-locks", null);
}
window.addEventListener("credentialchange", () => {
  invalidateOwnedLocks();
  libraryLocks = null;
  $("saved").replaceChildren();
});
async function openLibrary() {
  const credential = token;
  $("saved").replaceChildren();
  libraryLocks = snapshot("my-locks");
  $("locks-status").textContent = "";
  renderLibrary(saved, libraryLocks);
  await Promise.all([refreshSavedNames(), loadOwnedLocks()]);
  if (credential === token && !$("repository-library").hidden) renderLibrary(saved, libraryLocks);
}

// web/section-card.js
function sectionCard(data, file, lock, paperWarning, update2) {
  const row = el("li", ""), details = el("div", "");
  row.classList.toggle("held", !!lock);
  details.append(
    el("strong", file.startsWith(data.folder + "/") ? file.slice(data.folder.length + 1) : file),
    el(
      "small",
      lock ? (lock.displayName ?? lock.owner) + (lock.manual ? " \xB7 Website" : " \xB7 Plugin") : data.paperLock ? "No section lock" : "Available"
    )
  );
  const note = el("small", paperWarning);
  note.className = "paper-warning";
  details.append(note);
  if (lock) {
    const durations = el(
      "small",
      lock.heldSince == null ? "Lock age unknown" : "Locked for " + age(lock.heldSince)
    );
    if (lock.heldSince != null) durations.dataset.since = lock.heldSince;
    details.append(el("br", ""), durations);
    if (lock.ageWarning) details.append(el("br", ""), el("small", "Lock age warning"));
    if (lock.releaseAt)
      details.append(
        el("br", ""),
        el(
          "small",
          "Releases at " + new Date(lock.releaseAt).toLocaleString("en-GB", {
            timeZone: data.timeZone,
            day: "numeric",
            month: "short",
            hour: "2-digit",
            minute: "2-digit",
            hourCycle: "h23",
            timeZoneName: "short"
          })
        )
      );
  }
  const mine = lock?.owner === data.user;
  const button = el(
    "button",
    lock && !mine ? "Locked" : mine && lock.manual ? "Unlock" : mine ? "Keep locked" : "Lock"
  );
  button.className = "claim";
  button.disabled = !!lock && !mine;
  button.setAttribute("aria-label", button.textContent + " " + file);
  button.onclick = () => update2(mine && lock.manual ? "unlock" : "lock", file, button);
  const sheets = el("span", "");
  sheets.className = "section-sheets";
  sheets.setAttribute("aria-hidden", "true");
  row.append(sheets, details);
  if (mine && !lock.manual) {
    const buttons = el("div", "");
    buttons.className = "file-actions";
    const release = el("button", "Unlock");
    release.setAttribute("aria-label", "Unlock " + file);
    release.onclick = () => update2("unlock", file, release);
    buttons.append(release, button);
    row.append(buttons);
  } else row.append(button);
  return row;
}

// web/warnings.js
var dismissWarnings = () => {
};
$("dismiss-age").onclick = () => dismissWarnings();
function displayAgeWarnings(data) {
  const key = "lock-warnings:" + JSON.stringify([data.repo, data.branch, data.user]);
  const dismissed = new Set(JSON.parse(sessionStorage.getItem(key) || "[]"));
  const active = [
    ...Object.entries(data.locks),
    ...data.paperLock ? [[null, data.paperLock]] : []
  ].filter(([, lock]) => lock.ageWarning).map(([file, lock]) => ({
    id: JSON.stringify([file, lock.owner, lock.heldSince, data.warningAfter, data.warningUnit]),
    message: lock.ageWarning
  }));
  const notices = active.filter((w) => !dismissed.has(w.id));
  const box = $("age-notice");
  const messages = $("age-messages");
  const serial = JSON.stringify(notices.map((w) => w.message));
  if (messages.dataset.serial !== serial) {
    messages.dataset.serial = serial;
    messages.replaceChildren(...notices.map((w) => el("p", w.message)));
  }
  box.hidden = !notices.length;
  function save(ids) {
    if (ids.length) sessionStorage.setItem(key, JSON.stringify(ids));
    else sessionStorage.removeItem(key);
  }
  save(active.filter((w) => dismissed.has(w.id)).map((w) => w.id));
  dismissWarnings = () => {
    save(active.map((w) => w.id));
    box.hidden = true;
  };
}

// web/board.js
function endRepoLoading() {
  const panel = $("workspace").querySelector("[aria-busy=true][inert]");
  if (!panel) return;
  panel.removeAttribute("aria-busy");
  panel.inert = false;
  panel.hidden = true;
  $("paper-control").inert = false;
  $("paper-control").hidden = true;
}
function beginRepoLoading(edit, selected2) {
  const panel = edit ? $("settings") : $("board");
  panel.hidden = false;
  panel.inert = true;
  panel.setAttribute("aria-busy", "true");
  $("status").textContent = edit ? "Loading project settings\u2026" : "Loading repository sections\u2026";
  if (edit) return;
  $("paper-control").hidden = false;
  $("paper-control").inert = true;
  $("paper-lock").classList.remove("locked");
  $("paper-lock-label").textContent = "Lock paper";
  $("paper-owner").textContent = "";
  $("age-notice").hidden = true;
  $("branch").replaceChildren(new Option(selected2.branch || "\u2026"));
  $("scope").textContent = "Sections";
  $("held-total").textContent = "Checked out";
  $("available-total").textContent = "On the shelf";
  const route = projectRoute(selected2);
  if ($("board").dataset.renderedRoute === route) return;
  delete $("board").dataset.renderedRoute;
  const layout = sessionStorage.getItem("layout:" + route);
  const counts = layout ? layout.split(",").map(Number) : [0, 3];
  for (const [index, id] of ["checked", "available"].entries()) {
    const cards = document.createDocumentFragment();
    for (let n = 0; n < counts[index]; n++) {
      const row = el("li", "");
      row.setAttribute("aria-hidden", "true");
      const lines = el("div", "");
      const note = el("small", "");
      note.className = "paper-warning";
      lines.append(el("strong", "Section name"), el("small", "Available"), note);
      if (id === "checked") lines.append(el("br", ""), el("small", "Lock age"));
      const button = el("button", "Lock");
      button.className = "claim";
      row.append(lines, button);
      cards.append(row);
    }
    $(id).replaceChildren(cards);
  }
}
var renderedView = "";
function render(data, update2, preserveControls = false) {
  const serial = JSON.stringify(data);
  if (preserveControls && serial === renderedView && !$("board").hidden && !$("board").inert) {
    for (const duration of $("checked").querySelectorAll("[data-since]")) {
      duration.textContent = "Locked for " + age(Number(duration.dataset.since));
    }
    if (data.paperLock) {
      const paper2 = data.paperLock;
      $("paper-owner").textContent = "Paper locked by " + (paper2.displayName ?? paper2.owner) + " \xB7 " + age(paper2.heldSince);
    }
    $("status").textContent = data.files.length ? "" : "No files at this folder depth. Check the folder settings.";
    return;
  }
  renderedView = serial;
  endRepoLoading();
  displayAgeWarnings(data);
  $("connect").hidden = true;
  $("settings").hidden = true;
  $("board").hidden = false;
  $("paper-control").hidden = false;
  $("context").textContent = data.repo.split("/").slice(0, -1).join("/") + " \xB7 " + data.displayName;
  $("title").textContent = data.nickname || data.repo.split("/").pop();
  $("remote-branches").replaceChildren(...data.branches.map((name) => new Option(name, name)));
  $("branch").replaceChildren(
    ...data.branches.map((name) => new Option(name, name, false, name === data.branch))
  );
  $("scope").textContent = data.folder + " / \xB7 " + data.files.length + " files";
  const paper = data.paperLock;
  const paperButton = $("paper-lock");
  $("paper-lock-label").removeAttribute("aria-busy");
  const mine = paper?.owner === data.user;
  paperButton.classList.toggle("locked", !!paper);
  $("paper-lock-label").textContent = mine ? "Unlock paper" : paper ? "Paper locked" : "Lock paper";
  paperButton.disabled = !!paper && !mine;
  paperButton.onclick = () => update2(mine ? "unlock-paper" : "lock-paper", void 0, $("paper-lock-label"));
  const paperWarning = paper ? "Paper locked by " + (paper.displayName ?? paper.owner) : "";
  $("paper-owner").textContent = paper ? paperWarning + " \xB7 " + age(paper.heldSince) : "";
  const checked = [], available = [];
  for (const file of data.files) {
    const lock = Object.hasOwn(data.locks, file) ? data.locks[file] : null;
    const row = sectionCard(data, file, lock, paperWarning, update2);
    (lock ? checked : available).push(row);
  }
  $("held-total").textContent = "Checked out \xB7 " + checked.length;
  $("available-total").textContent = "On the shelf \xB7 " + available.length;
  $("board").dataset.renderedRoute = projectRoute(data);
  const layoutKey = "layout:" + $("board").dataset.renderedRoute;
  const layout = [checked.length, available.length].join(",");
  if (sessionStorage.getItem(layoutKey) !== layout) sessionStorage.setItem(layoutKey, layout);
  $("checked").replaceChildren(...checked);
  $("available").replaceChildren(...available);
  $("status").textContent = data.files.length ? "" : "No files at this folder depth. Check the folder settings.";
}

// web/workspace.js
var form = $("connect");
var selected;
var generation = 0;
var busy = false;
function connect() {
  endRepoLoading();
  generation++;
  selected = null;
  busy = false;
  form.hidden = false;
  $("settings").hidden = true;
  $("board").hidden = true;
  $("paper-control").hidden = true;
  $("context").textContent = "Repository workspace";
  $("title").textContent = "Connect a repository";
  $("status").textContent = "";
}
async function update(action = "view", file, feedback) {
  if (busy && action === "view" || !selected) return;
  busy = true;
  const version = ++generation;
  const credential = token;
  const route = projectRoute(selected);
  if (action !== "view") {
    invalidateOwnedLocks();
    storeSnapshot(route, null);
  }
  const previousLabel = feedback?.textContent;
  const controls = feedback ? [...document.querySelectorAll("#files button:enabled, #paper-lock:enabled")] : [];
  if (feedback) {
    for (const control of controls) control.disabled = true;
    feedback.textContent = action.startsWith("unlock") ? "Unlocking\u2026" : "Locking\u2026";
    feedback.setAttribute("aria-busy", "true");
    $("status").textContent = feedback.textContent + (file ? " " + file : "");
  }
  try {
    const data = await request(action, { ...selected, file });
    if (credential !== token) return;
    if (action !== "view") {
      invalidateOwnedLocks();
      if ($("repository-library").hidden) fetchOwnedLocks().catch(() => {
      });
      else loadOwnedLocks();
    }
    if (version !== generation) return;
    storeSnapshot(projectRoute(data), data);
    selected = { repo: data.repo, branch: data.branch };
    const index = saved.findIndex((entry) => entry.repo === data.repo);
    if (index < 0 || saved[index].branch !== data.branch || saved[index].nickname !== data.nickname) {
      const entry = { ...selected, nickname: data.nickname };
      if (index < 0) saved.push(entry);
      else saved[index] = entry;
      localStorage.setItem("repos", JSON.stringify(saved));
    }
    history.replaceState(null, "", projectRoute(selected));
    render(data, update, action === "view");
  } catch (e) {
    if (version !== generation) return;
    storeSnapshot(route, null);
    if (action === "view" && (e.status === 403 || e.status === 404)) {
      $("board").hidden = true;
      $("paper-control").hidden = true;
    }
    if (action === "view" && e.code === "scope_missing") {
      selected.repo = e.repo;
      showSettings(null);
      $("status").textContent = "";
    } else {
      $("status").textContent = action === "view" && !$("board").hidden && !$("board").inert ? "Could not refresh locks. Showing the last result. " + e.message : e.message;
    }
    if (feedback) {
      feedback.textContent = previousLabel;
      for (const control of controls) control.disabled = false;
      feedback.removeAttribute("aria-busy");
      if (e.status === 409) {
        busy = false;
        await update();
        if (version + 1 === generation) $("status").textContent = e.message;
      }
    }
  } finally {
    if (version === generation) {
      feedback?.removeAttribute("aria-busy");
      busy = false;
      endRepoLoading();
    }
  }
}
function showSettings(scope) {
  endRepoLoading();
  $("board").hidden = true;
  $("paper-control").hidden = true;
  form.hidden = true;
  $("settings").hidden = false;
  $("settings").elements.folder.value = scope?.folder ?? "sections";
  $("settings").elements.nickname.value = scope?.nickname ?? "";
  $("settings").elements.startBranch.value = scope?.startBranch ?? "";
  $("settings").elements.warningAfter.value = scope?.warningAfter ?? 0;
  $("settings").elements.warningUnit.value = scope?.warningUnit ?? "minutes";
  $("settings").elements.cooldown.value = scope?.cooldown ?? 5;
  $("settings").elements.depth.value = scope?.depth ?? 0;
  $("title").textContent = scope?.nickname || selected.repo.split("/").pop();
  $("context").textContent = selected.repo;
}
async function open2(entry, edit = false, push = false) {
  endRepoLoading();
  const version = ++generation;
  busy = false;
  selected = {
    repo: entry.repo,
    branch: entry.branch ?? saved.find((s) => s.repo === entry.repo)?.branch
  };
  form.hidden = true;
  $("settings").hidden = true;
  $("board").hidden = true;
  $("paper-control").hidden = true;
  $("context").textContent = selected.branch ?? "Repository workspace";
  $("title").textContent = saved.find((s) => s.repo === selected.repo)?.nickname || selected.repo.split("/").pop();
  form.elements.repo.value = entry.repo;
  $("status").textContent = "";
  const cached = !edit && !push && selected.branch ? snapshot(projectRoute(selected)) : null;
  if (cached) render(cached, update);
  else beginRepoLoading(edit, selected);
  if (!edit && !push) return update();
  try {
    const { repo, scope } = await request("settings", selected);
    if (version !== generation) return;
    selected = {
      repo,
      branch: entry.branch ?? saved.find((s) => s.repo === repo)?.branch
    };
    if (push) {
      history.pushState(null, "", projectRoute(selected, edit));
      $("menu-link").hidden = false;
    }
    if (scope && !edit) return await update();
    showSettings(scope);
    $("status").textContent = "";
  } catch (e) {
    if (version === generation) {
      endRepoLoading();
      form.hidden = false;
      $("status").textContent = e.message;
    }
  }
}
$("edit").onclick = () => {
  navigate(projectRoute(selected, true));
};
$("settings").onsubmit = async (e) => {
  e.preventDefault();
  const version = generation;
  try {
    await request("settings", {
      ...selected,
      folder: e.target.elements.folder.value.trim(),
      depth: e.target.elements.depth.valueAsNumber,
      cooldown: e.target.elements.cooldown.valueAsNumber,
      warningAfter: e.target.elements.warningAfter.valueAsNumber,
      warningUnit: e.target.elements.warningUnit.value,
      nickname: e.target.elements.nickname.value.trim(),
      startBranch: e.target.elements.startBranch.value.trim()
    });
    invalidateOwnedLocks();
    invalidateSnapshots();
    if (version === generation) await update();
  } catch (e2) {
    if (version === generation) $("status").textContent = e2.message;
  }
};
form.onsubmit = async (e) => {
  e.preventDefault();
  const repo = form.elements.repo.value.trim();
  if (selected?.repo === repo) open2(selected);
  else open2({ repo }, false, true);
};
$("add").onclick = () => {
  form.reset();
  navigate("./connect");
  form.elements.repo.focus();
};
$("branch").onchange = () => {
  navigate(
    projectRoute({
      repo: selected.repo,
      branch: $("branch").value
    })
  );
};
$("refresh").onclick = () => update();

// web/app.js
var routeVersion = 0;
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
}, 5e3);
window.addEventListener("storage", (event) => {
  if ((event.key === "token" || event.key === null) && (localStorage.getItem("token") || "") !== token)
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
    if (token && token !== credential && !window.confirm("Switch the saved lab key to " + (account.label ?? account.owner) + "?"))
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
        legacy.get("page") === "settings"
      )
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
  reset();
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
      open2(
        {
          repo: [params.get("host") || "github.com", params.get("user"), params.get("repo")].join(
            "/"
          ),
          branch: params.get("branch") || void 0
        },
        params.get("page") === "settings"
      );
    } else connect();
    return;
  }
  connect();
  await open();
}
document.addEventListener("click", (event) => {
  const link = event.target.closest(".brand, #menu-link, #saved a");
  if (!link || event.defaultPrevented || event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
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
