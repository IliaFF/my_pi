#!/usr/bin/env node
// Real extensions and processes with an offline model. Each case gets a fresh session.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { pathToFileURL, fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";

const modules = resolve(process.argv[2]);
const scenario = process.argv[3];
if (!scenario) {
  for (const order of ["goal-first", "background-first"]) {
    for (const name of ["success", "failure", "timeout", "cancel", "multiple", "long", "fast", "reload", "no-wake", "silent", "normal", "other-source"]) {
      const result = spawnSync(process.execPath, [fileURLToPath(import.meta.url), modules, name, order], {
        encoding: "utf8", timeout: 25_000,
      });
      assert.equal(result.status, 0, `${name}/${order}: ${result.error ?? ""}\n${result.stdout}\n${result.stderr}`);
      process.stdout.write(result.stdout);
    }
  }
  process.exit(0);
}
const home = mkdtempSync(join(tmpdir(), "pi-background-goal-"));
process.env.HOME = home;
process.env.PI_CODING_AGENT_DIR = home;
process.env.PI_OFFLINE = "1";
let network = 0;
globalThis.fetch = async () => { network++; throw new Error("Network forbidden in background goal test"); };
const url = path => pathToFileURL(path).href;
const core = join(modules, "@earendil-works/pi-coding-agent/dist");
const { createAgentSession, ModelRuntime, SessionManager, SettingsManager } = await import(url(join(core, "index.js")));
const { loadExtensions } = await import(url(join(core, "core/extensions/loader.js")));
const { createEventBus } = await import(url(join(core, "core/event-bus.js")));
const { createAssistantMessageEventStream } = await import(url(join(modules, "@earendil-works/pi-ai/dist/utils/event-stream.js")));
const paths = [join(modules, "pi-goal-x/extensions/goal.ts"), join(modules, "pi-background-tasks/dist/extensions/background-tasks.js")];
if (process.argv[4] === "background-first") paths.reverse();
const events = createEventBus();
const busyEvents = [];
events.on("pi-goal:busy", value => busyEvents.push(value));
const model = { id: "offline", provider: "offline", name: "Offline", api: "openai-completions",
  baseUrl: "https://offline.invalid", reasoning: false, maxTokens: 1024, contextWindow: 200_000,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } };
const assistant = content => ({ role: "assistant", api: model.api, provider: model.provider, model: model.id,
  usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
  content, stopReason: content[0].type === "toolCall" ? "toolUse" : "stop", timestamp: Date.now() });
