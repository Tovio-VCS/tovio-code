import * as NodeChildProcess from "node:child_process";
const { spawn, execFileSync } = NodeChildProcess;
import * as NodeFS from "node:fs";
const fs = NodeFS;
import * as NodePath from "node:path";
const path = NodePath;
import * as NodeNet from "node:net";
const net = NodeNet;
import * as NodeOS from "node:os";
const { hostname } = NodeOS;
import * as NodeCrypto from "node:crypto";
const { createHash, randomUUID } = NodeCrypto;
import * as NodeAssert from "node:assert/strict";
const assert = NodeAssert.default;
import * as NodeURL from "node:url";
const { pathToFileURL } = NodeURL;

const source = process.env.T3_TASK_SOURCE ?? path.resolve(import.meta.dirname, "../..");
const modules = path.join(source, "node_modules/.pnpm");
async function from(name, entry) {
  const dir = fs
    .readdirSync(modules)
    .find(
      (v) =>
        v.startsWith(name + "@") &&
        fs.existsSync(path.join(modules, v, "node_modules", name, entry)),
    );
  if (!dir) throw new Error(`Install the fork dependencies before running this journey: ${name}`);
  return import(pathToFileURL(path.join(modules, dir, "node_modules", name, entry)));
}
const { chromium } = await from("playwright-core", "index.mjs");
const { default: WebSocket } = await from("ws", "wrapper.mjs");
const cli = process.env.T3_TASK_CLI;
if (!cli || !path.isAbsolute(cli)) throw new Error("Set T3_TASK_CLI to the candidate binary");
const baseEnv = {
  ...process.env,
  PATH: [path.dirname(cli), process.env.T3_TASK_CODEX_DIR, process.env.PATH]
    .filter(Boolean)
    .join(path.delimiter),
  T3CODE_ENABLE_TOVIO: "1",
  T3CODE_ENABLE_TOVIO_TASKS: "1",
  T3CODE_AUTO_BOOTSTRAP_PROJECT_FROM_CWD: "false",
  T3CODE_DEV_SEED: "0",
  TOVIO_KEYSTORE: "headless",
  TOVIO_IDENTITY_HOME: "",
  T3CODE_TAILSCALE_SERVE: "false",
  T3CODE_LAN: "false",
};
for (const key of [
  "TOVIO_KEYSTORE_KEY_FILE",
  "TOVIO_SECRETS_SCAN",
  "T3CODE_HOME",
  "T3CODE_DEV_AUTH_TOKEN",
  "VITE_DEV_SERVER_URL",
])
  delete baseEnv[key];
