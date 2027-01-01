import { accessSync, constants, existsSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  DefaultPackageManager, getAgentDir, getPackageDir, hasTrustRequiringProjectResources,
  parseArgs, SettingsManager, type ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { Failure } from "./results.ts";

function installation() {
  const command = process.execPath;
  const entry = process.argv[1];
  if ((entry?.startsWith("/$bunfs/root/") && !["node", "bun"].includes(basename(command))) ||
      (!entry && basename(command) === "pi")) {
    return { command, prefix: [] as string[] };
  }
  if (entry) {
    const script = realpathSync(entry);
    const root = realpathSync(getPackageDir());
    if (["dist/bundle/cli.js", "dist/cli.js", "src/cli.ts"].some(path => script === join(root, path))) {
      return { command, prefix: [script] };
    }
  }
  throw new Failure("Cannot identify the running Pi CLI. Start this session in Pi 1.10.0 or newer.");
}

function localPath(path: string) {
  if (path.startsWith("file://")) return fileURLToPath(path);
  if (!path || /^[\w+.-]+:/i.test(path.trim())) {
    throw new Failure("Transient resources must be trusted local paths. Configure other sources in Pi first.");
  }
  return path === "~" || path.startsWith("~/") ? join(homedir(), path.slice(2)) : resolve(path);
}

export const evidenceFlag = "system2-evidence-only";

function controls() {
  const options: string[] = [];
  for (let i = 2; i < process.argv.length && process.argv[i] !== "--"; i++) {
    if (process.argv[i] === "--agent-dir") i++;
    else options.push(process.argv[i]);
  }
  const args = parseArgs(options);
  // Pi coerces even --flag=false to true for boolean extensions. Accept one
  // bare launch flag only, never an argument value or a repeated override.
  const evidenceOnly = args.unknownFlags.get(evidenceFlag) === true &&
    options.filter(arg => arg.split("=", 1)[0] === "--" + evidenceFlag).length === 1;
  if (evidenceOnly) args.unknownFlags.delete(evidenceFlag);
  const transient = args.systemPrompt !== undefined || args.appendSystemPrompt;
  const ambiguous = options.filter(arg => arg === "--system-prompt" || arg === "--append-system-prompt").length > 1 ||
    options.filter(arg => arg === "--mode").length > 1;
  if (args.apiKey !== undefined || args.unknownFlags.size || args.diagnostics.some(d => d.type === "error") ||
      (evidenceOnly ? ambiguous : transient)) {
    throw new Failure("Cannot reproduce transient CLI keys, system prompts or extension flags. Use normal Pi configuration.");
  }
  const flags: string[] = [];
  if (args.offline) flags.push("--offline");
  if (args.noExtensions) flags.push("--no-extensions");
  if (args.noSkills) flags.push("--no-skills");
  if (args.noPromptTemplates) flags.push("--no-prompt-templates");
  if (args.noThemes) flags.push("--no-themes");
  if (args.noContextFiles) flags.push("--no-context-files");
  if (args.models?.length) flags.push("--models", args.models.join(","));
  const extensions: string[] = [];
  const resources: string[] = [];
  for (const [flag, paths] of [["-e", args.extensions], ["--skill", args.skills],
    ["--prompt-template", args.promptTemplates], ["--theme", args.themes]] as const) {
    for (const path of paths ?? []) {
      const absolute = localPath(path);
      flags.push(flag, absolute);
      resources.push(absolute);
      if (flag === "-e") extensions.push(absolute);
    }
  }
  return {
    evidenceOnly, flags, extensions, resources, noExtensions: args.noExtensions, denied: args.projectTrustOverride === false,
    noTools: args.noTools || args.noBuiltinTools, tools: args.tools, excluded: args.excludeTools ?? [],
    scoped: !!args.models?.length,
  };
}

function location(ctx: ExtensionContext) {
  const cwd = realpathSync(ctx.cwd);
  const agentDir = resolve(getAgentDir());
  const trusted = ctx.isProjectTrusted();
  const gated = hasTrustRequiringProjectResources(cwd);
  if (typeof trusted !== "boolean") throw new Failure("Pi did not supply the project trust decision.");
  const agentRoot = existsSync(agentDir) ? realpathSync(agentDir) : agentDir;
  return { cwd, agentDir, agentRoot, trusted, gated };
}

type Baseline = ReturnType<typeof location> & ReturnType<typeof controls> & ReturnType<typeof installation>;
export type Session = Baseline & {
  lifetime: AbortController;
  mode: ExtensionContext["mode"];
  entries: string;
  observedInspection: Map<string | null, string[]>;
};

async function inventory(base: Baseline) {
  const { cwd, agentDir, trusted, gated, extensions } = base;
  try {
    for (const path of base.resources) accessSync(path, constants.R_OK);
    const settingsManager = SettingsManager.create(cwd, agentDir, { projectTrusted: trusted && gated });
    if (settingsManager.drainErrors().length) throw new Failure("Invalid Pi settings. Correct them and reload.");
    const manager = new DefaultPackageManager({ cwd, agentDir, settingsManager });
    // Temporary source resolution has no onMissing guard. Only pass absolute local paths.
    const explicit = extensions.length ? await manager.resolveExtensionSources(extensions, { temporary: true }) : undefined;
    const discovered = base.noExtensions ? undefined : await manager.resolve(async () => "error");
    if (explicit?.installFailures?.length || discovered?.installFailures?.length) {
      throw new Failure("Required Pi package unavailable. Repair the configuration and reload.");
    }
    const entries = [...(explicit?.extensions ?? []), ...(discovered?.extensions ?? [])];
    return JSON.stringify(entries.filter(entry => entry.enabled && entry.metadata.source !== "builtin")
      .map(({ path, metadata }) => {
        accessSync(path, constants.R_OK);
        return [metadata.scope, path, realpathSync(path)];
      }));
  } catch (error) {
    if (error instanceof Failure) throw error;
    throw new Failure("Cannot resolve or read required Pi extensions or resources. Check local paths and packages, then reload.");
  }
}

export async function capture(ctx: ExtensionContext, observedInspection: Session["observedInspection"]): Promise<Session> {
  if (!ctx.isProjectTrusted || !getAgentDir || !getPackageDir || !hasTrustRequiringProjectResources ||
      !parseArgs || !SettingsManager?.create || !DefaultPackageManager?.prototype.resolve ||
      !DefaultPackageManager.prototype.resolveExtensionSources) {
    throw new Failure("Missing Pi trust, CLI or package discovery APIs. Use Pi 1.10.0 or newer.");
  }
  const base = { ...location(ctx), ...installation(), ...controls() };
  if (base.denied && base.trusted) throw new Failure("Pi trust conflicts with --no-approve. Start a fresh session.");
  return { ...base, mode: ctx.mode, lifetime: new AbortController(), observedInspection, entries: await inventory(base) };
}

export async function revalidate(ctx: ExtensionContext, base: Session) {
  const { cwd, agentDir, agentRoot, trusted, gated } = location(ctx);
  if (cwd !== base.cwd || agentDir !== base.agentDir || agentRoot !== base.agentRoot ||
      trusted !== base.trusted || gated !== base.gated) {
    throw new Failure("Session directory, agent directory or project trust resources changed. Reload Pi first.");
  }
  if (await inventory(base) !== base.entries) {
    throw new Failure("Enabled Pi extension entries changed. Reload Pi before starting another worker.");
  }
}