const errors = [];
const realNow = Date.now;
let clockOffset = 0;
Date.now = () => realNow() + clockOffset;
let session, calls = 0, loaded;
const tool = (name, args) => ({ type: "toolCall", id: `${name}-${calls}`, name, arguments: args });
const until = async fn => {
  const end = realNow() + 10_000;
  while (realNow() < end) { if (fn()) return; await delay(20); }
  throw new Error(`Background goal test deadline exceeded: ${JSON.stringify({ calls, errors,
    messages: session.agent.state.messages.filter(m => m.role !== "system").slice(-3) })}`);
};
const notifications = () => session.agent.state.messages.filter(m => m.customType === "background-task-notification");
try {
  loaded = await loadExtensions(paths, home, events);
  assert.deepEqual(loaded.errors, []);
  const runtime = await ModelRuntime.create({ authPath: join(home, "auth.json"), modelsPath: null,
    modelsStorePath: join(home, "models-store.json"), allowModelNetwork: false, refreshOnCreate: false });
  runtime.getAuth = async () => ({ auth: { apiKey: "offline-fixture" } });
  const gates = [join(home, "release-0"), join(home, "release-1")];
  const autoWake = !["silent", "no-wake"].includes(scenario);
  const hasJob = !["normal", "other-source"].includes(scenario);
  const startArgs = index => ({
    name: `Offline check ${index}`, isAgent: false,
    command: `${JSON.stringify(process.execPath)} -e ${JSON.stringify(scenario === "fast" ? "process.exit(0)" :
      `const fs=require('node:fs');setInterval(()=>{if(fs.existsSync(${JSON.stringify(gates[index])}))process.exit(${scenario === "failure" ? 7 : 0})},20)`)}`,
    ...(scenario === "timeout" ? { timeoutSeconds: 1 } : {}),
    ...(scenario === "no-wake" ? { triggerOnCompletion: false } : {}),
    ...(scenario === "silent" ? { notifyOnCompletion: false } : {}),
    ...(scenario === "reload" ? { surviveReload: true } : {}),
  });
  const pauseAt = !hasJob ? 2 : scenario === "multiple" ? 4 : 3;
  runtime.streamSimple = () => {
    const stream = createAssistantMessageEventStream();
    calls++;
    let content = [{ type: "text", text: "Waiting for the background result." }];
    if (calls === 1 && hasJob) {
      content = [tool("bg_run", startArgs(0))];
      if (scenario === "multiple") content.push({ ...tool("bg_run", startArgs(1)), id: "second-job" });
    } else if (calls === pauseAt) {
      content = [tool("update_goal", { status: "paused", reason: "Offline fixture finished" })];
    }
    const msg = assistant(content);
    // Exercise completion while the model is still streaming, as well as after agent_end.
    if (scenario === "fast" && calls === 2) setTimeout(() => stream.push({ type: "done", reason: msg.stopReason, message: msg }), 200);
    else stream.push({ type: "done", reason: msg.stopReason, message: msg });
    return stream;
  };
  const resourceLoader = {
    getExtensions: () => loaded, getSkills: () => ({ skills: [], diagnostics: [] }),
    getPrompts: () => ({ prompts: [], diagnostics: [] }), getThemes: () => ({ themes: [], diagnostics: [] }),
    getAgentsFiles: () => ({ agentsFiles: [] }), getSystemPrompt: () => "Offline background goal regression",
    getSystemPromptSource: () => undefined, getAppendSystemPrompt: () => [], getAppendSystemPromptSources: () => [],
    extendResources() {}, async reload() {
      loaded = await loadExtensions(paths, home, events);
      assert.deepEqual(loaded.errors, []);
    },
  };
  const manager = SessionManager.create(home, home);
  ({ session } = await createAgentSession({ cwd: home, agentDir: home, model, modelRuntime: runtime,
    resourceLoader, sessionManager: manager, settingsManager: SettingsManager.inMemory({ compaction: { enabled: false } }) }));
  await session.bindExtensions({ onError: error => errors.push(error) });
  if (scenario === "other-source") events.emit("pi-goal:busy", { source: "another-extension", count: 1 });
  await session.prompt("/goal-direct Offline background wait regression");
  if (scenario === "other-source") {
    await delay(150);
    assert.equal(calls, 0, "ordinary busy sources still hold initially");
    clockOffset = 2 * 3600_000;
    events.emit("pi-goal:busy", { source: "another-extension", count: 1 });
    await until(() => calls === 1 && session.isIdle);
    events.emit("pi-goal:busy", { source: "another-extension", count: 0 });
  }
  if (hasJob && autoWake && scenario !== "fast") {
    await until(() => calls >= 2 && session.isIdle);
    await delay(150);
    assert.equal(calls, 2, "goal must not request a model turn while its auto-wake job is running");
    if (scenario === "long") {
      clockOffset = 2 * 3600_000;
      events.emit("pi-goal:busy-request", {});
      await delay(150);
      assert.equal(calls, 2, "tracked work must hold beyond the old one-hour fallback");
    }
    if (scenario === "reload") {
      await session.reload();
      await delay(150);
      assert.equal(calls, 2, `restored busy state must prevent a goal wake on reload: ${JSON.stringify({ busyEvents, messages: session.agent.state.messages.slice(-3) })}`);
    }
    if (scenario === "cancel") {
      const job = session.agent.state.messages.find(m => m.role === "toolResult" && m.toolName === "bg_run").details.task;
      const response = new Promise(resolve => {
        const off = events.on("pi-background-tasks:response:v1", value => {
          if (value.request_id === "cancel") { off(); resolve(value); }
        });
      });
      events.emit("pi-background-tasks:request:v1", {
        schema_version: "pi-background-tasks.extension-request.v1", request_id: "cancel", operation: "kill", payload: { taskId: job.id },
      });
      const result = await response;
      assert.equal(result.ok, true, JSON.stringify(result));
    } else if (scenario !== "timeout") {
      writeFileSync(gates[0], "release");
    }
    if (scenario === "multiple") {
      await until(() => calls >= 3 && session.isIdle);
      await delay(150);
      assert.equal(calls, 3, "remaining work must hold the goal after the first completion");
      writeFileSync(gates[1], "release");
    }
  }
  await until(() => calls >= pauseAt && session.isIdle);
  if (hasJob && !autoWake) writeFileSync(gates[0], "release");
  const count = !hasJob || scenario === "silent" ? 0 : scenario === "multiple" ? 2 : 1;
  await until(() => notifications().length === count);
  await delay(200);
  assert.equal(calls, pauseAt, "exactly one wake per completion, with no duplicate goal dispatch");
  assert.deepEqual(errors, []);
  const status = scenario === "failure" || scenario === "timeout" ? "failed" : scenario === "cancel" ? "killed" : "completed";
  for (const notification of notifications()) assert.equal(notification.details.status, status);
  assert.equal(network, 0);
  console.log(`PASS background goal ${scenario}/${process.argv[4]}: ${calls} offline requests, ${count} notifications`);
} finally {
  Date.now = realNow;
  if (session) {
    const { emitSessionShutdownEvent } = await import(url(join(core, "core/extensions/runner.js")));
    await emitSessionShutdownEvent(session._extensionRunner, { type: "session_shutdown", reason: "quit" });
    session.dispose();
  }
  rmSync(home, { recursive: true, force: true });
}
