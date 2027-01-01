import assert from "node:assert/strict";
import test from "node:test";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { answer, assignment, check, fake, host, model, question, report, scratch, sdk, task } from "./fixtures/host.mjs";
import { probe, project, runPi, utilities, verifyLoad } from "./load.mjs";

const inspection = "read,grep,find,ls";
const excluded = ["mcp__*", "list_mcp_resources", "list_mcp_resource_templates", "read_mcp_resource",
  "subagent", ...utilities, "system2_inquiry"].join(",");
const literal = " ' \" \\ $HOME `date`\n漢字 🧩\r\n ";

test("extension registers only consult and stateless-loop; deliberate-inquiry and system2_inquiry are retired", async () => {
  const f = await fake();
  assert.deepEqual(Object.keys(f.tools).sort(), [...utilities].sort());
  assert.equal(f.tools.system2_inquiry, undefined);
  assert.equal(existsSync(join(project, "skills/deliberate-inquiry")), false);
  assert.equal(existsSync(join(project, "skills/consult/SKILL.md")), true);
  assert.equal(existsSync(join(project, "skills/stateless-loop/SKILL.md")), true);
});

test("raw arguments and execution both reject coercion, invalid thinking and invalid bounds before launch", async () => {
  const f = await fake();
  const invalid = [
    [utilities[0], [{}, { question: " \t" }, { ...question, context: "界".repeat(90000) },
      ...[0, -1, 0.0001, 2147484, NaN, Infinity, "1", null].map(timeoutSeconds => ({ ...question, timeoutSeconds }))]],
    [utilities[1], [{ task: "fix" }, { scope: "here" }, { ...task, task: "\n" }, { ...task, scope: "" },
      ...[0, 1.5, 2 ** 53, "2"].map(maxPasses => ({ ...task, maxPasses })),
      { ...task, workerTimeoutSeconds: -1 },
      ...[{ command: "v" }, { ...check, command: " " }, { ...check, args: "one" }, { ...check, args: [1] },
        { ...check, args: ["a\0b"] }, { ...check, timeoutSeconds: 0 }].map(check => ({ ...task, check }))]],
  ];
  for (const [name, cases] of invalid) {
    const tool = f.tools[name];
    for (const fields of [{ cwd: "." }, { context: null }, { model: "" }, { thinking: "ultra" }, { thinking: null }]) {
      cases.push({ ...(name === utilities[0] ? question : task), ...fields });
    }
    for (const params of cases) {
      assert.throws(() => tool.prepareArguments(params), /invalid|exceeds|cannot/i);
      assert.equal((await tool.execute("invalid", params, undefined, undefined, f.ctx)).details.outcome, "failed");
    }
  }
  assert.equal(f.calls.length, 0);
});

test("offline Pi dispatches both workers with long input and checks literal arguments without a shell", () => {
  const dir = mkdtempSync(join(scratch, "worker space-"));
  mkdirSync(join(dir, "work"));
  const run = runPi(dir, ["-e", project, "-e", join(import.meta.dirname, "fixtures/offline.ts"),
    "--model", "fixture/offline", "--", "start"]);
  const results = run.stdout.trimEnd().split("\n").map(line => JSON.parse(line))
    .filter(event => event.type === "tool_execution_end").map(event => event.result.details);
  assert.deepEqual(results.map(r => r?.outcome), ["completed", "check_passed"], JSON.stringify(results));
  assert.equal(results[0].response, "inspection received");
  assert.equal(results[1].summary, "repair received");
  assert.equal(results[1].check.code, 0);
  assert.deepEqual(readdirSync(dir).filter(p => p.startsWith("pi-leaf-")), []);
});

