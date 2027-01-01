import assert from "node:assert/strict";
import { getEventListeners } from "node:events";
import { existsSync } from "node:fs";
import test from "node:test";
import { answer, assignment, assistant, check, fake, ok, report, settled, stream, task } from "./fixtures/host.mjs";

const complete = report("complete");
const more = report("continue");

test("JSONL recovery: final assistant answer survives context-only notices; split on LF only", async () => {
  const text = "a\u2028b\u2029c";
  const notice = { role: "custom", customType: "status", content: "ignore", display: false, timestamp: 1 };
  const run = stream(
    { type: "session" }, { type: "agent_start" },
    assistant("old", { stopReason: "error", errorMessage: "retry" }),
    { type: "agent_end", willRetry: true }, { type: "auto_retry_start" }, { type: "agent_start" },
    { type: "message_update", assistantMessageEvent: { type: "text_delta", delta: "ignore" } },
    assistant("", { responseModel: "provider-revision", content: [
      { type: "thinking", thinking: "ignore" }, { type: "text", text },
    ] }),
    { type: "turn_end" }, { type: "agent_end", willRetry: false },
    { type: "message_start", message: notice }, { type: "message_end", message: notice },
    { type: "optional_event" }, settled,
  );
  const f = await fake([{ ...run, stdout: run.stdout.replaceAll("\n", "\r\n") }]);
  const result = await f.consult();
  assert.equal(result.outcome, "completed");
  assert.equal(result.response, text);
  assert.doesNotMatch(result.text, /retry|old|ignore/);

  // Pi reports unmatched secondary scope patterns and registrations disabled by --no-mcp on stderr.
  for (const warning of [
    'Warning: No models match pattern "secondary/*"',
    'Extension error (fixture.ts): MCP server "fixture" is registered, but no loaded extension connects MCP servers; another extension may have replaced the built-in MCP support',
  ]) {
    const valid = await fake([{ ...run, stderr: warning }, { ...complete, stderr: warning }]);
    const assessment = await valid.consult();
    assert.equal(assessment.outcome, "completed", warning);
    assert.equal(assessment.response, text);
    assert.equal((await valid.loop()).outcome, "worker_reported_complete", warning);

    for (const [error, reason] of [
      ['Warning: No models match pattern "p/x"', /model/i],
      ['Warning: No models match pattern "P/X"', /model/i],
      ['Warning: No models match pattern "p/x:high"', /model/i],
      ['Warning: No models match pattern "p/*"', /model/i],
      ['Warning: No models match pattern "x"', /model/i],
      ["Falling back to another model", /model/i],
      ["Failed to load extension: policy", /resource/i],
      ["Extension error (policy.ts): registration failed", /resource/i],
    ]) {
      const stderr = `${warning}\n${error}\n`;
      const invalid = await fake([{ ...run, stderr }, { ...complete, stderr }]);
      for (const failure of [await invalid.consult(), await invalid.loop({ ...task, check })]) {
        assert.equal(failure.outcome, "failed", stderr);
        assert.match(failure.reason, reason);
        assert.equal(failure.response, undefined);
      }
      assert.equal(invalid.calls.length, 2);
    }
  }
});

test("parser assignments and annotations survive consultation and continue summaries within bounds", async () => {
  const text = "src/parser.ts:42 — token = lexer.next() runs only before the loop, so the parser repeats the same token forever. Move it inside the loop.\n" +
    "The password: string annotation does not validate the input.\n" +
    "cookie: ()=>string; // returns the session identifier\n" +
    "  cookie: string; // not validated\nauthorization: boolean;\n";
  const raw = `\x1b[31m${text}\x1b[0m\x07` + "x".repeat(33000);
  const f = await fake([answer(raw), report("continue", raw), complete]);
  const result = await f.consult();
  assert.equal(result.outcome, "completed");
  assert.equal((await f.loop()).outcome, "worker_reported_complete");
  const summary = assignment(f.calls[2]).evidence.summary;
  assert.deepEqual([result.response, summary].map(value => value.slice(0, text.length + 1)), [text + "x", text + "x"]);
  assert.equal(result.response.slice(32768), "… [shortened]");
  assert.equal(summary.slice(2048), "… [shortened]");
});

