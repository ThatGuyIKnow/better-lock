import { $, el } from "./dom.js";
let dismissWarnings = () => {};
$("dismiss-age").onclick = () => dismissWarnings();
export function displayAgeWarnings(data) {
  const key = "lock-warnings:" + JSON.stringify([data.repo, data.branch, data.user]);
  const dismissed = new Set(JSON.parse(sessionStorage.getItem(key) || "[]"));
  const active = [
    ...Object.entries(data.locks),
    ...(data.paperLock ? [[null, data.paperLock]] : []),
  ]
    .filter(([, lock]) => lock.ageWarning)
    .map(([file, lock]) => ({
      id: JSON.stringify([file, lock.owner, lock.heldSince, data.warningAfter, data.warningUnit]),
      message: lock.ageWarning,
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
