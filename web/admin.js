import { $, el, age } from "./dom.js";
import { request } from "./session.js";

async function protectedAdminRequest(action, body) {
  const script = document.querySelector("script[data-password-module]");
  const { sealRequest } = await import(new URL(script.dataset.passwordModule, document.baseURI));
  const recipient = await request("keys/challenge", {}, "");
  return request("keys/" + action, await sealRequest(action, recipient, body), "");
}

const loginForm = $("keyform"),
  issueForm = $("issue-form");
let adminPassword = "",
  issuedName = "",
  managerVersion = 0;
function clearIssued() {
  issuedName = "";
  $("issued").value = "";
  $("invite-link").value = "";
  $("result-label").hidden = true;
}
export function reset() {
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
export async function open() {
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
      const row = el("li", ""),
        details = el("div", "");
      const issued =
        key.createdAt == null ? "Issue date unknown" : "Issued " + age(key.createdAt) + " ago";
      details.append(
        el("strong", key.name),
        el("small", [key.login && "@" + key.login, issued].filter(Boolean).join(" · ")),
      );
      const revoke = el("button", "Revoke");
      details.append(
        el("br", ""),
        el(
          "small",
          "New locks: " +
            key.locksDay +
            " in 24 hours · " +
            key.locksWeek +
            " in 7 days · Active plugin checkouts in 7 days: " +
            key.checkoutsWeek,
        ),
      );
      revoke.setAttribute("aria-label", "Revoke key for " + key.name);
      revoke.onclick = () => {
        if (
          !window.confirm(
            "Revoke the key for " + key.name + " and release all locks held by this key?",
          )
        )
          return;
        runAdmin(async (version) => {
          const result = await protectedAdminRequest("revoke", {
            password: adminPassword,
            keyId: key.id,
          });
          if (version !== managerVersion) return;
          if (issuedName === key.name) clearIssued();
          renderKeys(result.keys);
          $("key-status").textContent = "Key revoked for " + key.name + ".";
        });
      };
      row.append(details, revoke);
      return row;
    }),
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
    const zones = new Set([
      "UTC",
      result.timeZone,
      ...(Intl.supportedValuesOf?.("timeZone") ?? []),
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
      timeZone: $("site-zone").value,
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
      profile: issueForm.elements.profile.value.trim(),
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