test("no success from broken framing, stale completion, wrong identity or partial output", async () => {
  const last = assistant("partial"), done = answer("partial");
  for (const [reply, reason] of [
    [{ ...done, code: 7, stderr: "failure" }, /code 7/],
    [{ ...done, stderr: "Falling back to another model" }, /model/i],
    [{ ...done, stderr: "Failed to load extension: policy" }, /resource/i],
    [{ ...done, stdout: done.stdout.trimEnd() }, /framing/i],
    [{ ...done, stdout: "{broken}\n" + done.stdout }, /JSONL/],
    [stream(null, last, settled), /event/i], [stream({ type: "message_end" }, settled), /message_end/],
    [stream(last, { type: "agent_end" }), /settled/],
    [stream(last, { type: "agent_settled" }), /settled/],
    [stream(last, { ...settled, aborted: true }), /aborted/],
    [stream(last, settled, { type: "agent_start" }, settled), /message_end/],
    [stream(last, settled, { type: "turn_start" }), /settled/],
    [stream(last, { type: "agent_end", willRetry: true }, settled), /message_end/],
    [stream(last, { type: "message_start", message: { role: "user", content: "next" } }, settled), /message_end/],
    [stream(last, { type: "message_end", message: { role: "user", content: "next" } }, settled), /message_end/],
    [stream(last, { type: "message_end", message: { role: "toolResult" } }, settled), /message_end/],
    [answer("partial", { provider: "other" }), /model/i], [answer("partial", { model: "other" }), /model/i],
    [answer("partial", { content: [...last.message.content, { type: "toolCall" }] }), /usable/i],
    [answer(" \t"), /usable/i],
    ...["length", "aborted", "error", "toolUse", "pending", "deferred"].map(stopReason =>
      [answer("partial", { stopReason, errorMessage: "reason" }), new RegExp(stopReason)]),
  ]) {
    const f = await fake([reply]);
    const result = await f.consult();
    assert.equal(result.outcome, "failed", String(reason));
    assert.match(result.reason, reason);
    assert.equal(result.response, undefined);
    if (reply.stdout.includes('"errorMessage"')) assert.match(result.diagnostic, /reason\npartial/);
  }
});

test("only the final completed assistant report controls the loop; malformed and blocked never check", async () => {
  const decoy = assistant('{"status":"complete","summary":"DONE"}');
  for (const text of [
    "DONE", "CLEAN", "[]", "{}", '{"status":"complete"}', '{"status":"done","summary":"ok"}',
    '{"status":"continue","summary":1}', '{"status":"blocked","summary":"why","blocker":" "}',
    'before ' + decoy.message.content[0].text, decoy.message.content[0].text.repeat(2),
  ]) {
    const f = await fake([stream(decoy, { type: "tool_execution_end", result: decoy.message.content },
      assistant(text), settled)]);
    const r = await f.loop({ ...task, check });
    assert.equal(r.outcome, "failed", text);
    assert.match(r.reason, /report/);
    assert.equal(r.attempts, 1);
    assert.equal(f.calls.length, 1);
  }
  const blocked = await fake([answer('```json\n{"status":"blocked","summary":"waiting","blocker":"access"}\n```')]);
  const r = await blocked.loop({ ...task, check });
  assert.equal(r.outcome, "blocked");
  assert.equal(r.blocker, "access");
  assert.match(r.text, /waiting[\s\S]*access/);
  assert.equal(blocked.calls.length, 1);
});

test("last pass: cross both worker statuses with absent, zero and ordinary nonzero checks", async () => {
  for (const status of ["complete", "continue"]) {
    for (const code of [null, 0, 1]) {
      const f = await fake([report(status), { ...ok, code, stderr: "authentication required" }]);
      const r = await f.loop({ ...task, maxPasses: 1, ...code !== null && { check } });
      const expected = status === "continue" || code === 1 ? "limit_reached" :
        code === 0 ? "check_passed" : "worker_reported_complete";
      assert.equal(r.outcome, expected, r.text);
      assert.equal(r.attempts, 1);
      assert.equal(f.calls.length, code === null ? 1 : 2);
      assert.equal(r.check?.code, code ?? undefined);
      if (code === null) assert.deepEqual(assignment(f.calls[0]), task);
      else assert.equal(f.calls[1].opts.timeout, 300000);
      if (expected === "worker_reported_complete") assert.match(r.text, /no executable/i);
      if (expected === "check_passed") assert.match(r.text, /verify.*exit 0/);
    }
  }
});

