# Tovio Code

Tovio Code is a fork of [T3 Code](https://github.com/pingdotgg/t3code) that adds TOVIO version control to the coding agent workspace. It builds on T3 Code's desktop, web, and mobile clients and works with the agent providers you've already configured.

The fork is where we develop and test the TOVIO workflows. We hope to contribute useful pieces back to the official T3 Code project where they fit its roadmap and contribution process.

## What the fork adds

- Open and clone TOVIO repositories, work on lanes, and inspect and save changes alongside existing Git workflows.
- Save agent work locally or share it for review in Tovio Cloud. The task preview can prepare a lane, write the commit message, and publish the task's changes.
- Rewind chat turns using TOVIO checkpoints and choose whether to attach eligible agent prompts and replies to a saved change. TOVIO policy and your current access govern protected content.

Feature availability depends on the CLI and server capabilities. See [TOVIO and Tovio Cloud setup](./docs/user/source-control.md#tovio-and-tovio-cloud) for the preview flags, transcript levels, and review requirements.

## Try the fork

Tovio Code is available as a source preview on the integration branch. [Install Vite+](#install-vp), then clone and install the fork:

```sh
git clone --branch codex/tovio-integration https://github.com/bghtrbb/t3code.git tovio-code
cd tovio-code
vp i
```

Put a compatible TOVIO CLI on the server machine's `PATH`. Run `tovio --json integration capabilities` and check for `version: 1` and `vcs: true` in the result. Install and sign in to an [agent provider](./docs/user/install.md) on that machine if you want to run agent tasks.

Start the web preview with its own data directory:

```sh
T3CODE_ENABLE_TOVIO=1 vp run dev --home-dir .t3/tovio-preview --no-seed
```

On Windows PowerShell:

```powershell
$env:T3CODE_ENABLE_TOVIO = "1"
vp run dev --home-dir .t3/tovio-preview --no-seed
```

Open the pairing URL printed by the dev runner, then open a TOVIO repository as a project. For Electron development, use `vp run dev:desktop` with the same flag and a separate preview data directory. See [development setup](./docs/operations/development.md#choosing-a-dev-process) for the desktop and mobile clients.

Official T3 Code installers and packages are available from [T3 Code's download page](https://t3.codes/download).

## Documentation

Full docs live in [docs/](./docs). There's no docs site yet.

- [FAQ](./docs/user/faq.md)
- [Install and first run](./docs/user/install.md)
- [Permission modes](./docs/user/permission-modes.md)
- [Keyboard shortcuts](./docs/user/keybindings.md)
- [Project settings](./docs/user/project-settings.md)
- [Appearance preferences](./docs/user/appearance.md)
- [Remote access from a phone or another machine](./docs/user/remote-access.md)
- [Connect Claude Code, Codex, ChatGPT and other agents over MCP](./docs/user/outside-agents.md)
- [Keeping app and server in sync](./docs/user/updating.md)
- [Source control integrations](./docs/user/source-control.md)
- Multiple accounts: [Codex](./docs/user/providers-codex.md) · [Claude](./docs/user/providers-claude.md)
- [Run T3 Code as a background service](./docs/user/background-service.md)

Building from source? Start at [docs/internals/overview.md](./docs/internals/overview.md).

## Development and contributions

Use `origin` for this fork and [`upstream`](https://github.com/pingdotgg/t3code) for the official repository. Keep Tovio changes on the integration branch so they can be reviewed and rebased as upstream changes.

### Install `vp`

T3 Code uses Vite+ so you'll need to install the global `vp` command-line tool.

#### macOS / Linux

```bash
curl -fsSL https://vite.plus | bash
```

#### Windows

```bash
irm https://vite.plus/ps1 | iex
```

Checkout their getting started guide for more information: https://viteplus.dev/guide/

For fork issues, use the [Tovio Code issue tracker](https://github.com/bghtrbb/t3code/issues). For proposed upstream changes, follow [T3 Code's contribution guide](https://github.com/pingdotgg/t3code/blob/main/CONTRIBUTING.md).

Tovio Code retains T3 Tools Inc.'s copyright and the [MIT license](./LICENSE).
