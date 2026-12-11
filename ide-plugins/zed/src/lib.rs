use zed_extension_api as zed;

struct BetterLock;

impl zed::Extension for BetterLock {
    fn new() -> Self {
        Self
    }

    fn language_server_command(
        &mut self,
        _: &zed::LanguageServerId,
        worktree: &zed::Worktree,
    ) -> zed::Result<zed::Command> {
        Ok(zed::Command {
            command: worktree
                .which("better-lock-lsp")
                .ok_or("Install the Better Lock Zed package and make its npm bin directory visible to Zed")?,
            args: vec![],
            env: worktree.shell_env(),
        })
    }
}

zed::register_extension!(BetterLock);
