import assert from "node:assert/strict";
import { after } from "node:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { probe } from "../load.mjs";

// Resolve only the public peer imports against the installation that ran the probe.
// The test process needs no node_modules, Pi config, credentials or running session.
export const host = probe();
export const scratch = mkdtempSync(join(import.meta.dirname, "host-"));
after(() => rmSync(scratch, { recursive: true, force: true }));
const agent = join(scratch, "agent");
mkdirSync(agent);
// node:os reads native temp variables, not a replacement process.env object.
process.env.TMPDIR = process.env.TEMP = process.env.TMP = scratch;
process.env = {
  // Pi excludes ~/.agents/skills from *project* trust by comparing the real home path.
  HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE, SystemRoot: process.env.SystemRoot,
  TMPDIR: scratch, TEMP: scratch, TMP: scratch, PATH: process.env.PATH, SYSTEM2_PI_DIR: process.env.SYSTEM2_PI_DIR,
  PI_CLI_JS: process.env.PI_CLI_JS,
  PI_OFFLINE: "1", PI_CODING_AGENT_DIR: agent,
};
assert.equal(tmpdir(), scratch);
const hooks = registerHooks({
  resolve(name, context, next) {
    const peer = ["@earendil-works/pi-coding-agent", "typebox", "typebox/value"].includes(name);
    return next(name, peer ? { ...context, parentURL: pathToFileURL(join(host.root, "package.json")).href } : context);
  },
});
export const sdk = await import("@earendil-works/pi-coding-agent");
const { default: install } = await import("../../extensions/index.ts");
hooks.deregister();
assert.equal(sdk.VERSION, host.version);

export const model = { provider: "p", id: "x" };
export const task = { task: "fix parser", scope: "parser only" };
export const question = { question: "review parser" };
export const check = { command: "verify", args: ["test; echo", "$VAR", "two words", ""] };
export const ok = { code: 0, killed: false, truncated: false, stdout: "", stderr: "" };
export const settled = { type: "agent_settled", aborted: false };

export function assistant(text, fields) {
  return { type: "message_end", message: {
    role: "assistant", provider: model.provider, model: model.id, stopReason: "stop",
    content: [{ type: "text", text }], ...fields,
  } };
}

export function stream(...events) {
  return { ...ok, stdout: events.map(event => JSON.stringify(event) + "\n").join("") };
}

export function answer(text, fields) {
  return stream(assistant(text, fields), { type: "agent_end", willRetry: false }, settled);
}

export function report(status, summary = "summary") {
  return answer(JSON.stringify({ status, summary }));
}

export function assignment(call) {
  return JSON.parse((call.file?.text ?? call.args.at(-1)).split("Assignment JSON:\n")[1]);
}

// Exercise the real factory and registered handlers, never Pi's dispatch path.
// Record everything before yielding to a scripted result, rejection or deferred completion.
export async function fake(replies = [], options = {}) {
  const calls = [], updates = [], events = {}, tools = {};
  const ctx = {
    cwd: options.cwd ?? scratch, isProjectTrusted: () => options.trusted ?? false,
    getSystemPrompt: () => options.prompt ?? "Parent context, never forward",
    sessionManager: sdk.SessionManager.inMemory(options.cwd ?? scratch),
    model, scopedModels: [], modelRegistry: {
      getAll: () => options.models ?? [model],
      getAvailable: () => options.available ?? options.models ?? [model],
    },
    ...options.ctx,
  };
  install({
    on: (event, handler) => { events[event] = handler; },
    registerFlag: () => {},
    getFlag: options.getFlag ?? (() => false),
    registerTool: tool => { tools[tool.name] = tool; },
    getAllTools: () => (options.parent ?? host.after).all,
    getActiveTools: () => (options.parent ?? host.after).active,
    getSettings: () => options.settings ?? {},
    async exec(command, args, opts) {
      const call = { command, args: [...args], opts };
      calls.push(call);
      if (args.at(-2) === "--" && args.at(-1).startsWith("@")) {
        const path = args.at(-1).slice(1);
        call.file = { path, text: readFileSync(path, "utf8"), mode: statSync(path).mode & 0o777 };
      }
      const reply = replies.shift();
      if (reply instanceof Error) throw reply;
      return typeof reply === "function" ? reply(call) : reply;
    },
  });
  const { argv, execPath } = process;
  try {
    process.execPath = options.command ?? execPath;
    process.argv = [process.execPath, options.entry ?? host.entry, ...(options.flags ?? [])];
    await events.session_start({}, ctx);
  } finally {
    Object.assign(process, { argv, execPath });
  }
  async function call(name, params, signal) {
    const tool = tools[name];
    const result = await tool.execute("fixture", tool.prepareArguments(params), signal, u => updates.push(u.content[0].text), ctx);
    const text = result.content[0].text;
    assert.ok(text.includes(result.details.outcome));
    return { ...result.details, text };
  }
  return {
    ctx, tools, calls, updates, events,
    consult: (params = question, signal) => call("system2_consult", params, signal),
    loop: (params = task, signal) => call("system2_stateless_loop", params, signal),
  };
}