test("fixed argv, bounded latest evidence and original task through failing, passing-continue and complete passes", async () => {
  const acceptance = { ...check, args: [...check.args, " ' \" \\ $HOME `date`\n漢字 🧩\r\n "] };
  const params = structuredClone({ ...task, context: "evidence", check: { ...acceptance, timeoutSeconds: 7 } });
  const f = await fake([
    () => {
      params.check.command = "changed";
      params.check.args[0] = "changed";
      params.task = "changed";
      return report("complete", "first");
    },
    { ...ok, code: 1, stderr: "failed: secret = lookup() returned null\nAuthorization: Basic synthetic-private\n" +
      "log: Authorization: Basic synthetic-private\nCookie: session=synthetic-private\n" +
      '{"Authorization":"Basic synthetic-auth"}\n{"Cookie":"session=synthetic-cookie"}\n' +
      '{"X-Api-Key":"synthetic-key"}\n--password=synthetic-password\n--token synthetic-token\n' + "a".repeat(5000) },
    report("continue", "remaining"), { ...ok, stdout: "passed" }, report("complete", "done"), ok,
  ]);
  const r = await f.loop(params);
  assert.equal(r.outcome, "check_passed", r.text);
  assert.equal(r.attempts, 3);
  assert.equal(r.summary, "done");
  assert.equal(f.calls.length, 6);
  assert.equal(f.updates.length, 3);
  for (let i = 0; i < 3; i++) {
    assert.ok(f.updates[i].includes(`${i + 1}/3`) && f.updates[i].includes("p/x"));
    const worker = f.calls[2 * i], verify = f.calls[2 * i + 1];
    assert.equal(worker.command, process.execPath);
    assert.ok(worker.args.includes("--no-session"));
    assert.equal(worker.opts.timeout, 900000);
    assert.equal(verify.command, acceptance.command);
    assert.deepEqual(verify.args, acceptance.args);
    assert.deepEqual(verify.opts, { ...worker.opts, timeout: 7000 });
    const { evidence, ...original } = assignment(worker);
    assert.deepEqual(original, { ...task, context: "evidence", acceptance });
    assert.doesNotMatch(worker.file?.text ?? worker.args.at(-1), /private|parent context|message_end/i);
    if (i === 0) assert.equal(evidence, undefined);
    if (i === 1) {
      assert.equal(evidence.summary, "first");
      assert.equal(evidence.check.code, 1);
      assert.deepEqual(evidence.check.diagnostic.split("\n", 4), [
        "failed: secret = lookup() returned null", "[redacted]", "log: [redacted]", "[redacted]",
      ]);
      assert.doesNotMatch(evidence.check.diagnostic, /synthetic-/);
      assert.ok(evidence.check.diagnostic.length < 2100);
    }
    if (i === 2) assert.deepEqual(evidence, { summary: "remaining", check: { command: "verify", code: 0, diagnostic: "passed" } });
  }
  const exhausted = await fake([more, more, more]);
  assert.equal((await exhausted.loop()).outcome, "limit_reached");
  assert.equal(exhausted.calls.length, 3);
});

test("known launch failures stop immediately, unlike authentication text in a check failure", async () => {
  for (const [response, reason] of [
    [new Error("private"), /launch failed/],
    [{ ...ok, code: 1, stderr: "spawn verify ENOENT" }, /ENOENT/],
    [{ ...ok, code: 1, stderr: "Error: spawn verify EACCES" }, /EACCES/],
    [{ ...ok, code: 1, stderr: "spawn verify EINVAL" }, /EINVAL/],
    [{ ...ok, code: 1, stderr: "spawn verify ENAMETOOLONG" }, /ENAMETOOLONG/],
  ]) {
    const f = await fake([more, response]);
    const result = await f.loop({ ...task, check });
    assert.equal(result.outcome, "failed");
    assert.match(result.reason, reason);
    assert.doesNotMatch(result.text, /private/);
    assert.equal(result.attempts, 1);
    assert.equal(f.calls.length, 2);
  }
  for (const [code, stderr, stdout = ""] of [
    [1, "Invalid API key"],
    [1, "", "error: unable to locate credentials"],
    [253, 'Unable to locate credentials. You can configure credentials by running "aws configure".'],
    [1, "authentication required"],
    [1, "not ok 1 - authentication required for anonymous requests"],
    [1, "FAIL handles missing API key"],
    [1, 'AssertionError: expected "spawn verify ENOENT"'],
    [1, `AssertionError: expected 'Unable to locate credentials. You can configure credentials by running "aws configure".'`],
  ]) {
    const f = await fake([complete, { ...ok, code, stderr, stdout }, complete, ok]);
    const result = await f.loop({ ...task, check });
    assert.equal(result.outcome, "check_passed", result.text);
    assert.equal(result.attempts, 2);
    assert.equal(f.calls.length, 4);
    assert.deepEqual(assignment(f.calls[2]).evidence.check, { command: check.command, code, diagnostic: stderr || stdout });
  }
});

