import assert from "node:assert/strict";
import test from "node:test";
import { getEventListeners } from "node:events";
import { chmodSync, existsSync, mkdtempSync, readdirSync, readFileSync, renameSync, statSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { assistant, fake, model, scratch, sdk } from "./fixtures/host.mjs";

const start = { action: "start", message: "Review a proposal" };
const usage = { input: 20, cacheRead: 0, output: 5 };
const done = (text, fields) => ({ type: "done", reason: "stop", message: assistant(text, { usage, timestamp: 1, ...fields }).message });
const user = content => ({ role: "user", content, timestamp: 1 });
const toolResult = result => ({ role: "toolResult", toolName: "system2_inquiry", toolCallId: "fixture", timestamp: Date.now(), ...result });

function diskParent() {
  const parent = sdk.SessionManager.create(scratch, mkdtempSync(join(scratch, "parent-")));
  parent.appendMessage(user("PARENT-ONLY"));
  return parent;
}

async function interview(parent = sdk.SessionManager.inMemory(scratch), options = {}) {
  const f = await fake([], { ...options, ctx: { sessionManager: parent, ...options.ctx } });
  const tool = f.tools.system2_inquiry;
  assert.equal(tool?.executionMode, "sequential");
  const requests = [];
  f.respond = () => [done("What evidence?")];
  f.ctx.modelRegistry.streamSimple = (model, context, options) => {
    const request = { model, context, options };
    requests.push(request);
    return f.respond(request);
  };
  async function turn(params, signal) {
    const result = await tool.execute("fixture", tool.prepareArguments(params), signal, undefined, f.ctx);
    const { outcome, receipt } = result.details;
    const text = result.content[0].text;
    assert.ok(text.includes(outcome));
    if (outcome === "completed") {
      assert.ok(text.includes(receipt.id) && text.includes(receipt.mode));
      assert.ok(!text.includes(receipt.owner));
      parent.appendMessage(toolResult(result));
    } else {
      assert.equal(receipt, undefined);
      assert.equal(result.details.response, undefined);
      assert.doesNotMatch(JSON.stringify(result), /PRIVATE/);
    }
    return { ...result.details, text, usage: result.usage };
  }
  return Object.assign(f, { tool, parent, requests, turn });
}

function hold(f) {
  const started = Promise.withResolvers(), release = Promise.withResolvers();
  f.respond = async function* (request) {
    started.resolve(request.options.signal);
    yield await release.promise;
  };
  return { started: started.promise, finish: () => release.resolve(done("PRIVATE late answer")) };
}

test("raw and direct inquiry calls enforce action, size, lead and exact model policy before dispatch", async () => {
  const { tool, ctx, requests } = await interview();
  const id = ctx.sessionManager.getSessionId();
  for (const input of [{}, { ...start, action: "resume" }, { ...start, id }, { ...start, message: "\t" },
    { ...start, message: "界".repeat(90000) }, { ...start, model: "p/x" }, { ...start, persist: "true" },
    ...[0, 2147484, "2", null].map(timeoutSeconds => ({ ...start, timeoutSeconds })),
    { action: "reply", id }, { ...start, action: "reply" }, { ...start, action: "reply", id: "../x" },
    { action: "end" }, { ...start, action: "end", id }, { action: "end", id, timeoutSeconds: 2 }]) {
    assert.throws(() => tool.prepareArguments(input));
    assert.equal((await tool.execute("invalid", input, undefined, undefined, ctx)).details.outcome, "failed");
  }
  assert.equal(requests.length, 0);
  for (const options of [{ prompt: "You are the System2 executor specialist." }, { available: [] },
    { flags: ["--models", "other"] }, { settings: { enabledModels: ["other"] } },
    { ctx: { scopedModels: [{ model: { ...model, id: "other" } }] } }]) {
    const f = await interview(undefined, options);
    assert.equal((await f.turn(start)).outcome, "failed");
    assert.equal(f.requests.length, 0);
  }
});

test("memory is isolated, lost on reload and closed without a provider even for a file-backed parent", async () => {
  for (const parent of [diskParent(), sdk.SessionManager.inMemory(scratch)]) {
    const persist = !parent.getSessionFile();
    const dir = parent.getSessionDir() || scratch;
    const before = readdirSync(dir);
    const other = { ...model, id: "y" };
    const f = await interview(parent, { models: [model, other], ctx: { thinkingLevel: "off" } });
    const { receipt: { id, mode } } = await f.turn({ ...start, persist });
    assert.equal(mode, "memory");
    const reply = { action: "reply", id, persist, message: "New evidence" };
    assert.equal((await (await interview(parent)).turn(reply)).outcome, "failed");
    f.ctx.model = other;
    assert.equal((await f.turn(reply)).outcome, "failed");
    f.ctx.model = model;
    assert.equal((await f.turn(reply)).outcome, "completed");
    await f.turn({ ...start, message: "Separate", persist });
    assert.deepEqual(f.requests.map(r => r.context.messages.length), [2, 4, 2]);
    assert.equal(f.requests[0].options.reasoning, undefined);
    f.ctx.model = undefined;
    assert.equal((await f.turn({ action: "end", id, persist })).receipt.open, false);
    f.ctx.model = model;
    assert.equal((await f.turn(reply)).outcome, "failed");
    assert.equal(f.requests.length, 3);
    assert.deepEqual(readdirSync(dir), before);
  }
});

test("the configured Anthropic primary runs without fallback; response model mismatch never commits", async () => {
  const fallback = { provider: "anthropic", model: "another", cost: { input: 1, output: 1, cacheRead: 1, cacheWrite: 1 } };
  const primary = { api: "anthropic-messages", provider: "anthropic", id: "claude-fable-5",
    compat: { allowedFallbackModels: [fallback], supportsLongCacheRetention: true } };
  const original = structuredClone(primary);
  const settings = { transport: "sse", thinkingBudgets: { low: 512 }, retry: { provider: { timeoutMs: 5000, maxRetries: 2 } },
    websocketConnectTimeoutMs: 1000 };
  const f = await interview(undefined, { settings, models: [primary], ctx: { model: primary, thinkingLevel: "low" } });
  f.respond = () => [done("Opening", { provider: primary.provider, model: primary.id })];
  const { receipt: { id } } = await f.turn(start);
  const reply = { action: "reply", id, message: "PRIVATE discarded" };
  f.respond = () => [done("PRIVATE answer", { provider: primary.provider, model: primary.id, responseModel: "another" })];
  const mismatch = await f.turn(reply);
  assert.equal(mismatch.outcome, "failed");
  assert.match(mismatch.reason, /model/i);
  f.respond = () => [done("Confirmed", { provider: primary.provider, model: primary.id, responseModel: primary.id })];
  assert.equal((await f.turn({ ...reply, message: "Keep" })).outcome, "completed");
  assert.equal(f.requests.length, 3);
  assert.doesNotMatch(JSON.stringify(f.requests[2].context), /PRIVATE/);
  for (const { model: request, context, options } of f.requests) {
    assert.notEqual(request, primary);
    assert.notEqual(request.compat, primary.compat);
    assert.deepEqual(request, { ...original, compat: { supportsLongCacheRetention: true } });
    assert.deepEqual(Object.keys(context), ["messages"]);
    assert.deepEqual(options, { signal: options.signal, maxRetries: 0, cacheRetention: "none", disableContinuation: true,
      reasoning: "low", thinkingBudgets: settings.thinkingBudgets, transport: "sse", timeoutMs: 5000, websocketConnectTimeoutMs: 1000 });
  }
  assert.deepEqual(primary, original);
});

test("only complete bounded text reaches the parent, redacted and without reasoning or raw errors", async () => {
  const f = await interview(undefined, { ctx: { model: { ...model, contextWindow: 100 } } });
  const block = { type: "text", text: "PRIVATE" };
  const huge = "x".repeat(16 * 1024 ** 2 + 1);
  for (const events of [[{ type: "text_delta", delta: "PRIVATE" }], [{ type: "error", error: done("PRIVATE").message }],
    [{ ...done("PRIVATE"), reason: "length" }], [done("PRIVATE", { stopReason: "aborted" })], [done(" ")],
    [done("PRIVATE", { model: "other" })], [done("PRIVATE", { usage: { ...usage, input: 101 } })],
    [done("", { content: [block, { type: "toolCall" }] })], [done("x".repeat(32769))],
    [{ type: "thinking_delta", delta: huge }, done("PRIVATE")],
    [done("", { content: [block, { type: "thinking", thinking: huge }] })]]) {
    f.respond = () => events;
    assert.equal((await f.turn(start)).outcome, "failed");
  }
  f.respond = () => { throw new Error("PRIVATE"); };
  assert.equal((await f.turn(start)).outcome, "failed");
  f.respond = () => [done("", { content: [{ type: "thinking", thinking: "PRIVATE" }, { type: "text", text: "Question?\nAuthorization: Bearer PRIVATE" }] })];
  const result = await f.turn(start);
  assert.equal(result.outcome, "completed");
  assert.deepEqual(result.usage, usage);
  assert.match(result.text, /Question/);
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE/);
  assert.doesNotMatch(f.tool.renderCall(start).render(80).join() + f.tool.renderResult({ details: result }).render(80).join(), /Question|proposal/);
});

