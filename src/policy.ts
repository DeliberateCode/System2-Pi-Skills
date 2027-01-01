import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { Session } from "./session.ts";
import { Failure } from "./results.ts";

export type Selection = { provider: string; id: string; selector: string; name?: string };

export function selectModel(ctx: ExtensionContext, requested?: string): Selection {
  if (!ctx.modelRegistry?.getAll || !ctx.modelRegistry.getAvailable || !ctx.scopedModels) {
    throw new Failure("Missing modelRegistry.getAll/getAvailable or scopedModels. Use Pi 1.10.0 or newer.");
  }
  const matches = requested === undefined ? [ctx.model] : ctx.modelRegistry.getAll()
    .filter(model => `${model.provider}/${model.id}` === requested);
  const model = matches[0];
  if (!model || matches.length !== 1) throw new Failure("Select one exact configured provider/model.");
  if (model.api === "pi-virtual") throw new Failure("Virtual models cannot be pinned. Select a concrete provider/model.");
  const { provider, id } = model;
  if (!provider || !id || provider !== provider.trim() || id !== id.trim() || provider.startsWith("-") ||
      provider.length !== provider.toLowerCase().length || /[\x00-\x1f]/.test(provider + id)) {
    throw new Failure("Model cannot be represented by an exact Pi CLI selector.");
  }
  return { provider, id, selector: `${provider}/${id}`, name: model.name };
}

export function verifyModel(ctx: ExtensionContext, selection: Selection, scoped: boolean) {
  const { provider, id } = selection;
  const exact = (model: { provider: string; id: string }) => model.provider === provider && model.id === id;
  // Pi's named lookup is case-insensitive, and searches the whole provider catalog, not just available models.
  const pool = ctx.modelRegistry.getAll().filter(m => m.provider.toLowerCase() === provider.toLowerCase());
  const matches = pool.filter(m => m.id.toLowerCase() === id.toLowerCase());
  if (pool.some(m => m.provider !== provider) || matches.length !== 1 || !exact(matches[0])) {
    throw new Failure("Missing or ambiguous Pi model. Check exact provider and model ID spelling and case.");
  }
  if (matches[0].api === "pi-virtual") throw new Failure("Select a concrete model instead of a virtual model.");
  if (!ctx.modelRegistry.getAvailable().some(exact)) {
    throw new Failure("Selected model is unavailable. Check the provider and authentication in Pi.");
  }
  if ((scoped || ctx.scopedModels.length) && !ctx.scopedModels.some(entry => exact(entry.model))) {
    throw new Failure("Selected model is outside the session's configured model scope.");
  }
  return matches[0];
}

const defaultOff = ["grep", "find", "ls"];
const inspect = ["read", ...defaultOff];
const exclude = ["mcp__*", "list_mcp_resources", "list_mcp_resource_templates", "read_mcp_resource",
  "subagent", "system2_consult", "system2_stateless_loop", "system2_inquiry"];

export function observeInspection(ctx: ExtensionContext, active: string[], observed: Session["observedInspection"]) {
  if (!ctx.sessionManager?.getBranch) throw new Failure("Missing sessionManager.getBranch. Use Pi 1.10.0 or newer.");
  const branch = ctx.sessionManager.getBranch();
  // Pi restores removals even from before compaction. Only inherit live observations from this lineage.
  const expected = new Set(observed.get(null));
  for (const entry of branch) {
    for (const name of observed.get(entry.id) ?? []) expected.add(name);
    if (entry.type !== "message" || entry.message.role !== "system") continue;
    for (const { name } of entry.message.toolsRemoved ?? []) {
      if (defaultOff.includes(name)) expected.add(name);
    }
  }
  // Record only the first activation on a path; null is the empty session before its first entry.
  const leaf = branch.at(-1)?.id ?? null;
  for (const name of defaultOff) {
    if (!active.includes(name) || expected.has(name)) continue;
    observed.set(leaf, [...(observed.get(leaf) ?? []), name]);
    expected.add(name);
  }
  return expected;
}

function matchesTool(pattern: string, name: string) {
  // Required tool names contain only lowercase letters. Pi's only wildcard is '*'.
  return /^[a-z*]+$/.test(pattern) && new RegExp(`^${pattern.replaceAll("*", ".*")}$`).test(name);
}

export function workerArgs(pi: ExtensionAPI, ctx: ExtensionContext, base: Session, model: Selection,
  loop: boolean, thinking?: string) {
  if (base.bot) throw new Failure("Cannot start a worker with transient system prompts.");
  if (!pi.getAllTools || !pi.getActiveTools || !pi.getSettings) {
    throw new Failure("Missing getAllTools, getActiveTools or getSettings. Use Pi 1.10.0 or newer.");
  }
  const settings = pi.getSettings();
  verifyModel(ctx, model, base.scoped || !!settings.enabledModels?.length);
  const tools = loop ? [...inspect, "edit", "write", "bash"] : inspect;
  const all = pi.getAllTools();
  const active = pi.getActiveTools();
  const expectedInspection = observeInspection(ctx, active, base.observedInspection);
  const allowlist = base.tools?.some(t => /^[+-]/.test(t)) ? undefined : base.tools;
  const defaults = allowlist || base.noTools ? [] : settings.defaultTools ?? [];
  const entries = [...defaults, ...(base.tools ?? [])];
  for (const name of tools) {
    const source = all.find(tool => tool.name === name)?.sourceInfo;
    if (source?.source !== "builtin" || source.path !== `builtin:${name}`) {
      throw new Failure(`Required built-in ${name} is missing or overridden. Cannot guarantee worker tool selection.`);
    }
    const lastAdd = entries.lastIndexOf(`+${name}`);
    const disabled = allowlist ? !allowlist.some(t => matchesTool(t, name)) :
      (base.noTools && lastAdd < 0) || entries.lastIndexOf(`-${name}`) > lastAdd;
    // A CLI allowlist activates every matching built-in, even when matched by a wildcard.
    const expectedActive = !!allowlist || lastAdd >= 0 || defaults.includes(name) ||
      expectedInspection.has(name) || !defaultOff.includes(name);
    if (disabled || (expectedActive && !active.includes(name)) || base.excluded.some(t => matchesTool(t, name))) {
      throw new Failure(`Parent tool restrictions prevent using ${name}.`);
    }
  }
  return [
    ...base.prefix, "--mode", "json", "--no-session", "--agent-dir", base.agentDir,
    "--provider", model.provider, "--model", model.selector, ...(thinking ? ["--thinking", thinking] : []),
    ...base.flags, base.trusted && base.gated ? "--approve" : "--no-approve",
    "--tools", tools.join(","), "--no-mcp", "--exclude-tools", [...new Set([...exclude, ...base.excluded])].join(","), "--",
  ];
}