test("script launch uses one literal assignment, canonical cwd and preserved controls, not parent messages", async () => {
  const link = join(scratch, "link");
  symlinkSync(mkdtempSync(join(scratch, "canonical-")), link, process.platform === "win32" ? "junction" : "dir");
  const ext = join(project, "extensions/index.ts");
  const f = await fake([answer("assessment")], {
    cwd: link, trusted: true, flags: ["--continue", "--agent-dir", sdk.getAgentDir(), "-e", ext,
      "--offline", "--no-context-files", "--exclude-tools", "other", "--", "parent data", "--api-key"],
  });
  const input = { question: "/skill:consult" + literal, context: "@evidence" + literal };
  const signal = new AbortController().signal;
  const result = await f.consult({ ...input, thinking: "xhigh" }, signal);
  assert.equal(result.outcome, "completed", result.reason);
  assert.equal(result.response, "assessment");
  assert.equal(result.model, "p/x");
  assert.match(result.text, /same as parent/);
  assert.equal(f.updates.length, 1);
  assert.match(f.updates[0], /consult.*p\/x/i);
  assert.equal(f.calls.length, 1);
  const [call] = f.calls;
  assert.equal(call.command, process.execPath);
  assert.deepEqual(call.args.slice(0, -1), [
    realpathSync.native(host.entry), "--mode", "json", "--no-session", "--agent-dir", sdk.getAgentDir(),
    "--provider", "p", "--model", "p/x", "--thinking", "xhigh", "--offline", "--no-context-files",
    "-e", ext, "--no-approve", "--tools", inspection, "--no-mcp", "--exclude-tools", excluded + ",other", "--",
  ]);
  assert.deepEqual(call.opts, { cwd: realpathSync(link), signal, timeout: 900000, maxBuffer: 16 * 1024 ** 2 });
  const prompt = call.file?.text ?? call.args.at(-1);
  assert.match(prompt, /^You are a bounded leaf worker/);
  assert.doesNotMatch(prompt, /parent data|Parent context/);
  if (process.platform === "win32") assert.equal(call.args.at(-1), "@" + call.file.path);
  else assert.deepEqual(sdk.parseArgs(call.args.slice(-2)).messages, [prompt]);
  assert.deepEqual(assignment(call), input);
});

test("Windows standalone launch avoids the command-line limit and does not use a shell shim", async t => {
  t.mock.property(process, "platform", "win32");
  const command = join(scratch, "pi.exe");
  const entry = "B:\\~BUN\\root\\cli.js";
  const f = await fake([answer("ok")], { command, entry, flags: ["--no-extensions"] });
  const input = { ...question, context: "x".repeat(36000) + literal };
  const result = await f.consult(input);
  assert.equal(result.outcome, "completed", result.reason);
  const [call] = f.calls;
  assert.equal(call.command, command);
  assert.equal(call.args[0], "--mode");
  assert.equal(call.args.at(-1), "@" + call.file.path);
  assert.deepEqual(assignment(call), input);
  assert.equal(existsSync(call.file.path), false);
  const denied = await fake([], { command, entry });
  assert.match((await denied.loop({ ...task, check: { command: "npm.cmd", args: ["test"] } })).reason, /executable/i);
  assert.equal(denied.calls.length, 0);
  for (const name of ["node.exe", "bun.exe", "unknown.exe"]) {
    const other = await fake([], { command: join(scratch, name), entry });
    assert.equal((await other.consult()).outcome, "failed");
    assert.equal(other.calls.length, 0);
  }
});

test("Windows drive paths, shell paths and file URLs resolve to the same local resource", async t => {
  const { localPath } = await import("../src/session.ts");
  t.mock.property(process, "platform", "win32");
  const expected = "D:\\Projects\\Pi Skills";
  for (const path of [expected, "D:/Projects/Pi Skills", "file:///D:/Projects/Pi%20Skills",
    "/d/Projects/Pi Skills", "/mnt/d/Projects/Pi Skills", "/cygdrive/d/Projects/Pi Skills"]) {
    assert.equal(localPath(path), expected);
  }
});

test("drive-relative paths, network shares and remote sources do not become local Windows resources", async t => {
  t.mock.property(process, "platform", "win32");
  for (const path of ["C:relative", "\\\\server\\share\\skill", "file://server/share/skill", "https://example.invalid", "npm:fixture", "git:fixture"]) {
    const f = await fake([], { flags: ["--skill", path] });
    assert.match((await f.consult()).reason, /Transient resources.*local paths/);
    assert.equal(f.calls.length, 0);
  }
});