test("timeout, cancellation, tree change and shutdown release ownership and discard late turns", async () => {
  const f = await interview();
  const { receipt: { id } } = await f.turn(start);
  const reply = { action: "reply", id, message: "PRIVATE staged" };
  for (const event of ["timeout", "caller", "session_tree", "session_shutdown"]) {
    const caller = new AbortController();
    const pending = hold(f);
    const work = f.turn({ ...reply, timeoutSeconds: event === "timeout" ? 0.1 : 2 }, caller.signal);
    const signal = await pending.started;
    if (event === "caller") caller.abort();
    if (event.startsWith("session_")) await f.events[event]({}, f.ctx);
    const result = await work;
    assert.equal(result.outcome, event === "timeout" ? "failed" : "cancelled");
    if (event === "timeout") assert.match(result.reason, /timed out/i);
    assert.equal(signal.aborted, true);
    assert.equal(getEventListeners(caller.signal, "abort").length, 0);
    pending.finish();
    assert.equal(f.requests.at(-1).context.messages.length, 4);
  }
  assert.equal((await f.turn(reply)).outcome, "failed");
  assert.equal(f.requests.length, 5);
});

const persist = { ...start, persist: true };
const resume = id => ({ action: "reply", id, message: "Update", persist: true });
const end = id => ({ action: "end", id, persist: true });
const reopen = parent => sdk.SessionManager.open(parent.getSessionFile(), parent.getSessionDir());
const children = parent => join(parent.getSessionDir(), "system2-inquiry");

