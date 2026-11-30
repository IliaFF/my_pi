// Real CLI check of the installed profile: no prompt, credentials or model request.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const agent = resolve(process.argv[2] ?? join(process.env.HOME ?? "", ".pi/agent"));
const core = join(agent, "npm/node_modules/@earendil-works/pi-coding-agent");
const { RpcClient } = await import(pathToFileURL(join(core, "dist/index.js")).href);
const pkg = JSON.parse(readFileSync(join(core, "package.json"), "utf8"));
const probe = mkdtempSync(join(tmpdir(), "clean-pi-rpc-"));
const probeFile = join(probe, "probe.mjs");
writeFileSync(probeFile, `export default pi => pi.on('session_start', () => {
  const tools = pi.getAllTools().map(tool => tool.name);
  if (!tools.includes('remote')) throw new Error('remote tool missing: ' + tools.join(','));
  process.stderr.write('REMOTE_PRESENT\\n');
});`);

const client = new RpcClient({ cliPath: join(core, pkg.bin.pi), cwd: probe,
  env: { PI_CODING_AGENT_DIR: agent, PI_OFFLINE: "1" },
  args: ["--no-session", "--offline", "--no-mcp", "-e", probeFile] });
const errors = [];
client.onEvent(event => { if (event.type === "extension_error") errors.push(event); });
try {
  await client.start();
  const state = await client.getState();
  assert.equal(state.isStreaming, false);
  const commands = await client.getCommands();
  assert.ok(commands.some(command => command.name === "remote"), "remote command missing");
  for (const name of ["providers", "clear-context", "bg"]) {
    assert.ok(commands.some(command => command.name === name), `/${name} missing`);
  }
  const requiredSkills = ["lean-styleguide", "adversarial-review"];
  for (const name of requiredSkills) {
    assert.ok(commands.some(command => command.name === `skill:${name}`), `skill ${name} missing`);
  }
  const { loadSkillsFromDir, formatSkillsForPrompt } = await import(pathToFileURL(join(core, "dist/core/skills.js")).href);
  const { skills, diagnostics } = loadSkillsFromDir({ dir: join(agent, "skills"), source: "user" });
  assert.deepEqual(diagnostics.filter(diagnostic => requiredSkills.some(name =>
    diagnostic.path === join(agent, "skills", name, "SKILL.md"))), [], "new skills must load without warnings");
  assert.equal(skills.find(skill => skill.name === "adversarial-review")?.disableModelInvocation, true);
  const skillPrompt = formatSkillsForPrompt(skills);
  assert.match(skillPrompt, /<name>lean-styleguide<\/name>/);
  assert.doesNotMatch(skillPrompt, /<name>adversarial-review<\/name>/);
  const profile = JSON.parse(readFileSync(new URL("../configs/extension-profile.json", import.meta.url), "utf8"));
  for (const spec of profile.packages) {
    const pin = spec.lastIndexOf("@");
    const name = spec.slice(4, pin);
    const installed = JSON.parse(readFileSync(join(agent, "npm/node_modules", name, "package.json"), "utf8"));
    assert.equal(installed.version, spec.slice(pin + 1), name);
  }
  const retired = ["queue", "caveman"];
  const leaked = commands.filter(command => retired.includes(command.name)).map(command => command.name);
  assert.deepEqual(leaked, [], "removed extension commands are still registered");
  assert.deepEqual(errors, [], "startup must not emit extension errors");
  assert.match(client.getStderr(), /REMOTE_PRESENT/, "real session_start must expose the remote tool");
  assert.doesNotMatch(client.getStderr(), /Failed to load extension|Error loading extension/i);
  console.log(`PASS full profile: ${commands.length} commands, remote and both Lean/review skills present, explicit-only review preserved, no removed extensions, no model run`);
} finally {
  await client.stop();
  rmSync(probe, { recursive: true, force: true });
}
