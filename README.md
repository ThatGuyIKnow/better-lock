![Better Lock’s box keeper and quote of the day](docs/banner.png)

# Better Lock

See who’s editing each section of a paper. Claim a section on the website, or accept a lock when your editor asks after a saved change. Locks belong to a branch. A **Lock paper** notice warns collaborators across that branch while preserving individual section locks.

## Start a lab server

From this checkout, run `docker compose up -d --build`. Open the site at `http://localhost:3000`, or point your HTTPS reverse tunnel there. Visit `/admin` to set the admin password and generate one collaborator key per person.

On the overview, choose **Connect repository**, paste its Git URL, and select the folder to track. For `sections/*.tex`, choose `sections` and depth `0`. For private papers, give the container read-only Git access. Collaborators share access to the projects on this server.

## Editor setup

- **Zed** — With Git and Node.js 22.13+ installed, run the command below and restart Zed. For TeX files, install Zed’s LaTeX extension too.

  ```sh
  npm install --global https://github.com/ThatGuyIKnow/better-lock/releases/download/editors-v0.2.0/better-lock-zed-0.4.0.tgz
  ```

- **VS Code and VSCodium** — Download the [Better Lock VSIX](https://github.com/ThatGuyIKnow/better-lock/releases/download/editors-v0.2.0/better-lock.vsix), then run **Extensions: Install from VSIX…** in the Command Palette. Open the paper checkout in a trusted workspace with Git installed.

For either option, save your server URL and the key from your lab admin in `~/.config/better-lock/client.json` (or `$XDG_CONFIG_HOME/better-lock/client.json` when set). Keep this file readable only by you.

```json
{"server":"https://locks.example.org","token":"YOUR_COLLABORATOR_KEY"}
```

## While editing

- Only projects added on the website participate. Your editor takes existing changes as its baseline. After a subsequent edit, choose **Lock file** or **Keep editing without a lock** in the editor popup. Dismissing it also leaves the section unlocked.
- A collaborator’s lock produces an editor warning with their name. The website shows how long they’ve held it. Project settings let you set an overdue-lock reminder.
- After a push, an automatic lock enters a cooldown (five minutes by default). Another edit keeps it active. A manual website lock lasts until its owner releases it on the website.

[Development and editor tests](docs/development.md)
