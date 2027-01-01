import {
  VERSION, type ExtensionAPI, type ExtensionContext, type AgentToolUpdateCallback,
} from "@earendil-works/pi-coding-agent";
import { consultEvidence } from "../src/direct.ts";
import { consultSchema, loopSchema, validate } from "../src/input.ts";
import { loop } from "../src/loop.ts";
import { observeInspection, selectModel } from "../src/policy.ts";
import { excerpt, Failure, result, type Evidence } from "../src/results.ts";
import { capture, evidenceFlag, type Session } from "../src/session.ts";
import { worker } from "../src/worker.ts";

export default function (pi: ExtensionAPI): void {
  const [major, minor] = (VERSION ?? "").split(".").map(Number);
  if (!(major > 1 || (major === 1 && minor >= 10)) || !pi.registerTool || !pi.on || !pi.exec) {
    throw new Error("system2-pi-skills requires Pi 1.10.0 or newer with registerTool, session events and bounded pi.exec.");
  }

  pi.registerFlag(evidenceFlag, {
    type: "boolean", default: false,
    description: "Allow confirmed tool-free consultation without agent hooks; disable inspection and loop workers.",
  });

  let session: Session | Failure | undefined;
  let busy = false;
  function reset() {
    if (session && !(session instanceof Failure)) session.lifetime.abort();
    session = undefined;
  }
  pi.on("session_start", async (_event, ctx) => {
    reset();
    try {
      const observed: Session["observedInspection"] = new Map();
      observeInspection(ctx, pi.getActiveTools?.() ?? [], observed);
      session = await capture(ctx, observed);
    } catch (error) {
      session = error instanceof Failure ? error : new Failure("Cannot identify the Pi CLI or session directories. Restart in Pi 1.10.0 or newer.");
    }
  });
  pi.on("session_shutdown", reset);

  function baseline(ctx: ExtensionContext): Session {
    if (!ctx.getSystemPrompt) throw new Failure("Missing getSystemPrompt. Use Pi 1.10.0 or newer.");
    const prompt = ctx.getSystemPrompt();
    if (prompt.includes("Read the role SKILL.md identified in the handoff before acting.") ||
        /You are the System2 [a-z0-9-]+ specialist\./.test(prompt)) {
      throw new Failure("System2 specialists must return to the lead for utility dispatch.");
    }
    if (!session) throw new Failure("Missing session baseline. Reload Pi before dispatch.");
    if (session instanceof Failure) throw session;
    return session;
  }

  async function dispatch(kind: "consult" | "loop", params: unknown, signal: AbortSignal | undefined,
    update: AgentToolUpdateCallback<unknown> | undefined, ctx: ExtensionContext) {
    const evidence: Evidence = kind === "loop" ? { attempts: 0 } : {};
    let owner = false;
    try {
      signal?.throwIfAborted();
      const base = baseline(ctx);
      if (kind === "loop") {
        if (busy) throw new Failure("A stateless loop is already busy in this extension instance.");
        busy = true;
        owner = true;
      }
      const input = structuredClone(kind === "loop" ? validate(loopSchema, params) : validate(consultSchema, params));
      if (base.evidenceOnly && ("task" in input || input.mode !== "evidence")) {
        throw new Failure("This launch prohibits inspection and stateless-loop workers.");
      }
      const model = selectModel(ctx, input.model);
      evidence.model = model.selector;
      evidence.sameModel = model.provider === ctx.model?.provider && model.id === ctx.model.id;
      const run = { pi, ctx, signal, base, model, current: () => session === base };
      const progress = (text: string) => update?.({ content: [{ type: "text", text }], details: { ...evidence } });
      if ("task" in input) {
        const outcome = await loop(run, input, evidence, progress);
        signal?.throwIfAborted();
        return result({ ...evidence, ...outcome });
      }
      progress(`Fresh consultation · ${model.selector}${evidence.sameModel ? " (same as parent)" : ""}`);
      if (input.mode === "evidence") return await consultEvidence(run, input, evidence);
      const response = await worker(run, input);
      signal?.throwIfAborted();
      const text = excerpt(response, 32 * 1024);
      if (!text) throw new Failure("No readable final assessment.");
      return result({ ...evidence, outcome: "completed", response: text });
    } catch (error) {
      if (signal?.aborted) return result({ ...evidence, outcome: "cancelled", reason: "Cancelled by caller." });
      const failure = error instanceof Failure ? error : new Failure("Pi setup, execution or temporary input cleanup failed. Check paths and permissions.");
      return result({ ...evidence, outcome: "failed", reason: failure.message, diagnostic: failure.diagnostic });
    } finally {
      if (owner) busy = false;
    }
  }

  pi.registerTool({
    name: "system2_consult",
    label: "Consult",
    description: "Get a fresh assessment. Default inspect: read-only checkout review. Evidence: confirmed, tool-free review of supplied material only; include authorized evidence and limits. No shell or edits. Defaults to the current model and 900 seconds. Assessment shortened after 32 Ki characters.",
    exposure: "model-only",
    parameters: consultSchema,
    prepareArguments: args => validate(consultSchema, args),
    execute: (_id, params, signal, update, ctx) => dispatch("consult", params, signal, update, ctx),
  });
  pi.registerTool({
    name: "system2_stateless_loop",
    label: "Stateless loop",
    description: "Run fresh Pi workers sequentially on one authorized task in this checkout. Await before assigning another writer. Defaults: 3 passes, 900 seconds per worker, 300 per optional fixed executable check.",
    exposure: "model-only",
    parameters: loopSchema,
    prepareArguments: args => validate(loopSchema, args),
    execute: (_id, params, signal, update, ctx) => dispatch("loop", params, signal, update, ctx),
  });
}
