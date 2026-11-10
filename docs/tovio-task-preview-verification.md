# Tovio task workflow: Windows local preview

Observed on 2026-11-07. This preview uses a locally built Tovio CLI with `task_workflow: 1` and both
T3 opt-in server flags. The hosted adapter was checked locally. Staging deployment and the official
release remain paused. The local review tests use a disposable native server, not Tovio Cloud staging.

## What passed

| Surface             | Observed behavior                                                                                                                                                                                                                                                                                                                                                             |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Live T3 Code agent  | An intermediate completed turn did not commit. T3 prepared a named task lane. A plain-language request to save locally produced a commit without publication. A follow-up clarification did not create a new completion intent or commit.                                                                                                                                     |
| Protected rewind    | The browser's **Edit from here → Revert files too** removed an added file, restored a deleted file and restored ordinary and protected file contents byte for byte. The original prompt returned to the composer.                                                                                                                                                             |
| Transcript          | The saved change resolved to an `observed_sealed` session containing the visible prompt and the final agent reply. The protected fixture's body did not appear in the T3 profile or the Tovio metadata and object files.                                                                                                                                                      |
| Local undo          | The browser's **Undo task locally** restored the files through a new commit. The separate author/reviewer journey confirmed that undo did not alter the shared proposal pin.                                                                                                                                                                                                  |
| Local native review | A separate author and reviewer used the real native server over pinned TLS. The exact published task receipt opened the proposal, a later task updated the same proposal, and the previous displayed review decision was rejected. A fresh review could approve or request changes. The CLI rejected a mismatched origin binding.                                             |
| Regression checks   | Six native task tests covered checkpoint drift, interrupted receipts, sealing, local undo, dirty sync deferral and sibling-lane isolation. The 24 native review route tests and the existing two-identity protected review journey passed. Focused T3 tests covered the task workflow, writer isolation, provider startup and finalization, Git and source control discovery. |
| Client              | Web production build and server, web and mobile type checks passed. The desktop-sized web layout and 480 px web layout were captured. No native mobile device or simulator was used.                                                                                                                                                                                          |

## Reproduce locally

Run the [local journey](../scripts/verification/tovio-task-local.mjs) from the fork checkout using
Node 26, the installed Codex CLI and Chrome. Set `T3_TASK_CLI` to the candidate executable and
`T3_TASK_CODEX_DIR` to the directory containing `codex.exe`, then pass a new absolute evidence
directory. The journey creates its own profile, identity and repository. Its reports and screenshots
are separate from the working repository. It closes the test server when finished.

```powershell
node scripts/verification/tovio-task-local.mjs C:/t3check/task-local-verification
```

The [preview launcher](../scripts/verification/start-tovio-task-preview.ps1) runs the fork on
`127.0.0.1:3792` by default with a separate `T3Code-TOVIO/task-preview` profile. Pass the same
candidate as `-CliPath`. It opens the local pairing page without printing its code. This preview does
not share the existing T3 Code settings database. See the [user guide](user/source-control.md) for
the target-lane, automation and transcript settings.

The observed live journey used CLI SHA-256
`474d47a9d2a9630b0cdd8be16ee6b4faff7857a7e0f34917069da37b54e2e0cf`.
This is a Windows development build, not a distributed release artifact.

## Remaining evidence for release

Run the hosted author/reviewer journey after the adapter is deployed through Tovio Cloud CI to
staging. Native mobile and full interruption/restart evidence remain open. The focused CLI Clippy
check passed with `clippy::missing_const_for_thread_local` suppressed for the existing Rust 1.98
diagnostics on already-constant initializers. Aikido and CodeScene could not authenticate on this host.
