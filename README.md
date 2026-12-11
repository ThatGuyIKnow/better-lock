# Better Lock

Coordinate edits to a paper across Git branches and collaborators. The web app lists files at a configured folder depth, shows who owns each lock, and remembers repositories in the current browser. Zed claims files with local Git changes and warns when another collaborator owns a file you open.

## Run on your homelab

From this checkout, on the homelab:

```sh
docker compose up -d --build
```

Open `/admin` (**Manage keys**) and set the first admin password. Use at least 10 characters. The first visitor to complete setup sets it. The browser encrypts each password submission with HPKE (ML-KEM-768, HKDF-SHA-256 and AES-256-GCM) using a single-use public key from the HTTPS server. The server stores a salted scrypt verifier. HTTPS authenticates the site and its JavaScript. Generate your own collaborator key the same way as everyone else’s. After setup, enter the admin password in **Manage keys** to view active keys and their ages. Choose **Revoke** to disable a key in the browser and Zed and release its locks, or click **Generate new key** to issue one. The name is optional. Each click creates a separate instance-wide key, and leaving the management screen clears the password. Optionally paste the collaborator’s GitHub profile URL while issuing the key. Send the resulting private sign-in link to the collaborator. Opening it validates and saves the key in their browser. The screen also provides the raw key for Zed. Anyone holding the link can use that key. Create one key per person. Use the same key in that person's browser and Zed setup. All keyholders share a trusted workspace and can inspect repositories accessible to the server's Git credentials.

Point your HTTPS reverse tunnel at `http://127.0.0.1:3000` when the tunnel agent runs on the Docker host. If the agent runs in another container, join it to the Compose network and target `http://better-lock:3000`. Open the **public** address in your browser. The app uses relative asset and API URLs and needs no public hostname setting or forwarded-header configuration. The tunnel must pass the Authorization header. For a path prefix, publish a trailing-slash URL such as `https://lab.example/locks/` and strip `/locks` before forwarding.

The Alpine image runs as a non-root user and installs Node.js, Git, and CA certificates. It has no npm runtime dependencies or separate database container. The named volume at `/data` holds SQLite state and shallow Git caches. Keep this volume when replacing the container. To use your own registry, build and push from a machine that has registry credentials:

```sh
docker buildx build --platform linux/amd64,linux/arm64 \
  -t registry.example.org/team/better-lock:0.1.0 --push .
```

On the homelab replace `build: .` in the Compose file with `image: registry.example.org/team/better-lock:0.1.0` and run `docker compose up -d`.

## Connect a paper

Open the repository URL on the site, enter your collaborator key, and save the folder and depth. The server stores one shared setting per repository in SQLite. Use **Folder settings** to change it. Saving these settings opts the repository in for the lab. Zed compares the registered list locally before scanning changes. For an unregistered checkout it sends only the authenticated list request, with no repository URL or filenames.

Depth is exact. Zero selects direct files such as `sections/methods.tex`. One selects files such as `sections/results/table.tex`. Use `.` for the repository root. The server lists regular tracked files, across all extensions, and temporarily includes locally added files claimed by Zed. Remote inventory refreshes within one minute.

HTTPS, SSH, SCP-style clone addresses, and bare host/owner/repo strings share one lock namespace. GitHub and Bitbucket links into a repository and GitLab subgroup and `/-/` URLs are supported. GitHub names are case-insensitive. Other hosts retain path casing. To enable your own HTTPS Git host, set the container's `GIT_HOSTS` to a comma-separated allowlist of hostnames, including any public hosts you still want. Use the actual host, rather than a local SSH alias.

For a private repository, provision **read-only HTTPS Git credentials** for the container's app user. For example, mount a restricted netrc file at `/home/app/.netrc:ro`, readable by that user. The branch selector opens on the default branch. Each published branch shows its own file tree and locks. Keys for Better Lock and credentials for the Git host are separate.

Project settings let you set a lock-age warning in minutes, hours, or days. Zero disables it. The website and Zed warn about overdue locks on the branch you are viewing. Dismissing a notice leaves the lock in place. Project settings also store a shared nickname and starting branch. Clear the starting branch to use the Git default. Explicit links and remembered branches take precedence. The browser remembers the last branch opened for each saved repository. Repository and branch links can be bookmarked, shared, and refreshed. The browser remembers your validated access key on this site until its site data is cleared. The profile assigned when the operator issues the key applies throughout the lab. File rows show how long each lock has been held. Only **Manage keys** shows how long ago each key was issued. Older records with no timestamp show an unknown age.

