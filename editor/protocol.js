import { fileScope } from "../scope.js";
import { synchronize } from "./sync.js";
import { fileURLToPath } from "node:url";
import path from "node:path";

export function run(startObserver) {
  let observerStarted = false;
  let buffer = Buffer.alloc(0),
    root,
    timer,
    syncing = false,
    ended = false,
    previousError = "";
  const ageNotices = new Map();
  const open = new Set(),
    warnings = new Map();
  const documentEnds = new Map();
  const breadcrumbOwners = new Map();
  let supportsBreadcrumbs = false;
  function send(message) {
    if (ended) return;
    const body = JSON.stringify({ jsonrpc: "2.0", ...message });
    process.stdout.write("Content-Length: " + Buffer.byteLength(body) + "\r\n\r\n" + body);
  }
  const notify = (method, params) => send({ method, params });
  let nextPrompt = 1;
  const prompts = new Map();
  function offerLocks(state) {
    const { server, data } = state ?? {};
    const candidates = new Set(data?.candidates);
    for (const [id, prompt] of prompts) {
      if (prompt.server !== server || prompt.repo !== data?.repo || prompt.user !== data?.user ||
          prompt.branch !== data?.branch || !candidates.delete(prompt.file)) prompts.delete(id);
    }
    for (const file of candidates) {
      const id = nextPrompt++;
      prompts.set(id, { server, repo: data.repo, branch: data.branch, user: data.user, file });
      send({ id, method: "window/showMessageRequest", params: {
        type: 3, message: "Lock " + file + " on " + data.branch + "?",
        actions: [{ title: "Lock file" }, { title: "Keep editing without a lock" }],
      }});
    }
  }
  function recordEnd(uri, text) {
    if (!supportsBreadcrumbs || typeof text !== "string") return;
    const lines = text.split(/\r\n|\n|\r/);
    documentEnds.set(uri, {
      line: lines.length - 1,
      character: lines.at(-1).length,
    });
  }
  function setBreadcrumb(uri, owner) {
    if (!supportsBreadcrumbs || breadcrumbOwners.get(uri) === owner) return;
    const method = "textDocument/documentSymbol";
    if (breadcrumbOwners.delete(uri)) {
      send({
        id: nextPrompt++,
        method: "client/unregisterCapability",
        params: { unregisterations: [{ id: uri, method }] },
      });
    }
    if (owner) {
      breadcrumbOwners.set(uri, owner);
      const pattern = fileURLToPath(uri)
        .split(path.sep)
        .join("/")
        .replace(/[\\*?{}\[\]]/g, "\\$&");
      send({
        id: nextPrompt++,
        method: "client/registerCapability",
        params: {
          registrations: [
            {
              id: uri,
              method,
              registerOptions: {
                documentSelector: [{ scheme: "file", pattern }],
              },
            },
          ],
        },
      });
    }
  }
  function warn(message) {
    send({
      id: nextPrompt++,
      method: "window/showMessageRequest",
      params: { type: 2, message, actions: [{ title: "Dismiss" }] },
    });
  }
  async function poll() {
    if (!root || syncing || ended) return;
    syncing = true;
    try {
      const decision = [...prompts.values()].find(prompt => prompt.accepted);
      const state = await synchronize(root, decision);
      offerLocks(state);
      if (!state) {
        for (const uri of breadcrumbOwners.keys()) setBreadcrumb(uri, undefined);
        return;
      }
      const { top, data } = state;
      if (!observerStarted) {
        const observer = await startObserver(top);
        observerStarted = true;
        observer.once("error", () => {
          observerStarted = false;
        });
      }
      if (data.branch) {
        const scope = JSON.stringify([data.repo, data.branch, data.user]);
        const previous = ageNotices.get(scope) ?? new Set();
        const active = new Set();
        const messages = [];
        for (const [file, lock] of [
          ...Object.entries(data.locks),
          ...(data.paperLock ? [[null, data.paperLock]] : []),
        ]) {
          if (!lock.ageWarning) continue;
          const id = JSON.stringify([
            file,
            lock.owner,
            lock.heldSince,
            data.warningAfter,
            data.warningUnit,
          ]);
          active.add(id);
          if (!previous.has(id)) messages.push(lock.ageWarning);
        }
        ageNotices.set(scope, active);
        if (messages.length) warn(messages.join("\n"));
      }
      for (const uri of open) {
        const file = path.relative(top, fileURLToPath(uri)).split(path.sep).join("/");
        const lock = data.locks[file];
        const section = lock && lock.owner !== data.user ? lock : null;
        const paper =
          data.paperLock &&
          data.paperLock.owner !== data.user &&
          !file.startsWith("../") &&
          !path.isAbsolute(file) &&
          fileScope([file], data).length
            ? data.paperLock
            : null;
        const labels = [];
        if (section) labels.push("Locked by " + (section.displayName ?? section.owner));
        if (paper) labels.push("Paper locked by " + (paper.displayName ?? paper.owner));
        const conflict = labels.length > 0;
        setBreadcrumb(uri, conflict ? labels.join(" · ") : undefined);
        const id = conflict
          ? JSON.stringify([data.branch, labels, section?.heldSince, paper?.heldSince])
          : "";
        if (warnings.get(uri) === id) continue;
        warnings.set(uri, id);
        const message = conflict ? labels.join(". ") + ". Coordinate before editing." : "";
        notify("textDocument/publishDiagnostics", {
          uri,
          diagnostics: conflict
            ? [
                {
                  range: {
                    start: { line: 0, character: 0 },
                    end: { line: 0, character: 1 },
                  },
                  severity: 2,
                  source: "Better Lock",
                  message,
                },
              ]
            : [],
        });
        if (conflict) warn(file + " — " + message);
      }
      previousError = "";
    } catch (e) {
      if (e.message !== previousError)
        notify("window/showMessage", {
          type: 2,
          message: "Better Lock: " + e.message,
        });
      previousError = e.message;
    } finally {
      syncing = false;
    }
  }
  function handle({ method, id, params, result }) {
    if (!method) {
      const prompt = prompts.get(id);
      if (prompt && !prompt.answered) {
        prompt.answered = true;
        prompt.accepted = result?.title === "Lock file";
        if (prompt.accepted) poll();
      }
      return;
    }
    if (method === "initialize") {
      const uri = params.workspaceFolders?.[0]?.uri || params.rootUri;
      root = uri ? fileURLToPath(uri) : process.cwd();
      supportsBreadcrumbs =
        !!params.capabilities?.textDocument?.documentSymbol?.dynamicRegistration;
      send({
        id,
        result: {
          capabilities: {
            textDocumentSync: {
              openClose: true,
              change: supportsBreadcrumbs ? 1 : 0,
              save: true,
            },
          },
        },
      });
    } else if (method === "initialized") {
      timer = setInterval(poll, 4000);
      poll();
    } else if (method === "textDocument/didOpen") {
      const uri = params.textDocument.uri;
      if (uri.startsWith("file:")) {
        open.add(uri);
        recordEnd(uri, params.textDocument.text);
      }
      poll();
    } else if (method === "textDocument/didChange") {
      const uri = params.textDocument.uri;
      if (open.has(uri)) recordEnd(uri, params.contentChanges.at(-1)?.text);
    } else if (method === "textDocument/documentSymbol") {
      const uri = params.textDocument.uri;
      const owner = breadcrumbOwners.get(uri);
      const end = documentEnds.get(uri);
      const start = { line: 0, character: 0 };
      const location = {
        range: { start, end },
        selectionRange: { start, end: start },
      };
      send({
        id,
        result:
          owner && end
            ? [
                {
                  name: "Better Lock",
                  kind: 1,
                  ...location,
                  children: [{ name: "🔒 " + owner, kind: 13, ...location }],
                },
              ]
            : [],
      });
    } else if (method === "textDocument/didClose") {
      setBreadcrumb(params.textDocument.uri, undefined);
      documentEnds.delete(params.textDocument.uri);
      open.delete(params.textDocument.uri);
      warnings.delete(params.textDocument.uri);
      notify("textDocument/publishDiagnostics", {
        uri: params.textDocument.uri,
        diagnostics: [],
      });
    } else if (method === "textDocument/didSave") poll();
    else if (method === "shutdown") {
      clearInterval(timer);
      send({ id, result: null });
    } else if (method === "exit") process.exit(0);
    else if (id !== undefined) send({ id, error: { code: -32601, message: "Unsupported method" } });
  }
  process.stdin.on("data", (chunk) => {
    buffer = Buffer.concat([buffer, chunk]);
    while (true) {
      const end = buffer.indexOf("\r\n\r\n");
      if (end < 0) break;
      const length = Number(
        buffer
          .subarray(0, end)
          .toString()
          .match(/(?:^|\r\n)Content-Length:\s*(\d+)/i)?.[1],
      );
      if (!Number.isSafeInteger(length) || length < 0) process.exit(1);
      const next = end + 4 + length;
      if (buffer.length < next) break;
      handle(JSON.parse(buffer.subarray(end + 4, next)));
      buffer = buffer.subarray(next);
    }
  });
  process.stdin.on("end", () => {
    ended = true;
    clearInterval(timer);
  });
}