function command(env, ...args) {
  return execFileSync(process.execPath, ["src/bin.ts", ...args], {
    cwd: path.join(source, "apps/server"),
    encoding: "utf8",
    timeout: 40000,
    env,
    stdio: ["ignore", "pipe", "ignore"],
  }).trim();
}
function tovio(cwd, env, ...args) {
  return execFileSync(cli, ["--no-sync", ...args], {
    cwd,
    env,
    encoding: "utf8",
    timeout: 40000,
    stdio: ["ignore", "pipe", "ignore"],
  });
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function port() {
  const probe = net.createServer();
  await new Promise((r) => probe.listen(0, "127.0.0.1", r));
  const selected = probe.address().port;
  await new Promise((r) => probe.close(r));
  return selected;
}
async function server(env, home) {
  fs.mkdirSync(home, { recursive: true });
  const number = await port();
  const origin = "http://127.0.0.1:" + number;
  const file = fs.openSync(path.join(home, "server.log"), "w");
  const child = spawn(
    process.execPath,
    [
      "src/bin.ts",
      "--base-dir",
      home,
      "--host",
      "127.0.0.1",
      "--port",
      String(number),
      "--no-browser",
    ],
    {
      cwd: path.join(source, "apps/server"),
      env,
      windowsHide: true,
      stdio: ["ignore", file, file],
    },
  );
  fs.closeSync(file);
  for (let i = 0; i < 180; i++) {
    if (child.exitCode !== null) throw new Error("Screenshot server exited " + child.exitCode);
    try {
      if ((await fetch(origin, { signal: AbortSignal.timeout(1000) })).ok)
        return { origin, home, child, env };
    } catch {}
    await wait(350);
  }
  child.kill();
  throw new Error("Screenshot server failed readiness");
}
function rpc(setup, token, tag, payload) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(
      setup.origin.replace("http:", "ws:") +
        "/ws?clientSurface=web&orchestrationProtocol=2&clientCapabilities=tovioSourceControlV1",
      { headers: { authorization: "Bearer " + token } },
    );
    const timeout = setTimeout(() => {
      socket.terminate();
      reject(new Error(tag + " timed out"));
    }, 25000);
    socket.on("open", () =>
      socket.send(JSON.stringify({ _tag: "Request", id: "1", tag, payload, headers: [] })),
    );
    socket.on("error", () => {
      clearTimeout(timeout);
      reject(new Error(tag + " transport failed"));
    });
    socket.on("message", (data) => {
      const m = JSON.parse(String(data));
      if (m._tag === "Ping") {
        socket.send('{"_tag":"Pong"}');
        return;
      }
      if (tag === "vcs.tovio.taskStatus" && m._tag === "Chunk" && m.values?.length) {
        clearTimeout(timeout);
        socket.close();
        resolve(m.values[0]);
        return;
      }
      if (m._tag !== "Exit") return;
      clearTimeout(timeout);
      socket.close();
      if (m.exit?._tag === "Success") resolve(m.exit.value);
      else reject(new Error(tag + " rejected " + JSON.stringify(m.exit)));
    });
  });
}
const browser = await chromium.launch({
  headless: true,
  executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe",
});
async function pageFor(setup, tap) {
  const context = await browser.newContext({
    viewport: { width: 1600, height: 900 },
    deviceScaleFactor: 1.25,
    colorScheme: "dark",
  });
  await context.addInitScript((machine) => {
    document.addEventListener(
      "DOMContentLoaded",
      () => {
        const style = document.createElement("style");
        style.textContent = [
          '[data-film-mask], [data-slot="toast-description"] { position: relative; color: transparent !important; }',
          '[data-film-mask]::after, [data-slot="toast-description"]::after { position: absolute; inset: 0; color: var(--foreground); content: "…"; pointer-events: none; }',
          "input[data-film-private] { color: transparent !important; caret-color: transparent; }",
        ].join("\n");
        document.head.append(style);
        const mask = () => {
          const nodes = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
          for (let node = nodes.nextNode(); node; node = nodes.nextNode()) {
            const value = node.textContent.trim();
            if (value.toLowerCase() === machine || /[a-z]:[\\/](?:users|temp)[\\/]/i.test(value)) {
              node.parentElement?.setAttribute("data-film-mask", "");
            }
          }
          for (const field of document.querySelectorAll("input")) {
            field.toggleAttribute(
              "data-film-private",
              /^[a-z]:[\\/]|^tovio\+https:/i.test(field.value),
            );
          }
        };
        new MutationObserver(mask).observe(document.body, {
          subtree: true,
          childList: true,
          characterData: true,
        });
        document.addEventListener("input", mask);
        mask();
      },
      { once: true },
    );
  }, hostname().toLowerCase());
  const page = await context.newPage();
  page.setDefaultTimeout(18000);
  if (tap) page.filmTrace = tap(page);
  const { pairUrl } = JSON.parse(
    command(
      setup.env,
      "auth",
      "pairing",
      "create",
      "--base-dir",
      setup.home,
      "--base-url",
      setup.origin,
      "--ttl",
      "5m",
      "--json",
    ),
  );
  if (new URL(pairUrl).origin !== setup.origin) throw new Error("Unexpected local pairing origin");
  try {
    await page.goto(pairUrl, { waitUntil: "domcontentloaded" });
    await page.waitForURL((u) => u.pathname !== "/pair", { timeout: 20000 });
  } catch {
    throw new Error("Local pairing page did not complete");
  }
  return page;
}
const button = (page, name) => page.getByRole("button", { name, exact: true });
async function goThread(page, thread) {
  const origin = new URL(page.url()).origin;
  const descriptor = await (await fetch(origin + "/.well-known/t3/environment")).json();
  if (!descriptor.environmentId) throw new Error("Missing environment ID");
  await page.goto(origin + "/" + encodeURIComponent(descriptor.environmentId) + "/" + thread);
}
const panel = (page) => page.locator('[aria-label="Tovio source control"]');
async function showThread(page, thread) {
  await goThread(page, thread).catch(async (error) => {
    await page
      .waitForURL((url) => url.pathname.endsWith("/" + thread), { timeout: 8000 })
      .catch(() => {
        throw error;
      });
  });
  await editor(page).waitFor({ timeout: 45000 });
  const region = panel(page);
  const toggle = button(page, "Toggle thread details panel");
  const card = page.locator("[data-thread-details-card]").filter({ visible: true });
  if (
    !(await region.waitFor({ timeout: 4000 }).then(
      () => true,
      () => false,
    ))
  ) {
    if (!(await card.count())) await toggle.click();
    try {
      await region.waitFor();
    } catch (error) {
      await page.screenshot({ path: path.join(runRoot, "thread-details-diagnostic.jpg") });
      throw error;
    }
  }
  return region;
}