test("one native history survives an owner pause and parent reopen; only the winning reply commits", async t => {
  const parent = sdk.SessionManager.open(diskParent().getSessionFile(), mkdtempSync(join(scratch, "storage-")));
  const dir = children(parent);
  const writes = [];
  for (const name of ["appendMessage", "appendCustomEntry"]) {
    const append = sdk.SessionManager.prototype[name];
    t.mock.method(sdk.SessionManager.prototype, name, function (...args) {
      if (this.getSessionDir() === dir) {
        assert.equal(statSync(dir).mode & 0o777, 0o700);
        writes.push([args[0].role ?? "close", existsSync(this.getSessionFile() + ".lock")]);
      }
      return append.apply(this, args);
    });
  }
  const f = await interview(parent);
  const opening = "Survey cutoff: 07:45";
  const first = await f.turn({ ...persist, message: opening });
  assert.equal(first.outcome, "completed", first.reason);
  const { id, file, mode } = first.receipt;
  assert.equal(mode, "disk");
  const path = join(dir, file);
  const system = f.requests[0].context.messages[0];
  assert.equal(system.role, "system");
  assert.ok(system.content);
  assert.deepEqual(readdirSync(dir), [file]);
  parent.appendMessage(assistant("PARENT-ONLY: which route?").message);
  parent.appendMessage(user("PARENT-ONLY: the ferry"));
  const answer = "The owner chose the ferry";
  f.respond = () => [done("What about delays?")];
  const second = await f.turn({ ...resume(id), message: answer });
  assert.equal(second.receipt.file, file);
  const bytes = readFileSync(path);
  const tip = parent.getLeafId();
  const pending = hold(f);
  const loser = f.turn({ ...resume(id), message: "PRIVATE staged" });
  const signal = await pending.started;
  for (const input of [persist, resume(id), end(id)]) assert.match((await f.turn(input)).reason, /busy/i);
  assert.equal(signal.aborted, false);
  assert.equal(parent.getLeafId(), tip);
  assert.deepEqual(readFileSync(path), bytes);
  assert.deepEqual(readdirSync(dir), [file]);

  const fresh = await interview(reopen(parent));
  const update = "The schedule is uncertain";
  fresh.respond = ({ context }) => {
    const time = JSON.stringify(context.messages).match(/\d\d:\d\d/)?.[0];
    return [done(time ? `Can the ferry arrive by ${time}?` : "What cutoff?")];
  };
  // Release the stale turn after the winner commits but before Pi records its receipt.
  const result = await fresh.tool.execute("fixture", { ...resume(id), message: update }, undefined, undefined, fresh.ctx);
  const winner = result.details;
  assert.equal(winner.response, "Can the ferry arrive by 07:45?");
  assert.equal(winner.receipt.id, id);
  assert.equal(winner.receipt.file, file);
  assert.equal(winner.receipt.leaf, sdk.SessionManager.open(path, dir).getLeafId());
  const { context } = fresh.requests[0];
  assert.deepEqual(Object.keys(context), ["messages"]);
  assert.doesNotMatch(JSON.stringify(context), /PARENT-ONLY|PRIVATE|toolsAdded/);
  assert.deepEqual(context.messages[0], system);
  assert.deepEqual(context.messages.slice(1).map(m => [m.role, m.role === "user" ? m.content : m.content[0].text]), [
    ["user", opening], ["assistant", first.response], ["user", answer], ["assistant", second.response], ["user", update],
  ]);
  pending.finish();
  assert.equal((await loser).outcome, "failed");
  assert.equal(f.requests.length, 3);
  assert.equal(reopen(parent).getLeafId(), tip);
  fresh.parent.appendMessage(toolResult(result));
  const saved = sdk.SessionManager.open(path, dir).buildSessionContext().messages;
  assert.deepEqual(saved.slice(0, -1), context.messages);
  assert.equal(saved.at(-1).content[0].text, winner.response);
  const separate = await fresh.turn(persist);
  assert.equal(separate.response, "What cutoff?");
  assert.notEqual(separate.receipt.id, id);
  assert.equal((await fresh.turn(end(id))).receipt.open, false);
  assert.equal(sdk.SessionManager.open(path, dir).getLeafEntry().type, "custom");
  assert.equal((await fresh.turn(resume(id))).outcome, "failed");
  assert.equal(fresh.requests.length, 2);
  assert.equal(existsSync(path + ".lock"), false);
  const initial = [["system", false], ["user", false], ["assistant", false]];
  const pair = [["user", true], ["assistant", true]];
  assert.deepEqual(writes, [...initial, ...pair, ...pair, ...initial, ["close", true]]);
});

