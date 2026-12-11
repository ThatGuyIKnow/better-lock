import { $ } from "./dom.js";
import { projectRoute, navigate } from "./routes.js";
import { render, beginRepoLoading, endRepoLoading } from "./board.js";
import { request, token, snapshot, storeSnapshot, invalidateSnapshots } from "./session.js";
import { saved, invalidateOwnedLocks, fetchOwnedLocks, loadOwnedLocks } from "./library.js";
const form = $("connect");
let selected,
  generation = 0,
  busy = false;
export function connect() {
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
export async function update(action = "view", file, feedback) {
  if ((busy && action === "view") || !selected) return;
  busy = true;
  const version = ++generation;
  const credential = token;
  const route = projectRoute(selected);
  if (action !== "view") {
    invalidateOwnedLocks();
    storeSnapshot(route, null);
  }
  const previousLabel = feedback?.textContent;
  const controls = feedback
    ? [...document.querySelectorAll("#files button:enabled, #paper-lock:enabled")]
    : [];
  if (feedback) {
    for (const control of controls) control.disabled = true;
    feedback.textContent = action.startsWith("unlock") ? "Unlocking…" : "Locking…";
    feedback.setAttribute("aria-busy", "true");
    $("status").textContent = feedback.textContent + (file ? " " + file : "");
  }
  try {
    const data = await request(action, { ...selected, file });
    if (credential !== token) return;
    if (action !== "view") {
      invalidateOwnedLocks();
      if ($("repository-library").hidden) fetchOwnedLocks().catch(() => {});
      else loadOwnedLocks();
    }
    if (version !== generation) return;
    storeSnapshot(projectRoute(data), data);
    selected = { repo: data.repo, branch: data.branch };
    const index = saved.findIndex((entry) => entry.repo === data.repo);
    if (
      index < 0 ||
      saved[index].branch !== data.branch ||
      saved[index].nickname !== data.nickname
    ) {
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
      $("status").textContent =
        action === "view" && !$("board").hidden && !$("board").inert
          ? "Could not refresh locks. Showing the last result. " + e.message
          : e.message;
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
export async function open(entry, edit = false, push = false) {
  endRepoLoading();
  const version = ++generation;
  busy = false;
  selected = {
    repo: entry.repo,
    branch: entry.branch ?? saved.find((s) => s.repo === entry.repo)?.branch,
  };
  form.hidden = true;
  $("settings").hidden = true;
  $("board").hidden = true;
  $("paper-control").hidden = true;
  $("context").textContent = selected.branch ?? "Repository workspace";
  $("title").textContent =
    saved.find((s) => s.repo === selected.repo)?.nickname || selected.repo.split("/").pop();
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
      branch: entry.branch ?? saved.find((s) => s.repo === repo)?.branch,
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
      startBranch: e.target.elements.startBranch.value.trim(),
    });
    invalidateOwnedLocks();
    invalidateSnapshots();
    if (version === generation) await update();
  } catch (e) {
    if (version === generation) $("status").textContent = e.message;
  }
};
form.onsubmit = async (e) => {
  e.preventDefault();
  const repo = form.elements.repo.value.trim();
  if (selected?.repo === repo) open(selected);
  else open({ repo }, false, true);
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
      branch: $("branch").value,
    }),
  );
};
$("refresh").onclick = () => update();
