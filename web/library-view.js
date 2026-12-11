import { $, el, age } from "./dom.js";
import { projectRoute } from "./routes.js";
export function renderLibrary(saved, locks) {
  const entries = new Map(saved.map((entry) => [entry.repo, { ...entry, locks: [] }]));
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
      const details = document.createElement("details");
      details.append(el("summary", "My locks"), el("div", ""));
      const box = el("span", "");
      box.className = "archive-box";
      box.setAttribute("aria-hidden", "true");
      const bands = el("span", "");
      bands.className = "packing-bands";
      const label = el("span", "");
      label.className = "archive-label";
      box.append(bands, label);
      const branchLabel = el("span", "");
      branchLabel.className = "repo-branch";
      row.append(el("a", ""), details, el("small", ""), box, branchLabel);
      nav.append(row);
    }
    rows.delete(entry.repo);
    const [link, details, empty, , branchLabel] = row.children;
    branchLabel.textContent = entry.branch ? "⑂ " + entry.branch : "";
    branchLabel.hidden = !entry.branch;
    link.href = projectRoute(entry);
    link.textContent = entry.nickname || entry.repo;
    link.title = entry.repo;
    details.hidden = !entry.locks.length;
    empty.hidden = entry.locks.length > 0;
    empty.textContent = pending
      ? "Checking locks…"
      : locks === null
        ? "Lock status unavailable"
        : "No locks held by you";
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
        const source =
          lock.manual && lock.automatic ? "Website + Editor" : lock.manual ? "Website" : "Editor";
        item.append(el("strong", lock.file ?? "Paper"), el("small", source));
        if (lock.heldSince != null) {
          const time = el("span", "");
          time.dataset.since = lock.heldSince;
          item.lastChild.append(" · ", time);
        }
        list.append(item);
      }
    }
    for (const time of content.querySelectorAll("[data-since]"))
      time.textContent = age(Number(time.dataset.since));
  }
  for (const obsolete of rows.values()) obsolete.remove();
}
