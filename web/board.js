import { sectionCard } from "./section-card.js";
import { $, el, age } from "./dom.js";
import { projectRoute } from "./routes.js";
import { displayAgeWarnings } from "./warnings.js";
export function endRepoLoading() {
  const panel = $("workspace").querySelector("[aria-busy=true][inert]");
  if (!panel) return;
  panel.removeAttribute("aria-busy");
  panel.inert = false;
  panel.hidden = true;
  $("paper-control").inert = false;
  $("paper-control").hidden = true;
}

export function beginRepoLoading(edit, selected) {
  const panel = edit ? $("settings") : $("board");
  panel.hidden = false;
  panel.inert = true;
  panel.setAttribute("aria-busy", "true");
  $("status").textContent = edit ? "Loading project settings…" : "Loading repository sections…";
  if (edit) return;
  $("paper-control").hidden = false;
  $("paper-control").inert = true;
  $("paper-lock").classList.remove("locked");
  $("paper-lock-label").textContent = "Lock paper";
  $("paper-owner").textContent = "";
  $("age-notice").hidden = true;
  $("branch").replaceChildren(new Option(selected.branch || "…"));
  $("scope").textContent = "Sections";
  $("held-total").textContent = "Checked out";
  $("available-total").textContent = "On the shelf";

  const route = projectRoute(selected);
  if ($("board").dataset.renderedRoute === route) return;
  delete $("board").dataset.renderedRoute;
  // Counts alone reserve the last known layout without displaying stale lock information.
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
let renderedView = "";
export function render(data, update, preserveControls = false) {
  const serial = JSON.stringify(data);
  if (preserveControls && serial === renderedView && !$("board").hidden && !$("board").inert) {
    for (const duration of $("checked").querySelectorAll("[data-since]")) {
      duration.textContent = "Locked for " + age(Number(duration.dataset.since));
    }
    if (data.paperLock) {
      const paper = data.paperLock;
      $("paper-owner").textContent =
        "Paper locked by " + (paper.displayName ?? paper.owner) + " · " + age(paper.heldSince);
    }
    $("status").textContent = data.files.length
      ? ""
      : "No files at this folder depth. Check the folder settings.";
    return;
  }
  renderedView = serial;
  endRepoLoading();
  displayAgeWarnings(data);
  $("connect").hidden = true;
  $("settings").hidden = true;
  $("board").hidden = false;
  $("paper-control").hidden = false;
  $("context").textContent = data.repo.split("/").slice(0, -1).join("/") + " · " + data.displayName;
  $("title").textContent = data.nickname || data.repo.split("/").pop();
  $("remote-branches").replaceChildren(...data.branches.map((name) => new Option(name, name)));
  $("branch").replaceChildren(
    ...data.branches.map((name) => new Option(name, name, false, name === data.branch)),
  );
  $("scope").textContent = data.folder + " / · " + data.files.length + " files";
  const paper = data.paperLock;
  const paperButton = $("paper-lock");
  $("paper-lock-label").removeAttribute("aria-busy");
  const mine = paper?.owner === data.user;
  paperButton.classList.toggle("locked", !!paper);
  $("paper-lock-label").textContent = mine ? "Unlock paper" : paper ? "Paper locked" : "Lock paper";
  paperButton.disabled = !!paper && !mine;
  paperButton.onclick = () =>
    update(mine ? "unlock-paper" : "lock-paper", undefined, $("paper-lock-label"));
  const paperWarning = paper ? "Paper locked by " + (paper.displayName ?? paper.owner) : "";
  $("paper-owner").textContent = paper ? paperWarning + " · " + age(paper.heldSince) : "";
  const checked = [],
    available = [];
  for (const file of data.files) {
    const lock = Object.hasOwn(data.locks, file) ? data.locks[file] : null;
    const row = sectionCard(data, file, lock, paperWarning, update);
    (lock ? checked : available).push(row);
  }
  $("held-total").textContent = "Checked out · " + checked.length;
  $("available-total").textContent = "On the shelf · " + available.length;
  $("board").dataset.renderedRoute = projectRoute(data);
  const layoutKey = "layout:" + $("board").dataset.renderedRoute;
  const layout = [checked.length, available.length].join(",");
  if (sessionStorage.getItem(layoutKey) !== layout) sessionStorage.setItem(layoutKey, layout);
  $("checked").replaceChildren(...checked);
  $("available").replaceChildren(...available);
  $("status").textContent = data.files.length
    ? ""
    : "No files at this folder depth. Check the folder settings.";
}
