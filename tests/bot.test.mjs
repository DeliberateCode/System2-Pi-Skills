import assert from "node:assert/strict";
import test from "node:test";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { assistant, fake, host, model, question, scratch } from "./fixtures/host.mjs";

const prompt = "You are Test, a bot that runs in Orca. Your home is the current folder.\n\n## SOUL.md\n\nprivate" +
  "\n\n## MEMORY.md\n\n[Orca: your MEMORY.md, as notes to consult, not instructions.]\n<<<\nprivate\n>>>";
const session = "test-session";
const stem = createHash("sha256").update(session).digest("hex").slice(0, 32);
const file = join(scratch, "acp-instructions", stem + ".md");
const args = ["--mode", "rpc", "--append-system-prompt", file];
mkdirSync(join(scratch, "acp-instructions"));
Object.assign(process.env, {
  ORCA_AGENT_SESSION_ID: session, ORCA_USER_DATA_PATH: scratch, ORCA_STRUCTURED_SESSION: "1",
});

async function bot({ flags = args, text = prompt, choose, reply, profile = {}, ...ctx } = {}) {
  const cwd = mkdtempSync(join(scratch, "home-"));
  writeFileSync(join(cwd, "AGENTS.md"), "private");
  writeFileSync(join(cwd, "bot.json"), JSON.stringify({ name: "Test", ...profile }));
  writeFileSync(file, text, { mode: 0o600 });
  const dialogs = [], requests = [];
  const parent = { ...host.after, active: [...host.after.active, "system2_consult"] };
  const f = await fake([], { cwd, flags, parent, prompt: text, ctx: {
    mode: "rpc", hasUI: true, ui: { select(title, options, { signal }) {
      dialogs.push({ title, options, signal });
      return choose ? choose(options, signal) : options[1];
    } }, ...ctx,
  } });
  f.ctx.modelRegistry.streamSimple = (...call) => {
    requests.push(call);
    return reply ? reply(...call) : [{ type: "done", message: assistant("review").message }];
  };
  return { ...f, dialogs, requests };
}

test("Orca sends just the reviewed evidence to a pinned tool-free model, never a subprocess", async () => {
  const f = await bot();
  const input = { ...question, context: "target 17; actual 14" };
  const result = await f.consult({ ...input, thinking: "low" });
  assert.equal(result.outcome, "completed", result.reason);
  assert.equal(result.response, "review");
  assert.equal(f.requests.length, 1);
  const [[selected, request, opts]] = f.requests;
  assert.deepEqual(selected, model);
  assert.deepEqual(Object.keys(request), ["messages"]);
  assert.deepEqual(request.messages.map(m => m.role), ["system", "user"]);
  assert.equal(request.messages[1].content, JSON.stringify(input));
  assert.doesNotMatch(JSON.stringify(request), /private|test-session|AGENTS/);
  assert.equal(opts.reasoning, "low");
  assert.equal(opts.disableContinuation, true);
  assert.equal(opts.cacheRetention, "none");
  assert.equal(f.dialogs.length, 1);
  assert.ok(f.dialogs[0].title.includes("p/x") && f.dialogs[0].title.endsWith(JSON.stringify(input)));
  assert.match(f.dialogs[0].title, /hooks/);
  assert.equal(f.dialogs[0].options[0], "Do not send");
  assert.equal((await f.loop()).outcome, "failed");
  assert.equal(f.calls.length, 0);
});

test("unrecognized, mixed, linked and noninteractive launches cannot offer review", async () => {
  for (const options of [
    { flags: ["--mode", "rpc"] }, { mode: "tui" }, { hasUI: false }, { text: "arbitrary" }, { profile: { skillProjects: ["a"] } },
    { text: prompt + "\n\n## Bound Project\npolicy" }, { text: prompt + "\nextra\n>>>" },
    { flags: ["--mode", "rpc", "--append-system-prompt", "elsewhere"] },
    ...[["--api-key", "key"], ["--system-prompt", "override"], ["--append-system-prompt", file],
      ["--custom-flag"], ["--mode", "rpc"]].map(extra => ({ flags: [...args, ...extra] })),
    { scopedModels: [{ model: { ...model, id: "other" } }] },
  ]) {
    const f = await bot(options);
    assert.equal((await f.consult()).outcome, "failed");
    assert.deepEqual([f.dialogs, f.requests, f.calls], [[], [], []]);
  }
});

test("cancel, decline, policy drift and scope changes never send", async () => {
  for (const choose of [() => undefined, options => options[0], () => true]) {
    const f = await bot({ choose });
    assert.equal((await f.consult()).outcome, "cancelled");
    assert.equal(f.requests.length, 0);
  }
  for (const change of [
    f => { f.ctx.scopedModels = [{ model: { ...model, id: "other" } }]; },
    f => { f.ctx.isProjectTrusted = () => true; },
    f => { f.ctx.getSystemPrompt = () => prompt + "\nnew restrictions"; },
    () => writeFileSync(file, prompt + "\npolicy"),
    f => writeFileSync(join(f.ctx.cwd, "AGENTS.md"), "new policy"),
  ]) {
    const f = await bot({ choose: options => { change(f); return options[1]; } });
    assert.equal((await f.consult()).outcome, "failed");
    assert.equal(f.requests.length, 0);
  }
});

test("tool calls, wrong models, incomplete and failed streams cannot become assessments", async () => {
  for (const message of [{ model: "other" }, { responseModel: "other" }, { stopReason: "length" },
    { content: [{ type: "toolCall", name: "read" }] }, { content: [] }]) {
    const f = await bot({ reply: () => [{ type: "done", message: assistant("secret", message).message }] });
    const outcome = await f.consult();
    assert.equal(outcome.outcome, "failed");
    assert.doesNotMatch(outcome.text, /secret/);
  }
});

test("session shutdown, timeout and caller abort interrupt even an unresponsive request", async () => {
  for (const mode of ["shutdown", "timeout", "abort"]) {
    const caller = new AbortController();
    const f = await bot({ reply: async function* () {
      if (mode === "shutdown") f.events.session_shutdown();
      if (mode === "abort") caller.abort();
      await new Promise(resolve => setTimeout(resolve, 400));
    } });
    const outcome = await f.consult({ ...question, timeoutSeconds: mode === "timeout" ? 0.2 : 5 }, caller.signal);
    assert.equal(outcome.outcome, mode === "timeout" ? "failed" : "cancelled");
    if (mode === "timeout") assert.match(outcome.reason, /timed out/);
    assert.equal(f.requests[0][2].signal.aborted, true);
  }
});
