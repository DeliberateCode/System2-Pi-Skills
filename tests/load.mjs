// node tests/load.mjs <unpacked-package-directory> [<System2-Pi-directory>]
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";

export const project = resolve(import.meta.dirname, "..");
export const utilities = ["system2_consult", "system2_stateless_loop"];

// Invoke the Node entry directly when Pi is installed behind a Windows .cmd shim.
export function runPi(dir, args, env = {}) {
  const script = process.env.PI_CLI_JS;
  const run = spawnSync(script ? process.execPath : "pi", [
    ...(script ? [resolve(script)] : []),
    "--offline", "--no-approve", "--no-session", "--no-context-files", "--mode", "json",
    "--agent-dir", join(dir, "agent"), ...args,
  ], {
    cwd: join(dir, "work"), encoding: "utf8", timeout: 30000, input: "", maxBuffer: 8 * 1024 ** 2,
    env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, PATHEXT: process.env.PATHEXT,
      HOME: dir, USERPROFILE: dir, APPDATA: dir, LOCALAPPDATA: dir, TMPDIR: dir, TMP: dir, TEMP: dir,
      npm_config_cache: join(dir, "npm"), XDG_CACHE_HOME: join(dir, "cache"), ...env },
  });
  if (run.error) throw run.error;
  assert.equal(run.status, 0, run.stderr);
  assert.doesNotMatch(run.stderr, /extension error|failed to load/i);
  return run;
}

export function probe(packages = [], mode = "", tools = []) {
  const dir = mkdtempSync(join(import.meta.dirname, "probe-"));
  try {
    const cwd = join(dir, "work");
    const agent = join(dir, "agent");
    const output = join(dir, "probe.json");
    mkdirSync(cwd);
    const run = runPi(dir, [
      ...tools, ...packages.flatMap(path => ["-e", resolve(path)]), "-e", join(import.meta.dirname, "fixtures/probe.ts"),
    ], {
      PROBE_FILE: output, PROBE_MODE: mode,
      PROBE_NODE: process.execPath, PROBE_SERVER: join(import.meta.dirname, "fixtures/mcp.mjs"),
    });
    assert.ok(existsSync(output), `Missing Pi probe result: ${run.stderr}`);
    assert.doesNotMatch(run.stdout, /"type":"(?:agent_start|tool_execution_start|entry_appended)"/);
    const result = JSON.parse(readFileSync(output, "utf8"));
    assert.equal(result.agentDir, agent);
    assert.deepEqual(result.custom, []);
    assert.equal(existsSync(join(agent, "trust.json")), false);
    assert.deepEqual(readdirSync(cwd), []);
    const file = join(agent, "agents/system2-specialist.md");
    if (existsSync(file)) result.specialist = readFileSync(file, "utf8");
    return result;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export function verifyLoad(dir, system2) {
  const packages = system2 ? [system2] : [];
  const baseline = probe(packages);
  const actual = probe([...packages, dir]);
  const { active, all } = actual.after;
  assert.match(actual.version, /^\d+\.\d+\.\d+/);
  assert.equal(actual.version, baseline.version);
  assert.deepEqual(actual.model, baseline.model);
  assert.deepEqual(actual.settings, baseline.settings);
  assert.notEqual(actual.settings.enableSkillCommands, false);
  const names = ["consult", "stateless-loop"];
  const expected = names.map(name => [`skill:${name}`, "skill", resolve(dir, "skills", name, "SKILL.md")]);
  const ours = ([name]) => expected.some(([id]) => id === name);
  assert.deepEqual(actual.commands.filter(ours).sort(), expected);
  assert.deepEqual(actual.commands.filter(c => !ours(c)), baseline.commands);
  assert.ok(active.includes("read") || active.includes("bash"));
  assert.deepEqual(actual.advertised.toSorted(), [...baseline.advertised, ...names].sort());
  assert.deepEqual(active, [...baseline.after.active, ...utilities].sort());
  assert.deepEqual(all.filter(t => !utilities.includes(t.name)), baseline.after.all);
  for (const name of utilities) {
    const tool = all.find(t => t.name === name);
    assert.equal(tool.exposure, "model-only");
    assert.equal(tool.sourceInfo.path, resolve(dir, "extensions/index.ts"));
  }
  assert.equal(actual.specialist, baseline.specialist);
  if (system2) {
    assert.ok(baseline.advertised.includes("system2-role-test-engineer"));
    assert.match(actual.specialist, /Read the role SKILL.md identified in the handoff before acting\./);
    assert.ok(active.includes("subagent"));
    assert.equal(all.filter(t => t.name === "subagent").length, 1);
    const schema = all.find(t => t.name === "subagent").parameters.properties;
    assert.ok(schema.agent && schema.task);
    assert.ok(actual.commands.some(c => c[0] === "system2"));
  } else {
    assert.equal(actual.specialist, undefined);
    assert.ok(!active.includes("subagent"));
    assert.ok(!actual.commands.some(([name]) => name === "skill:deliberate-inquiry"));
    assert.ok(!actual.advertised.includes("deliberate-inquiry"));
    assert.ok(!all.some(t => t.name === "system2_inquiry"));
    assert.ok(!active.includes("system2_inquiry"));
  }
  console.log(`Pi ${actual.version}${system2 ? " with System2" : ""} (${actual.agentDir}): ${active.join(", ")}`);
}

if (import.meta.main) {
  const [, , dir, system2] = process.argv;
  assert.ok(dir, "Supply an unpacked package directory");
  verifyLoad(dir);
  if (system2) verifyLoad(dir, system2);
  else console.warn("System2 comparison not run: supply its local Pi package directory as argument 2.");
}
