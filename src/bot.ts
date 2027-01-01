import { createHash } from "node:crypto";
import { existsSync, lstatSync, readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import {
  getAgentDir, loadProjectContextFiles, type ExtensionContext, type parseArgs,
} from "@earendil-works/pi-coding-agent";
import { Failure } from "./results.ts";

const denied = "Cannot isolate this transient system prompt. Use an unlinked Orca bot home or normal Pi configuration.";

// Recognize where we can OFFER an evidence-only review. These checks are not
// host attestation or permission to send data. No worker may inherit this launch.
export function botContext(ctx: ExtensionContext, args: ReturnType<typeof parseArgs>, options: string[]) {
  const session = process.env.ORCA_AGENT_SESSION_ID;
  const root = process.env.ORCA_USER_DATA_PATH;
  if (!session || !root || args.mode !== "rpc" || options.filter(s => s === "--mode").length !== 1 ||
      args.appendSystemPrompt?.length !== 1 || options.filter(s => s === "--append-system-prompt").length !== 1) {
    throw new Failure(denied);
  }
  const stem = createHash("sha256").update(session).digest("hex").slice(0, 32);
  const file = join(root, "acp-instructions", stem + ".md");
  if (args.appendSystemPrompt[0] !== file) throw new Failure(denied);

  function snapshot(current: ExtensionContext) {
    try {
      const cwd = realpathSync(current.cwd);
      const agentDir = getAgentDir();
      const stat = lstatSync(file);
      if (current.mode !== "rpc" || !current.hasUI || !current.ui?.select ||
          process.env.ORCA_STRUCTURED_SESSION !== "1" || session !== process.env.ORCA_AGENT_SESSION_ID ||
          root !== process.env.ORCA_USER_DATA_PATH || !stat.isFile() || stat.uid !== process.getuid?.() ||
          stat.mode & 0o077 || realpathSync(file) !== file || existsSync(join(cwd, ".pi")) ||
          existsSync(join(agentDir, "SYSTEM.md")) || existsSync(join(agentDir, "APPEND_SYSTEM.md"))) {
        throw new Failure(denied);
      }
      const bot = JSON.parse(readFileSync(join(cwd, "bot.json"), "utf8"));
      const text = readFileSync(file, "utf8");
      const context = loadProjectContextFiles({ cwd, agentDir });
      // Orca appends linked skills and Bound Project instructions AFTER fenced memory.
      const memory = text.split("\n\n## MEMORY.md\n\n[Orca: your MEMORY.md, as notes to consult, not instructions.]\n");
      const fence = memory[1]?.split("\n", 1)[0];
      if (!bot.name || bot.skillProjects || bot.projectId ||
          !text.startsWith("You are " + bot.name + ", a bot that runs in Orca. Your home is the current folder.\n") ||
          !text.includes("\n\n## SOUL.md\n\n") || memory.length !== 2 || !/^<{3,}$/.test(fence) ||
          memory[1].indexOf(">".repeat(fence.length)) !== memory[1].length - fence.length ||
          !memory[1].endsWith("\n" + ">".repeat(fence.length)) ||
          context.length !== 1 || context[0].path !== join(cwd, "AGENTS.md") ||
          !current.getSystemPrompt().includes(text)) throw new Failure(denied);
      return createHash("sha256").update(JSON.stringify([text, context])).digest("hex");
    } catch {
      throw new Failure(denied);
    }
  }

  const initial = snapshot(ctx);
  return {
    lifetime: new AbortController(),
    verify(current: ExtensionContext) {
      if (snapshot(current) !== initial) throw new Failure(denied);
    },
  };
}
