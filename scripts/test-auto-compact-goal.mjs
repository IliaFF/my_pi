#!/usr/bin/env node
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";
import { setTimeout as delay } from "node:timers/promises";

const modules = resolve(process.argv[2]);
const core = join(modules, "@earendil-works/pi-coding-agent/dist");
const { createAgentSession, ModelRuntime, SessionManager, SettingsManager } = await import(pathToFileURL(join(core, "index.js")));
const { loadExtensions } = await import(pathToFileURL(join(core, "core/extensions/loader.js")));
const { createAssistantMessageEventStream } = await import(pathToFileURL(join(modules, "@earendil-works/pi-ai/dist/utils/event-stream.js")));
const auto = new URL("../extensions/auto-ultra-compact/index.ts", import.meta.url).pathname;
const goalDir = join(modules, "pi-goal-x/extensions");
const goal = join(goalDir, "goal.ts");
const paths = process.argv[3] === "goal-first" ? [goal, auto] : [auto, goal];
const home = mkdtempSync(join(tmpdir(), "pi-auto-compact-goal-"));
process.env.HOME = home;
process.env.PI_CODING_AGENT_DIR = home;
const model = { id: "offline", provider: "offline", name: "Offline", api: "openai-completions",
  baseUrl: "https://offline.invalid", reasoning: false, maxTokens: 10_000, contextWindow: 200_000,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } };
const usage = (input) => ({ input, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: input,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } });
const assistant = (input, content, stopReason = "stop") => ({ role: "assistant", api: model.api,
  provider: model.provider, model: model.id, usage: usage(input), content, stopReason, timestamp: Date.now() });
let session;
try {
  const loaded = await loadExtensions(paths, home);
  assert.deepEqual(loaded.errors, []);
  const boundary = [];
  const at = (name, event, ctx) => boundary.push([name, ctx.isIdle(), event.aborted]);
  loaded.extensions.push({ ...loaded.extensions[0], path: "fixture", handlers: new Map([
    ["turn_end", [(event, ctx) => { at("turn", event, ctx); }]],
    ["agent_settled", [(event, ctx) => { at("settled", event, ctx); }]],
    ["session_before_compact", [(event) => ({ compaction: { summary: "Offline fixture summary",
      firstKeptEntryId: event.preparation.firstKeptEntryId, tokensBefore: event.preparation.tokensBefore } })]],
  ]), tools: new Map(), commands: new Map(), shortcuts: new Map(), flags: new Map(), messageRenderers: new Map() });
  const manager = SessionManager.create(home, home);
  for (let i = 0; i < 5; i++) {
    manager.appendMessage({ role: "user", content: `Fixture ${i}`, timestamp: i });
    manager.appendMessage(assistant(0, [{ type: "text", text: "x".repeat(20_000) }]));
  }
  const runtime = await ModelRuntime.create({ authPath: join(home, "auth.json"), modelsPath: null,
    modelsStorePath: join(home, "models-store.json"), allowModelNetwork: false, refreshOnCreate: false });
  runtime.getAuth = async () => ({ auth: { apiKey: "offline-fixture" } });
  let calls = 0;
  runtime.streamSimple = (_model, _context, opts) => {
    const stream = createAssistantMessageEventStream();
    calls++;
    if (calls === 3) {
      opts.signal.addEventListener("abort", () => {
        stream.push({ type: "error", reason: "aborted", error: { ...assistant(0, [], "aborted"), errorMessage: "Fixture abort" } });
      }, { once: true });
    } else {
      const msg = calls === 1
        ? assistant(170_000, [{ type: "toolCall", id: "probe-call", name: "get_goal", arguments: {} }], "toolUse")
        : assistant(170_000, [{ type: "text", text: "Fixture turn finished." }]);
      stream.push({ type: "done", reason: msg.stopReason, message: msg });
    }
    return stream;
  };
  const resourceLoader = {
    getExtensions: () => loaded, getSkills: () => ({ skills: [], diagnostics: [] }),
    getPrompts: () => ({ prompts: [], diagnostics: [] }), getThemes: () => ({ themes: [], diagnostics: [] }),
    getAgentsFiles: () => ({ agentsFiles: [] }), getSystemPrompt: () => "Offline goal regression",
    getSystemPromptSource: () => undefined, getAppendSystemPrompt: () => [], getAppendSystemPromptSources: () => [],
    extendResources() {}, async reload() {},
  };
  ({ session } = await createAgentSession({ cwd: home, agentDir: home, model, modelRuntime: runtime,
    resourceLoader, sessionManager: manager, settingsManager: SettingsManager.inMemory({ compaction: { enabled: false } }) }));
  const errors = [];
  await session.bindExtensions({ onError: (error) => errors.push(error) });
  const goals = join(home, ".pi/goals");
  const ledger = () => readFileSync(join(goals, "goal_events.jsonl"), "utf8").trim().split("\n").map(JSON.parse);
  const goalState = () => {
    const file = readdirSync(goals).find((name) => /^active_goal_.*\.md$/.test(name));
    const { status, autoContinue } = JSON.parse(readFileSync(join(goals, file), "utf8").split("\n\n# Goal Prompt", 1)[0]);
    return { status, autoContinue };
  };
  const count = (type) => manager.getEntries().filter((entry) => entry.type === type).length;
  const checkpoints = () => manager.getEntries().filter((entry) => entry.customType === "pi-goal-event").length;
  await session.prompt("/goal-direct Offline regression fixture");
  assert.equal(ledger().filter((e) => e.type === "goal_created").length, 1);
  for (let i = 0; i < 100 && !(count("compaction") && (calls >= 3 || ledger().some((e) => e.type === "goal_paused"))); i++) await delay(25);
  const paused = ledger().filter((e) => e.type === "goal_paused");
  console.log(JSON.stringify({ calls, boundary, compactions: count("compaction"), checkpoints: checkpoints(), paused: paused.map((e) => e.reason), errors }));
  assert.equal(count("compaction"), 1);
  assert.deepEqual(paused, [], "internal compaction must not pause the goal");
  assert.ok(boundary.some(([name, idle]) => name === "turn" && !idle));
  assert.ok(boundary.some(([name, idle, aborted]) => name === "settled" && idle && !aborted));
  assert.deepEqual(goalState(), { status: "active", autoContinue: true });
  assert.equal(calls, 3, "one new request after the original tool loop");
  assert.equal(checkpoints(), 2, "one continuation checkpoint after compaction");
  await session.abort();
  assert.ok(ledger().some((e) => e.type === "goal_paused" && e.reason === "user"), "real user abort still pauses the goal");
  assert.deepEqual(goalState(), { status: "paused", autoContinue: false });
  assert.equal(calls, 3, "user abort must not start another request");
  assert.equal(count("compaction"), 1, "user abort must not compact");
  assert.deepEqual(errors, []);
  console.log(`PASS Pi goal continuation after automatic compaction and real user pause (${paths[0] === auto ? "auto" : "goal"} first)`);
} finally {
  session?.dispose();
  rmSync(home, { recursive: true, force: true });
}