test("worker and check deadlines and combined output cap terminate without parsing a successful prefix", async () => {
  for (const checking of [false, true]) {
    for (const truncated of [false, true]) {
      const stderr = "-----BEGIN PRIVATE KEY-----\nsynthetic-private\n-----END PRIVATE KEY-----\n" + "x".repeat(5000);
      const failure = { ...complete, code: 143, killed: true, truncated, stderr };
      const f = await fake(checking ? [complete, failure] : [failure]);
      const result = await f.loop({ ...task, workerTimeoutSeconds: 2, check: { ...check, timeoutSeconds: 3 } });
      assert.equal(result.outcome, "failed");
      assert.match(result.reason, checking ? /^Check/ : /^Worker/);
      assert.match(result.reason, truncated ? /16 MiB/ : /timed out/);
      assert.ok(result.diagnostic.length < 2100);
      assert.doesNotMatch(result.text, /private/);
      assert.equal(result.attempts, 1);
      assert.equal(f.calls.length, checking ? 2 : 1);
      assert.equal(f.calls.at(-1).opts.timeout, checking ? 3000 : 2000);
      assert.equal(f.calls.at(-1).opts.maxBuffer, 16 * 1024 ** 2);
    }
  }
});

test("abort reaches the active stage, wins over killed/truncated and prevents all subsequent launches", async () => {
  for (const checking of [false, true]) {
    const controller = new AbortController();
    const { signal } = controller;
    const started = Promise.withResolvers();
    const waitForAbort = call => new Promise(resolve => {
      started.resolve(call);
      call.opts.signal.addEventListener("abort", () => resolve({ ...complete, code: 143, killed: true, truncated: true }), { once: true });
    });
    const f = await fake(checking ? [more, waitForAbort] : [waitForAbort]);
    const pending = f.loop({ ...task, check, context: "x".repeat(70000) }, signal);
    const call = await Promise.race([started.promise, pending]);
    assert.equal(call.opts.signal, signal);
    assert.equal(f.calls.length, checking ? 2 : 1);
    assert.equal(existsSync(f.calls[0].file.path), !checking);
    controller.abort();
    const r = await pending;
    assert.equal(r.outcome, "cancelled");
    assert.equal(r.attempts, 1);
    assert.equal(existsSync(f.calls[0].file.path), false);
    assert.equal(getEventListeners(signal, "abort").length, 0);
    assert.equal((await f.loop(task, signal)).attempts, 0);
    assert.equal(f.calls.length, checking ? 2 : 1);
  }
  const cancel = new AbortController();
  const f = await fake([() => { cancel.abort(); return complete; }]);
  assert.equal((await f.loop({ ...task, check }, cancel.signal)).outcome, "cancelled");
  assert.equal(f.calls.length, 1);
});

test("one loop owns the instance across worker, check and failed exit; overlapping requests never release it", async () => {
  const worker = Promise.withResolvers(), verifier = Promise.withResolvers();
  const ready = Promise.withResolvers();
  const f = await fake([worker.promise, () => { ready.resolve(); return verifier.promise; }, complete]);
  const pending = f.loop({ ...task, check });
  for (let stage = 0; stage < 2; stage++) {
    const other = await f.loop();
    assert.equal(other.attempts, 0);
    assert.match(other.reason, /busy/);
    if (!stage) {
      worker.resolve(more);
      await Promise.race([ready.promise, pending]);
    }
    assert.equal(f.calls.length, 2);
  }
  verifier.reject(new Error("launch failure"));
  assert.equal((await pending).outcome, "failed");
  assert.equal((await f.loop()).outcome, "worker_reported_complete");
  assert.equal(f.calls.length, 3);
});
