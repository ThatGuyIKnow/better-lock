import { el, age } from "./dom.js";

export function sectionCard(data, file, lock, paperWarning, update) {
  const row = el("li", ""),
    details = el("div", "");
  row.classList.toggle("held", !!lock);
  details.append(
    el("strong", file.startsWith(data.folder + "/") ? file.slice(data.folder.length + 1) : file),
    el(
      "small",
      lock
        ? (lock.displayName ?? lock.owner) + (lock.manual ? " · Website" : " · Editor")
        : data.paperLock
          ? "No section lock"
          : "Available",
    ),
  );
  const note = el("small", paperWarning);
  note.className = "paper-warning";
  details.append(note);
  if (lock) {
    const durations = el(
      "small",
      lock.heldSince == null ? "Lock age unknown" : "Locked for " + age(lock.heldSince),
    );
    if (lock.heldSince != null) durations.dataset.since = lock.heldSince;
    details.append(el("br", ""), durations);
    if (lock.ageWarning) details.append(el("br", ""), el("small", "Lock age warning"));
    if (lock.releaseAt)
      details.append(
        el("br", ""),
        el(
          "small",
          "Releases at " +
            new Date(lock.releaseAt).toLocaleString("en-GB", {
              timeZone: data.timeZone,
              day: "numeric",
              month: "short",
              hour: "2-digit",
              minute: "2-digit",
              hourCycle: "h23",
              timeZoneName: "short",
            }),
        ),
      );
  }
  const mine = lock?.owner === data.user;
  const button = el(
    "button",
    lock && !mine ? "Locked" : mine && lock.manual ? "Unlock" : mine ? "Keep locked" : "Lock",
  );
  button.className = "claim";
  button.disabled = !!lock && !mine;
  button.setAttribute("aria-label", button.textContent + " " + file);
  button.onclick = () => update(mine && lock.manual ? "unlock" : "lock", file, button);
  const sheets = el("span", "");
  sheets.className = "section-sheets";
  sheets.setAttribute("aria-hidden", "true");
  row.append(sheets, details);
  if (mine && !lock.manual) {
    const buttons = el("div", "");
    buttons.className = "file-actions";
    const release = el("button", "Unlock");
    release.setAttribute("aria-label", "Unlock " + file);
    release.onclick = () => update("unlock", file, release);
    buttons.append(release, button);
    row.append(buttons);
  } else row.append(button);
  return row;
}