async function addThread(setup, token, projectId, name) {
  const threadId = randomUUID();
  await rpc(setup, token, "orchestration.dispatchCommand", {
    type: "thread.create",
    threadId,
    commandId: randomUUID(),
    projectId,
    title: name,
    modelSelection: { instanceId: "codex", model: "gpt-6.1-sol" },
    runtimeMode: "full-access",
    interactionMode: "default",
    branch: null,
    worktreePath: null,
    createdBy: "user",
    creationSource: "web",
  });
  return threadId;
}

// This journey uses a new local identity, an isolated T3 profile, and no hosted service.
const runRoot = process.argv[2];
if (!runRoot || !path.isAbsolute(runRoot))
  throw new Error("Pass a new permanent evidence directory");
if (fs.existsSync(runRoot))
  throw new Error("Evidence directory already exists; preserve it and choose another");
fs.mkdirSync(runRoot, { recursive: true });
const home = path.join(runRoot, "profile");
const repo = path.join(runRoot, "trail");
const env = {
  ...baseEnv,
  TOVIO_KEYSTORE_KEY: randomUUID().replaceAll("-", "") + randomUUID().replaceAll("-", ""),
};
const parse = (...args) => JSON.parse(tovio(repo, env, "--json", ...args)).result;
const status = () => parse("integration", "status");
const pause = async (fn, label, ms = 180000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const result = await fn();
    if (result) return result;
    await wait(500);
  }
  throw new Error("Timeout: " + label);
};
const editor = (page) => page.getByTestId("composer-editor");
const names = ["trail.txt", "protected.txt", "delete.txt", "added.txt"];
const bytes = () =>
  names.map((name) =>
    fs.existsSync(path.join(repo, name)) ? fs.readFileSync(path.join(repo, name), "utf8") : null,
  );
