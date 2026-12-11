// npm installs the helper on PATH. Put the matching adapter in Zed's extension directory.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const data =
  process.platform === "darwin"
    ? path.join(os.homedir(), "Library/Application Support/Zed")
    : process.platform === "win32"
      ? path.join(process.env.LOCALAPPDATA, "Zed")
      : path.join(process.env.XDG_DATA_HOME || path.join(os.homedir(), ".local/share"), "zed");
const dest = path.join(data, "extensions/installed/better-lock-lsp");
if (fs.lstatSync(dest, { throwIfNoEntry: false })?.isSymbolicLink())
  throw Error(
    "Remove the Better Lock dev extension in Zed before installing the packaged extension.",
  );
fs.mkdirSync(dest, { recursive: true });
for (const name of ["extension.wasm", "extension.toml"]) {
  const temp = path.join(dest, name + "." + process.pid);
  fs.copyFileSync(path.join(__dirname, name), temp);
  fs.renameSync(temp, path.join(dest, name));
}