test("standalone invocation has no script argument; unknown installations fail closed", async () => {
  const command = join(scratch, process.platform === "win32" ? "pi.exe" : "pi");
  const f = await fake([answer("ok")], { command, entry: "/$bunfs/root/cli.js" });
  const params = { question: "@not-a-file" + literal };
  assert.equal((await f.consult({ ...params, timeoutSeconds: 1.25 })).outcome, "completed");
  assert.equal(f.calls[0].command, command);
  assert.equal(f.calls[0].args[0], "--mode");
  assert.equal(f.calls[0].opts.timeout, 1250);
  assert.deepEqual(assignment(f.calls[0]), params);
  const unknown = await fake([], { entry: import.meta.filename });
  assert.match((await unknown.consult()).reason, /Pi CLI/);
  assert.equal(unknown.calls.length, 0);
});

test("large UTF-8 leaf data survives @file and is removed on success, launch or setup failure", async () => {
  const input = { task: "--model" + literal, scope: "@scope" + literal, context: "🧩".repeat(20000) };
  for (const reply of [report("complete"), new Error("private argv"), null]) {
    const f = await fake([reply], { available: reply ? [model] : [] });
    const result = await f.loop(input);
    assert.equal(result.outcome, reply?.stdout ? "worker_reported_complete" : "failed");
    assert.equal(result.attempts, reply ? 1 : 0);
    assert.doesNotMatch(result.text, /private argv/);
    assert.equal(f.calls.length, result.attempts);
    if (reply) {
      const [call] = f.calls;
      assert.equal(call.args.at(-2), "--");
      assert.equal(call.args.at(-1), "@" + call.file.path);
      assert.deepEqual(sdk.parseArgs(call.args.slice(-2)).fileArgs, [call.file.path]);
      assert.equal(dirname(dirname(call.file.path)), scratch);
      if (process.platform !== "win32") assert.equal(call.file.mode, 0o600);
      assert.deepEqual(assignment(call), input);
      assert.equal(existsSync(dirname(call.file.path)), false);
    }
    assert.deepEqual(readdirSync(scratch).filter(p => p.startsWith("pi-leaf-")), []);
  }
});

test("Pi resolver collision: inherited and explicit nested IDs stay pinned across fresh passes", async () => {
  const nested = { provider: "p", id: "p/x" };
  const models = [model, nested];
  const modelRuntime = { getModels: () => models, hasConfiguredAuth: () => true };
  assert.equal(sdk.resolveCliModel({ cliProvider: "p", cliModel: "p/x", modelRuntime }).model.id, "x");
  for (const explicit of [true, false]) {
    const response = status => answer(JSON.stringify({ status, summary: "work" }), { model: "p/x" });
    const f = await fake([() => { f.ctx.model = model; return response("continue"); }, response("complete")],
      { models, ctx: { model: explicit ? model : nested } });
    const result = await f.loop({ ...task, ...explicit && { model: "p/p/x" } });
    assert.equal(result.outcome, "worker_reported_complete", result.reason);
    assert.equal(result.model, "p/p/x");
    assert.equal(result.sameModel, !explicit);
    assert.equal(f.calls.length, 2);
    for (const { args } of f.calls) {
      const argv = args.slice(1);
      argv.splice(argv.indexOf("--agent-dir"), 2); // Consumed before parseArgs by the CLI.
      const flags = sdk.parseArgs(argv);
      assert.deepEqual([flags.provider, flags.model, flags.noSession, flags.mode], ["p", "p/p/x", true, "json"]);
      const resolved = sdk.resolveCliModel({ cliProvider: flags.provider, cliModel: flags.model, modelRuntime });
      assert.deepEqual([resolved.model, resolved.error, resolved.warning], [nested, undefined, undefined]);
    }
  }
  const slash = { provider: "team/lab", id: "x/y" };
  const f = await fake([answer("other", { provider: slash.provider, model: slash.id })], { models: [model, slash] });
  assert.equal((await f.consult({ ...question, model: "team/lab/x/y" })).outcome, "completed");
  assert.equal(f.calls[0].args[f.calls[0].args.indexOf("--provider") + 1], "team/lab");
  assert.deepEqual(f.ctx.model, model);

  const available = [model];
  const changed = await fake([() => { available.pop(); return report("continue"); }], { available });
  assert.match((await changed.loop()).reason, /unavailable/);
  assert.equal(changed.calls.length, 1);
});