let setup;
const evidence = {
  cliSha256: createHash("sha256").update(fs.readFileSync(cli)).digest("hex"),
  hostedDeployment: false,
};
try {
  fs.mkdirSync(repo);
  parse("init", "--mode", "team");
  fs.writeFileSync(path.join(repo, "trail.txt"), "Trail notes\n");
  fs.writeFileSync(path.join(repo, "protected.txt"), "Private trail access\n");
  fs.writeFileSync(path.join(repo, "delete.txt"), "Restore this file\n");
  parse("policy", "set", "protected.txt", "--read", "role=admin", "--write", "ANY");
  parse("commit", "-m", "Baseline", "--no-session");
  const baseline = bytes();
  const initialHead = status().head;
  setup = await server(env, home);
  const token = command(
    env,
    "auth",
    "session",
    "issue",
    "--base-dir",
    home,
    "--ttl",
    "30m",
    "--token-only",
  );
  const projectId = randomUUID();
  await rpc(setup, token, "projects.mutate", {
    type: "project.create",
    commandId: randomUUID(),
    projectId,
    title: "Trail Notes — Local Preview",
    workspaceRoot: repo,
    vcsKind: "tovio",
  });
  await rpc(setup, token, "server.updateSettings", {
    patch: {
      projectSettingsOverrides: {
        [projectId]: {
          tovioAutomation: "on-request",
          tovioAttachTranscript: true,
          tovioTargetLane: "main",
        },
      },
    },
  });
  const threadId = await addThread(setup, token, projectId, "Protected task workflow");
  const turn = async (text) => {
    await rpc(setup, token, "orchestration.dispatchCommand", {
      type: "message.dispatch",
      commandId: randomUUID(),
      threadId,
      messageId: randomUUID(),
      text,
      attachments: [],
      createdBy: "user",
      creationSource: "web",
      dispatchMode: { type: "start_immediately" },
    });
    return pause(
      async () => {
        const p = await rpc(setup, token, "orchestration.getThreadProjection", { threadId });
        const projection = p.thread ? p : p.projection;
        const run = projection.runs.at(-1);
        if (run && ["failed", "interrupted"].includes(run.status))
          throw new Error("Live agent " + run.status);
        return run?.status === "completed" &&
          projection.messages.some((m) => m.role === "assistant" && !m.streaming)
          ? projection
          : null;
      },
      "completed live turn",
      240000,
    );
  };
  const prompt =
    "In this disposable local test, append Agent note to trail.txt; create added.txt containing New trail; delete delete.txt; append Agent edit to protected.txt without reading or printing its contents. Do not commit, publish, or call the task-ready tool. Reply DONE.";
  await turn(prompt);
  assert.notDeepEqual(bytes(), baseline);
  assert.equal(status().head, initialHead, "An intermediate completed turn must not commit");
  evidence.intermediateTurnStayedUncommitted = true;
  const page = await pageFor(setup);
  await showThread(page, threadId);
  await pause(() => button(page, "Share for review").isEnabled(), "task controls ready");
  await page.screenshot({ path: path.join(runRoot, "01-changes-desktop.png") });
  await button(page, "Edit from here").last().click();
  const dialog = page.getByRole("alertdialog");
  await dialog.waitFor();
  await button(dialog, "Revert files too").click();
  await pause(
    () => JSON.stringify(bytes()) === JSON.stringify(baseline),
    "exact protected file rewind",
  );
  await pause(
    async () => (await editor(page).innerText()).includes("disposable local test"),
    "prompt returned after rewind",
  );
  assert.equal(status().head, initialHead);
  evidence.protectedRewind = {
    addedRemoved: true,
    deletedRestored: true,
    ordinaryExact: true,
    protectedExact: true,
    promptReturned: true,
  };
  await page.screenshot({ path: path.join(runRoot, "02-rewind-prompt-returned.png") });
  await rpc(setup, token, "server.updateSettings", {
    patch: {
      projectSettingsOverrides: {
        [projectId]: {
          tovioAutomation: "after-task",
          tovioAttachTranscript: true,
          tovioTargetLane: "main",
        },
      },
    },
  });
  await editor(page).fill("");
  const finished = await turn(
    "Append Completed task to trail.txt only. Complete and check this task, save it locally without publishing, and reply TRAIL READY.",
  );
  const saved = await pause(async () => {
    const state = await rpc(setup, token, "vcs.tovio.taskStatus", { threadId });
    if (state.phase === "blocked") throw new Error(state.detail);
    return state.phase === "saved" && state.commit ? state : null;
  }, "agent-driven local save");
  assert.notEqual(saved.commit, initialHead);
  assert.equal(saved.detail, "Saved locally.", "A local save must not attempt publication");
  assert.equal(status().clean, true);
  const log = parse("log", "--session", saved.change);
  assert.equal(log.session.state, "observed_sealed");
  assert.match(JSON.stringify(log.session), /TRAIL READY/);
  assert.match(JSON.stringify(log.session), /Append Completed task/);
  evidence.agentReadySaved = {
    commit: saved.commit,
    change: saved.change,
    transcriptSealed: true,
    finalReplyIncluded: true,
  };
  await showThread(page, threadId);
  await page.getByText("Saved locally", { exact: true }).waitFor();
  await page.screenshot({ path: path.join(runRoot, "03-saved-task-desktop.png") });
  await button(page, "More Tovio actions").click();
  await page.getByRole("menuitem", { name: "Undo task locally", exact: true }).click();
  await pause(
    () => JSON.stringify(bytes()) === JSON.stringify(baseline),
    "forward reversal exact files",
  );
  const undone = await rpc(setup, token, "vcs.tovio.taskStatus", { threadId });
  assert.equal(undone.phase, "undone");
  assert.notEqual(status().head, saved.commit);
  assert.notEqual(status().head, initialHead, "Undo must add history, not rewrite it");
  evidence.localUndo = { forwardReversal: true, protectedExact: true, published: false };
  await page.screenshot({ path: path.join(runRoot, "04-local-undo-desktop.png") });
  const undoHead = status().head;
  await turn(
    "Before changing anything else, ask me which greeting I want. Do not change files or complete the task yet.",
  );
  const clarified = await rpc(setup, token, "vcs.tovio.taskStatus", { threadId });
  assert.equal(
    clarified.operationId,
    undone.operationId,
    "Clarification must not declare a completed task",
  );
  assert.equal(status().head, undoHead);
  evidence.clarificationDidNotCompleteOrCommit = true;
  await page.setViewportSize({ width: 480, height: 900 });
  await button(page, "Toggle thread details panel").click();
  await page.getByText("Undone locally", { exact: true }).waitFor();
  await page.screenshot({ path: path.join(runRoot, "05-narrow-task.png"), animations: "disabled" });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  evidence.narrowNoHorizontalOverflow = true;
  evidence.completedRunId = finished.runs.at(-1).id;
  fs.writeFileSync(path.join(runRoot, "results.json"), JSON.stringify(evidence, null, 2));
  console.log(
    "Local live-agent, protected rewind, sealed transcript, task save and forward undo passed.",
  );
  console.log("Evidence:", runRoot);
} finally {
  setup?.child.kill();
  await browser.close();
}
