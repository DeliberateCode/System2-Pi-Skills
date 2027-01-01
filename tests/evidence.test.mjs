import assert from "node:assert/strict";
import test from "node:test";
import { answer, assistant, fake, host, model, question } from "./fixtures/host.mjs";

const input = { ...question, mode: "evidence", context: "target 17; actual 14" };
const grant = "--system2-evidence-only";
const embedded = ["--mode", "rpc", "--append-system-prompt", "private", grant];

async function session({ flags = [], mode = "tui", getFlag, edit, select, reply, ...ctx } = {}) {
  const previews = [], choices = [], requests = [];
  const parent = { ...host.after, active: [...host.after.active, "system2_consult"] };
  const f = await fake([], {
    flags, getFlag, parent,
    ctx: { mode, hasUI: true, ui: {
      editor(title, text) { previews.push(text); return edit ? edit(text) : text; },
      select(title, options) { choices.push({ title, options }); return select ? select(options) : options[1]; },
    }, ...ctx },
  });
  f.ctx.modelRegistry.streamSimple = (...args) => {
    requests.push(args);
    return reply ? reply(...args) : [{ type: "done", reason: "stop", message: assistant("review").message }];
  };
  return { ...f, previews, choices, requests };
}

test("omitted mode and explicit inspect run the same inspection worker", async () => {
  // Compare the actual assignment, not the unique temporary path used for each @file.
  const invocation = ({ command, args, file }) => [command, ...args.slice(0, -1), file?.text ?? args.at(-1)];
  for (const params of [question, { ...question, context: "x".repeat(70000) }]) {
    const f = await fake([answer("ok"), answer("ok")]);
    assert.equal((await f.consult(params)).outcome, "completed");
    assert.equal((await f.consult({ ...params, mode: "inspect" })).outcome, "completed");
    assert.deepEqual(invocation(f.calls[0]), invocation(f.calls[1]));
  }
  const f = await fake();
  await assert.rejects(f.consult({ ...input, mode: "auto" }), /Invalid/);
  await assert.rejects(f.consult({ ...input, authorized: true }), /Invalid/);
});

test("only the reviewed assignment and fixed instructions reach a fresh, tool-free request", async () => {
  const f = await session();
  const context = "start" + "x".repeat(100000) + "end";
  const result = await f.consult({ ...input, context, thinking: "low" });
  assert.equal(result.outcome, "completed", result.reason);
  assert.equal(result.response, "review");
  assert.equal(f.calls.length, 0);
  assert.equal(f.requests.length, 1);
  const [[selected, request, opts]] = f.requests;
  assert.deepEqual(selected, model);
  assert.deepEqual(Object.keys(request), ["messages"]);
  const [system, user] = request.messages;
  assert.deepEqual(request.messages.map(m => m.role), ["system", "user"]);
  assert.match(system.content, /no tools/);
  assert.doesNotMatch(system.content, /Parent context/);
  assert.deepEqual(JSON.parse(user.content), { ...question, context });
  assert.deepEqual(f.previews, ["p/x\n\n" + user.content]);
  assert.match(f.choices[0].title, /p\/x.*hooks/);
  assert.equal(f.choices[0].options[0], "Do not send");
  assert.equal(opts.reasoning, "low");
  assert.deepEqual([opts.disableContinuation, opts.cacheRetention], [true, "none"]);
});

test("trusted evidence-only launches never grant workers, including when no prompt is supplied", async () => {
  for (const flags of [embedded, ["--mode", "rpc", grant], ["--system-prompt", "private", grant]]) {
    const f = await session({ flags, mode: flags.includes("rpc") ? "rpc" : "tui",
      getFlag: name => name === grant.slice(2) });
    assert.equal((await f.consult(input)).outcome, "completed");
    for (const result of [await f.consult(), await f.consult({ ...question, mode: "inspect" }), await f.loop()]) {
      assert.equal(result.outcome, "failed");
    }
    assert.equal(f.requests.length, 1);
    assert.equal(f.calls.length, 0);
  }
});