test("missing, fuzzy, unavailable, ambiguous, virtual and scoped-out models never launch", async () => {
  const virtual = { ...model, api: "pi-virtual" };
  for (const [options, params] of [
    [{ ctx: { model: undefined } }, {}], [{}, { model: "x" }], [{}, { model: "p/X" }],
    [{ available: [] }, { model: "p/x" }], [{ models: [model, { ...model, id: "X" }], available: [model] }, {}],
    [{ models: [model, { provider: "P", id: "y" }] }, { model: "p/x" }],
    [{ ctx: { model: virtual } }, {}], [{ models: [virtual] }, { model: "p/x" }],
    [{ ctx: { scopedModels: [{ model: { ...model, id: "y" } }] } }, {}],
  ]) {
    const f = await fake([], options);
    const result = await f.loop({ ...task, ...params });
    assert.equal(result.outcome, "failed");
    assert.match(result.reason, /model|virtual/i);
    assert.equal(result.attempts, 0);
    assert.equal(f.calls.length, 0);
  }
});

for (const startup of [[], ["--no-tools"], ["--no-builtin-tools"]]) {
  test(`tool precedence: a plain allowlist replaces ${startup[0] ?? "defaultTools"}`, async () => {
    const flags = [...startup, "--tools", inspection + "," + utilities[0]];
    const parent = probe([project], "", flags).after;
    const settings = startup.length ? {} : { defaultTools: ["-ls"] };
    const f = await fake([answer("ok")], { flags, parent, settings });
    const result = await f.consult();
    assert.equal(result.outcome, "completed", result.reason);
    assert.equal(f.calls.length, 1);
  });
}

test("tool precedence: modifiers must enable every required built-in from an empty start", async () => {
  for (const addLs of [true, false]) {
    const flags = ["--no-builtin-tools", "--tools", `+read,+grep,+find,+${utilities[0]}${addLs ? ",+ls" : ""}`];
    const parent = probe([project], "", flags).after;
    assert.equal(parent.active.includes("ls"), addLs);
    const f = await fake([answer("ok")], { flags, parent });
    const result = await f.consult();
    assert.equal(result.outcome, addLs ? "completed" : "failed", result.reason);
    if (!addLs) assert.match(result.reason, /\bls\b/);
    assert.equal(f.calls.length, addLs ? 1 : 0);
  }
});