test("only the first continuing branch can inherit an inquiry across independently opened parents", async () => {
  const parent = diskParent();
  const { receipt } = await (await interview(parent)).turn(persist);
  const { id, file } = receipt;
  const path = join(children(parent), file);
  const bytes = readFileSync(path);
  const a = await interview(reopen(parent)), b = await interview(reopen(parent));
  const fork = sdk.SessionManager.forkFrom(parent.getSessionFile(), scratch, parent.getSessionDir());
  a.parent.appendMessage(user("first child"));
  b.parent.appendMessage(user("later sibling"));
  for (const other of [b, await interview(parent), await interview(fork), await interview(diskParent())]) {
    assert.equal((await other.turn(resume(id))).outcome, "failed");
    assert.equal((await other.turn(end(id))).outcome, "failed");
    assert.equal(other.requests.length, 0);
    assert.deepEqual(readFileSync(path), bytes);
  }
  assert.equal((await a.turn(resume(id))).outcome, "completed");
  assert.equal((await b.turn(persist)).outcome, "completed");
  assert.equal(b.requests[0].context.messages.length, 2);
});

test("occupied guard, interrupted wait and externally advanced tip discard turns without repair or retry", async () => {
  const parent = diskParent();
  const f = await interview(parent);
  const { receipt: { id, file } } = await f.turn(persist);
  const path = join(children(parent), file);
  const bytes = readFileSync(path);
  const guard = path + ".lock";
  writeFileSync(guard, "other", { flag: "wx" });
  f.respond = () => [done("PRIVATE busy")];
  for (const input of [resume(id), end(id)]) {
    assert.match((await f.turn(input)).reason, /busy/i);
    assert.equal(readFileSync(guard, "utf8"), "other");
    assert.deepEqual(readFileSync(path), bytes);
  }
  unlinkSync(guard);
  const interrupted = hold(f);
  const work = f.turn(resume(id));
  await interrupted.started;
  await f.events.session_shutdown({}, f.ctx);
  assert.equal((await work).outcome, "cancelled");
  interrupted.finish();
  assert.equal(f.requests.length, 3);
  const next = await interview(reopen(parent));
  const pending = hold(next);
  const stale = next.turn(resume(id));
  await pending.started;
  const tip = next.parent.getLeafId();
  reopen(parent).appendMessage(user("external continuation"));
  pending.finish();
  assert.equal((await stale).outcome, "failed");
  assert.equal(next.requests.length, 1);
  assert.equal(next.parent.getLeafId(), tip);
  assert.deepEqual(readFileSync(path), bytes);
  assert.equal(existsSync(guard), false);
});