test("unauthorized or ambiguous launches block evidence, inspection and loops", async () => {
  for (const flags of [
    ["--system-prompt", "private"], ["--append-system-prompt", "private"],
    [grant + "=false"], [grant, grant], [grant, "--api-key", "key"], [grant, "--other"],
    [...embedded, "--mode", "rpc"], [...embedded, "--system-prompt", "extra"],
    [...embedded, "--append-system-prompt", "extra"],
  ]) {
    const f = await session({ flags, getFlag: () => true });
    for (const result of [await f.consult(input), await f.consult(), await f.loop()]) assert.equal(result.outcome, "failed");
    assert.deepEqual([f.previews, f.requests, f.calls], [[], [], []]);
  }
});

test("unavailable, cancelled, edited or declined confirmation never sends", async () => {
  for (const options of [{ hasUI: false }, { ui: {} }, { mode: "rpc", flags: ["--mode", "rpc"] },
    { mode: "rpc", flags: embedded, getFlag: () => false },
    { getSystemPrompt: () => "You are the System2 test-engineer specialist." }]) {
    const f = await session(options);
    assert.equal((await f.consult(input)).outcome, "failed");
    assert.deepEqual([f.previews, f.requests], [[], []]);
  }
  for (const options of [{ edit: () => undefined }, { edit: s => s.slice(0, 10) },
    { select: () => undefined }, { select: choices => choices[0] }, { select: () => true }]) {
    const f = await session(options);
    assert.equal((await f.consult(input)).outcome, "cancelled");
    if (options.edit) assert.equal(f.choices.length, 0);
    assert.deepEqual([f.requests, f.calls], [[], []]);
  }
});

test("recheck permission, prompt, trust, availability and model scope after confirmation", async () => {
  for (const change of [
    ctx => { ctx.getSystemPrompt = () => "new policy"; },
    ctx => { ctx.isProjectTrusted = () => true; },
    ctx => { ctx.scopedModels = [{ model: { ...model, id: "other" } }]; },
    ctx => { ctx.modelRegistry.getAvailable = () => []; },
    ctx => { ctx.model = { ...model, id: "other" }; },
    ctx => { ctx.modelRegistry.getAll = () => [{ ...model, baseUrl: "changed" }]; },
    ctx => { ctx.allowed = false; },
  ]) {
    const f = await session({ mode: "rpc", flags: embedded, allowed: true, getFlag: () => f.ctx.allowed,
      select: options => { change(f.ctx); return options[1]; } });
    assert.equal((await f.consult(input)).outcome, "failed");
    assert.equal(f.choices.length, 1);
    assert.equal(f.requests.length, 0);
  }
});

test("tool calls, wrong models and incomplete responses cannot become assessments", async () => {
  for (const message of [{ model: "other" }, { responseModel: "other" }, { stopReason: "length" },
    { content: [{ type: "toolCall", name: "read" }] }, { content: [] }]) {
    const f = await session({ reply: () => [{ type: "done", reason: "stop", message: assistant("secret", message).message }] });
    const outcome = await f.consult(input);
    assert.equal(outcome.outcome, "failed");
    assert.doesNotMatch(outcome.text, /secret/);
  }
});

test("shutdown and caller cancellation interrupt a stream; timeout interrupts preview", async () => {
  for (const shutdown of [true, false]) {
    const caller = new AbortController();
    const f = await session({ reply: async function* () {
      if (shutdown) f.events.session_shutdown();
      else caller.abort();
    } });
    assert.equal((await f.consult(input, caller.signal)).outcome, "cancelled");
    assert.equal(f.requests[0][2].signal.aborted, true);
  }
  const f = await session({ edit: text => new Promise(resolve => setTimeout(resolve, 120, text)) });
  assert.match((await f.consult({ ...input, timeoutSeconds: 0.03 })).reason, /timed out/);
  assert.deepEqual([f.choices, f.requests], [[], []]);
});