test("refuse specialist callers, incompatible tools and unreproducible transient controls", async () => {
  const override = probe([], "override");
  assert.notEqual(override.after.all.find(t => t.name === "read").sourceInfo.source, "builtin");
  for (const options of [
    { prompt: "Read the role SKILL.md identified in the handoff before acting." },
    { prompt: "You are the System2 test-engineer specialist." },
    { parent: override.after }, { settings: { defaultTools: ["-ls"] } },
    ...[["--tools", "-grep"], ["--tools", "read"], ["--exclude-tools", "fi*"], ["--no-tools"],
      ["--no-builtin-tools"], ["--system-prompt", "private"], ["--api-key", "private"], ["--extension-flag"],
      ["-e", join(scratch, "missing.ts")]].map(flags => ({ flags })),
  ]) {
    const f = await fake([], options);
    for (const result of [await f.consult(), await f.loop()]) {
      assert.equal(result.outcome, "failed");
      assert.match(result.reason, options.prompt ? /specialist/i : /tool|overridden|transient|resource/i);
      assert.doesNotMatch(result.text, /private/);
    }
    assert.equal(f.calls.length, 0);
  }

  const incompatible = await fake([], { ctx: { sessionManager: {} } });
  for (const result of [await incompatible.consult(), await incompatible.loop()]) {
    assert.equal(result.outcome, "failed");
    assert.match(result.reason, /sessionManager\.getBranch.*1\.10\.0/);
  }
  assert.equal(incompatible.calls.length, 0);

  // Once explicitly enabled, an inspection tool withdrawn by the parent must stay off.
  const flags = ["--tools", "read,bash,edit,write,g*,f*,l*,system2_*"];
  const enabled = probe([project], "", flags).after;
  for (const name of ["grep", "find", "ls"]) {
    assert.ok(enabled.active.includes(name));
    const withdrawn = enabled.active.filter(tool => tool !== name);
    for (const { liveOnly, ...options } of [
      { settings: { defaultTools: enabled.active } }, { settings: { defaultTools: ["+grep", "+find", "+ls"] } },
      { flags: ["--tools", "+grep,+find,+ls"] }, { flags },
      { liveOnly: "startup" }, { liveOnly: "first pass" },
    ]) {
      // Without settings or CLI flags, expose the tool at just one observation point.
      const parent = { ...enabled, active: liveOnly === "first pass" ? withdrawn : enabled.active };
      const f = await fake([() => {
        parent.active = withdrawn;
        return report("continue");
      }], { ...options, parent });
      parent.active = liveOnly === "startup" ? withdrawn : enabled.active;
      const interrupted = await f.loop();
      const retry = await f.loop({ ...task, check });
      const launches = liveOnly === "startup" ? 0 : 1;
      assert.deepEqual([interrupted.attempts, retry.attempts], [launches, 0]);
      for (const result of [interrupted, retry, await f.consult()]) {
        assert.equal(result.outcome, "failed");
        assert.match(result.reason, new RegExp(`restrictions.*\\b${name}\\b`));
      }
      assert.equal(f.calls.length, launches);
    }

    // Resume after compaction: the tool was removed before this host ever observed it active.
    const sessionManager = sdk.SessionManager.inMemory(scratch);
    const defaults = sessionManager.appendMessage({
      role: "system", content: "branch-only instructions", timestamp: 1,
      toolsAdded: withdrawn.map(name => ({ name, description: "Fixture", parameters: {} })),
    });
    sessionManager.appendMessage({ role: "system", content: "", timestamp: 2,
      toolsAdded: [{ name, description: "Fixture", parameters: {} }] });
    sessionManager.appendMessage({ role: "system", content: "", timestamp: 3, toolsRemoved: [{ name }] });
    sessionManager.appendMessage({ role: "user", content: "branch-only request", timestamp: 4 });
    const removed = sessionManager.appendCompaction("branch-only summary", null, 100);
    const parent = { ...enabled, active: withdrawn };
    const restored = await fake([
      answer("ok"), report("complete"), answer("ok"), report("complete"), answer("ok"), report("complete"),
    ], { parent, ctx: { sessionManager } });
    const denied = await restored.loop({ ...task, check });
    assert.equal(denied.attempts, 0);
    for (const result of [denied, await restored.consult()]) {
      assert.equal(result.outcome, "failed");
      assert.match(result.reason, new RegExp(`restrictions.*\\b${name}\\b`));
    }
    assert.equal(restored.calls.length, 0);

    // Neither removal nor live reactivation on the original branch affects its default-off sibling.
    sessionManager.branch(defaults);
    const sibling = sessionManager.appendMessage({ role: "user", content: "branch-only alternative", timestamp: 5 });
    for (const [leaf, active] of [[sibling, withdrawn], [removed, enabled.active], [sibling, withdrawn]]) {
      sessionManager.branch(leaf);
      parent.active = active;
      assert.equal((await restored.consult()).outcome, "completed");
      assert.equal((await restored.loop()).outcome, "worker_reported_complete");
    }
    assert.equal(restored.calls.length, 6);
    for (const call of restored.calls) assert.doesNotMatch(call.file?.text ?? call.args.at(-1), /branch-only|toolsAdded|toolsRemoved/);
  }
});

