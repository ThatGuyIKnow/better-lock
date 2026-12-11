const vscode = require("vscode");
const { LanguageClient } = require("vscode-languageclient/node");

const clients = new Map();

function activate(context) {
  function add(folder) {
    const key = folder.uri.toString();
    if (folder.uri.scheme !== "file" || clients.has(key)) return;
    const client = new LanguageClient(
      "better-lock",
      "Better Lock · " + folder.name,
      {
        command: process.execPath,
        args: [context.asAbsolutePath("dist/helper.mjs")],
        options: { env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" } },
      },
      {
        workspaceFolder: folder,
        documentSelector: [{ scheme: "file", pattern: new vscode.RelativePattern(folder, "**/*") }],
      },
    );
    clients.set(key, client);
    client.start().catch((error) => {
      if (clients.get(key) === client) clients.delete(key);
      vscode.window.showErrorMessage("Better Lock could not start: " + error.message);
    });
  }

  context.subscriptions.push(
    vscode.workspace.onDidChangeWorkspaceFolders(({ added, removed }) => {
      for (const folder of removed) {
        const key = folder.uri.toString();
        const client = clients.get(key);
        clients.delete(key);
        client?.dispose();
      }
      added.forEach(add);
    }),
  );
  (vscode.workspace.workspaceFolders ?? []).forEach(add);

  const changed = new vscode.EventEmitter();
  context.subscriptions.push(
    changed,
    vscode.languages.onDidChangeDiagnostics((event) => changed.fire(event.uris)),
    vscode.window.registerFileDecorationProvider({
      onDidChangeFileDecorations: changed.event,
      provideFileDecoration(uri) {
        const warning = vscode.languages
          .getDiagnostics(uri)
          .find((item) => item.source === "Better Lock");
        if (warning) return { badge: "🔒", tooltip: warning.message };
      },
    }),
  );
}

async function deactivate() {
  await Promise.all([...clients.values()].map((client) => client.dispose()));
  clients.clear();
}

module.exports = { activate, deactivate };