test("denied, missing or damaged storage cannot create or replace an inquiry on resume", async () => {
  const parent = diskParent();
  const f = await interview(parent);
  const { receipt: { id, file } } = await f.turn(persist);
  const dir = children(parent);
  const path = join(dir, file);
  const bytes = readFileSync(path);
  const denied = async (input = resume(id)) => {
    assert.equal((await f.turn(input)).outcome, "failed");
    assert.equal(f.requests.length, 1);
  };
  await denied({ ...resume(id), persist: false });
  await denied(resume(crypto.randomUUID()));
  chmodSync(dir, 0o755);
  await denied();
  await denied(persist);
  chmodSync(dir, 0o700);
  renameSync(path, path + ".saved");
  await denied();
  assert.equal(existsSync(path), false);
  symlinkSync(path + ".saved", path);
  await denied();
  unlinkSync(path);
  for (const contents of ["", bytes.toString().trimEnd(), bytes + "\n"]) {
    writeFileSync(path, contents);
    await denied();
    assert.equal(readFileSync(path, "utf8"), contents);
  }
  renameSync(path + ".saved", path);
  const original = readFileSync(parent.getSessionFile(), "utf8");
  for (const suffix of ["partial", original.trimEnd().split("\n").at(-1), '{"id":"lost","parentId":"absent"}']) {
    writeFileSync(parent.getSessionFile(), original + suffix);
    await denied();
    assert.equal(readFileSync(parent.getSessionFile(), "utf8"), original + suffix);
  }
  assert.deepEqual(readFileSync(path), bytes);
});