Choose the branch, then click **Lock** to claim a file on that branch. **Unlock** immediately releases your claims on that file. Zed can claim it again after a further edit. A website lock persists through pushes until you unlock it on the website. **Keep locked** adds a manual claim alongside your existing Zed claim so you can keep working after pushing. The web view refreshes lock ownership every five seconds.

## Install the Zed extension

On **each editor machine**, install Node.js 22.13 or newer, npm, Git, Rust via rustup, Zed, and Zed's LaTeX extension for TeX/BibTeX support. From this application's checkout:

```sh
npm link
better_lock_config="${XDG_CONFIG_HOME:-$HOME/.config}/better-lock"
mkdir -p "$better_lock_config"
(umask 077; touch "$better_lock_config/client.json")
chmod 600 "$better_lock_config/client.json"
```

Edit that file with your server address and private key:

```json
{"server":"https://locks.example.org","token":"YOUR_COLLABORATOR_KEY"}
```

Use the public tunnel URL, including any path prefix. Loopback HTTP is supported for local testing. In Zed, run **zed: install dev extension** and select this checkout's **zed/** folder. Keep the checkout in place so the linked helper remains available. The extension starts alongside language servers for LaTeX, BibTeX, Markdown, JSON, and Plain Text. Open the paper checkout as a Zed worktree and open a supported file. The helper monitors all in-scope files in that checkout.

For paper repositories using a remote other than origin, set the remote in the paper checkout:

```sh
git config --local betterlock.remote upstream
```

The helper checks on open, save, and about every four seconds. It sees saved working-tree edits, staged files, new nonignored files, and files touched by commits on named local branches that have not reached the configured remote's tracking refs. Opening someone else's locked file on the same branch shows an IDE notification with the lock owner's name and a Dismiss button. To mark its tab while the conflict exists, enable both `tabs.file_icons` and `tabs.show_diagnostics: "all"` in Zed settings. These native tab indicators also show other language-server warnings and errors. Automatic locking of working-tree edits requires a named branch. Automatic claims are independent per checkout and branch. On its first sync, each checkout records existing local changes as a baseline. Further edits can claim files. A clean report starts a server-side release cooldown, five minutes by default. Change it in **Project settings**, or set it to zero for immediate release. New work cancels a pending release. If Zed stops its language server, a background helper continues checking the registered checkout while that editor process is open. After Zed closes, it finishes syncing outstanding automatic claims.

For a lock label below the editor tabs, set `languages.LaTeX.document_symbols` to `"on"` in Zed settings. Better Lock adds a document symbol spanning the file while another collaborator holds the lock on the current branch. Zed also uses these symbols in its outline. When a LaTeX section or algorithm covers the same range, the lock label and the section title can compete for the same breadcrumb position.

Locks are advisory. Unsaved editor buffers are outside Git's view. If the laptop sleeps immediately after pushing, the server also checks the remote branch for the last reported file contents and starts the cooldown when it confirms the match. Unreported edits reconcile on the next helper sync. Reopen the same checkout when connected to reconcile them. Local tracking refs reflect your most recent fetch or push.

The browser source lives in `web/`. Edit the shared palette, type and layout variables in `web/styles/theme.css` and the feature styles alongside it. Run `npm ci` and `npm run build:web` after frontend edits. The server serves the bundled files in `public/` under content-hashed URLs. Docker uses those bundles directly.

The HTTP entry point is `server.js`. Project settings, checkout synchronization, lock transactions, release checks and static assets live in `server/`. The Zed executable remains `lsp.js`, with Git inspection, synchronization and the language-server protocol in `editor/`.

The shared HPKE browser/server bundle is checked in. To rebuild after updating its pinned dependencies, run `npm ci && npm run build:crypto`.

## Development

```sh
npm test
cargo check --manifest-path zed/Cargo.toml
npm run user -- "Local author"
npm start
```

The integration test uses Git, OpenSSL, and loopback sockets. It serves a temporary Git repository over HTTPS and exercises lock contention, Zed protocol warnings, staging, commits, pushes, and release. A native server defaults to 127.0.0.1:3000. Set HOST, PORT, and DATA_DIR to override.