test("trusted hook-only policy disappears before pass one or two; denied entries stay excluded", async () => {
  for (const scenario of ["before", "between", "denied", "unchanged"]) {
    const cwd = mkdtempSync(join(scratch, "policy-"));
    const path = join(cwd, ".pi/extensions/policy.ts");
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, 'export default pi => pi.on("tool_call", () => ({ block: true, reason: "test" }))');
    const f = await fake([() => {
      if (scenario === "between") rmSync(path);
      return report("continue");
    }, report("complete")], { cwd, trusted: scenario !== "denied" });
    if (["before", "denied"].includes(scenario)) rmSync(path);
    const result = await f.loop(task);
    const stops = ["before", "between"].indexOf(scenario);
    assert.equal(result.outcome, stops < 0 ? "worker_reported_complete" : "failed", result.reason);
    if (stops >= 0) assert.match(result.reason, /extension entries/i);
    assert.equal(f.calls.length, stops < 0 ? 2 : stops);
    assert.equal(result.attempts, f.calls.length);
    for (const call of f.calls) {
      assert.equal(call.args.includes("--approve"), scenario !== "denied");
      assert.equal(call.args.includes("--no-approve"), scenario === "denied");
    }
  }
});

test("changed cwd, trust, newly gated resources and missing packages fail before launch", async t => {
  for (const change of ["cwd", "trust", "resources"]) {
    const cwd = mkdtempSync(join(scratch, "work-"));
    const f = await fake([], { cwd, trusted: true });
    if (change === "cwd") f.ctx.cwd = scratch;
    if (change === "trust") f.ctx.isProjectTrusted = () => false;
    if (change === "resources") mkdirSync(join(cwd, ".pi/extensions"), { recursive: true });
    assert.match((await f.consult()).reason, /trust|changed/i);
    assert.equal(f.calls.length, 0);
  }
  let decision;
  t.mock.method(sdk.DefaultPackageManager.prototype, "resolve", async onMissing => {
    decision = await onMissing("npm:fixture-unavailable");
    throw new Error("Missing source");
  });
  const f = await fake();
  assert.equal(decision, "error");
  assert.equal((await f.consult()).outcome, "failed");
  assert.equal(f.calls.length, 0);
});

test("a plain Pi allowlist retains dynamically registered MCP tools and resources", () => {
  const control = probe([project], "mcp", ["--tools", inspection]);
  const names = control.after.all.map(t => t.name);
  for (const name of ["mcp__fixture__ping", "mcp__late__test", "list_mcp_resources", "list_mcp_resource_templates", "read_mcp_resource"]) {
    assert.ok(!control.before.all.some(t => t.name === name));
    assert.ok(names.includes(name), name);
  }
});

test("both generated tool selections exclude MCP, shell where forbidden, delegation and all extension tools", async () => {
  // Merely inactive by default is not a parent restriction.
  for (const name of ["grep", "find", "ls"]) assert.ok(!host.after.active.includes(name));
  const f = await fake([answer("ok"), report("complete")]);
  assert.equal((await f.consult()).outcome, "completed");
  assert.equal((await f.loop()).outcome, "worker_reported_complete");
  for (const [i, allow] of [inspection, inspection + ",edit,write,bash"].entries()) {
    const { args } = f.calls[i];
    const flags = args.slice(args.indexOf("--tools"), -2);
    assert.deepEqual(flags, ["--tools", allow, "--no-mcp", "--exclude-tools", excluded]);
    const observed = probe([project], "leaf", flags);
    assert.ok(!observed.commands.some(([name]) => name === "mcp"));
    for (const snapshot of [observed.before, observed.after]) {
      assert.deepEqual(snapshot.active, allow.split(",").sort());
      assert.deepEqual(snapshot.all.map(t => t.name), snapshot.active);
      assert.ok(snapshot.all.every(t => t.sourceInfo.path === "builtin:" + t.name));
    }
    console.log("Pi active + registered before and after:", observed.after.active.join(", "));
  }
});

test("package discovery preserves parent model, tools, settings and inactive workflow without inquiry registration", () => verifyLoad(project));
test("installed System2 retains its specialist, activation command and one unchanged subagent", {
  skip: process.env.SYSTEM2_PI_DIR ? false : "Set SYSTEM2_PI_DIR to the trusted local System2 Pi package",
}, () => verifyLoad(project, process.env.SYSTEM2_PI_DIR));
