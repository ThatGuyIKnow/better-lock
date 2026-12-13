const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const vscode = require("vscode");

// Read the actual notification center and Explorer in the isolated test window.
exports.checkNotifications = async (root, until, action) => {
  const portFile = path.resolve(root, "../profile/DevToolsActivePort");
  const port = (await fs.readFile(portFile, "utf8")).split("\n")[0];
  const pages = await (await fetch("http://127.0.0.1:" + port + "/json/list")).json();
  const workbench = pages.find((p) => p.type === "page" && p.url.includes("workbench"));
  assert.ok(workbench);
  const ws = new WebSocket(workbench.webSocketDebuggerUrl);
  await new Promise((resolve) => ws.addEventListener("open", resolve, { once: true }));
  try {
    let id = 0;
    async function inspect(expression) {
      return await new Promise((resolve) => {
        ws.addEventListener("message", function listener(event) {
          const message = JSON.parse(event.data);
          if (message.id !== id) return;
          ws.removeEventListener("message", listener);
          resolve(message.result?.result?.value);
        });
        ws.send(
          JSON.stringify({
            id: ++id,
            method: "Runtime.evaluate",
            params: { expression, returnByValue: true },
          }),
        );
      });
    }
    await vscode.commands.executeCommand("notifications.showList");
    if (action) {
      await until("lock confirmation: " + action, () => inspect(
        "(() => {const button = [...document.querySelectorAll('.notification-list-item .monaco-button')].find(el => el.textContent.trim() === " +
        JSON.stringify(action) + "); if (button) button.click(); return !!button;})()"
      ));
      await vscode.commands.executeCommand("notifications.hideList");
      return;
    }
    await until("visible overdue and conflict notifications", async () => {
      const text = await inspect("document.body.innerText");
      return (
        text?.includes("Coordinate before editing.") && text?.includes("for at least 1 minute")
      );
    });
    await vscode.commands.executeCommand("notifications.hideList");
    await vscode.commands.executeCommand("workbench.view.explorer");
    await until(
      "visible lock decoration",
      async () =>
        await inspect(
          "Array.from(document.querySelectorAll('.monaco-icon-label, .monaco-icon-label *')).some(el=>getComputedStyle(el,'::after').content.includes('🔒'))",
        ),
    );
  } finally {
    ws.close();
  }
};
