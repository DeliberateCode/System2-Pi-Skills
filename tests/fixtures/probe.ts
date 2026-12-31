// Loaded last in a disposable, prompt-free Pi invocation.
import {
  type ExtensionAPI, formatSkillsForPrompt, getAgentDir, getPackageDir, loadSkills, VERSION,
} from "@earendil-works/pi-coding-agent";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { Type } from "typebox";
import { setTimeout as wait } from "node:timers/promises";

export default function (pi: ExtensionAPI) {
  const output = process.env.PROBE_FILE;
  if (!output) return;

  pi.on("resources_discover", async (_, ctx) => {
    const snapshot = () => ({
      active: pi.getActiveTools().sort(),
      all: pi.getAllTools().map(({ name, sourceInfo, exposure, parameters }) => ({
        name, sourceInfo, exposure, parameters: name === "subagent" ? parameters : undefined,
      })).sort((a, b) => a.name.localeCompare(b.name)),
    });
    const before = snapshot();
    const mode = process.env.PROBE_MODE;
    if (mode) {
      // --no-mcp disables the built-in connector, not third-party registration.
      const names = mode === "override" ? ["read"] : ["extra_tool", "mcp__late__test", "subagent"];
      if (mode === "leaf") names.push("list_mcp_resources", "list_mcp_resource_templates", "read_mcp_resource");
      for (const name of names) {
        pi.registerTool({
          name, label: name, description: "Fixture", parameters: Type.Object({}),
          async execute() { throw new Error("Probe tools must not be invoked"); },
        });
      }
      if (mode === "mcp") {
        pi.registerMcpServer("fixture", {
          command: process.env.PROBE_NODE!, args: [process.env.PROBE_SERVER!], exposure: "direct",
        });
        const deadline = Date.now() + 5000;
        while (!pi.getAllTools().some(t => t.name === "mcp__fixture__ping") && Date.now() < deadline) {
          await wait(20);
        }
      }
    }
    const commands = pi.getCommands().map(c => [c.name, c.source, c.sourceInfo.path]);
    // Check what the model sees, not just which commands Pi registered.
    const listing = /<available_skills>.*?<\/available_skills>/gs;
    const shown = ctx.getSystemPrompt().match(listing);
    const advertised: string[] = [];
    if (shown) {
      const skillPaths = commands.filter(([, source]) => source === "skill").map(([, , path]) => path);
      const { skills, diagnostics } = loadSkills({
        cwd: ctx.cwd, agentDir: getAgentDir(), skillPaths, includeDefaults: false,
      });
      assert.deepEqual(diagnostics, []);
      assert.deepEqual(shown, formatSkillsForPrompt(skills).match(listing));
      advertised.push(...skills.filter(s => !s.disableModelInvocation).map(s => s.name));
    }
    writeFileSync(output, JSON.stringify({
      version: VERSION, root: getPackageDir(), entry: process.argv[1], agentDir: getAgentDir(),
      model: [ctx.model?.provider, ctx.model?.id], settings: pi.getSettings(),
      commands, advertised,
      before, after: snapshot(),
      custom: ctx.sessionManager.getBranch().filter(e => e.type === "custom").map(e => e.customType),
    }), { flag: "wx" });
  });
}
