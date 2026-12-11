# Development

Use Node.js 22.13 or newer. Run `npm ci`, `npm test`, and `npm start` from the checkout. Browser source lives in `web/`, with shared colors and layout variables in `web/styles/theme.css`. Run `npm run build:web` after frontend changes. To rebuild the bundled password module, run `npm run build:crypto`.

The server and editor share repository and scope rules. Zed, VS Code and VSCodium all run the Git synchronization and language-server code in `editor/` through `lsp.js`.

## Editor workbench

On Linux x86-64, open `ide-plugins/workbench/` and run `pixi run test-editors` in a graphical session. Pixi prepares Node and Git, fetches and verifies both desktop editors, packages the VSIX and exercises it in each editor with a temporary checkout, server, credentials and profile. Run `pixi run setup` to install the extension in both workbench profiles, then `pixi run code` or `pixi run codium` to open one. Binaries and profiles stay in this folder.

For the VSIX alone, run `npm ci && npm run package` from `ide-plugins/vscode/`. The result is `better-lock.vsix`.

To package Zed, install Rust with rustup, run `rustup target add wasm32-wasip2`, then `bash ide-plugins/zed/package.sh` from the checkout. The resulting npm tarball includes the compiled adapter and the matching language server. Its install script places the adapter in Zed’s user extension directory. Zed finds the helper on the npm global bin path. For development, run `npm link` from the checkout and select `ide-plugins/zed/` with **zed: install dev extension**.
