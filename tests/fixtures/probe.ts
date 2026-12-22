// Loaded last in a disposable, prompt-free Pi invocation.
import {
  createAgentSession, DefaultResourceLoader, type ExtensionAPI, getAgentDir, getPackageDir,
  parseFrontmatter, parseSkillBlock, SessionManager, SettingsManager, VERSION,
} from "@earendil-works/pi-coding-agent";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { Type } from "typebox";
import { setTimeout as wait } from "node:timers/promises";

// Exercise manual expansion without prompting or using the CLI's reader tools.
async function expandInquiry(cwd: string, agentDir: string) {
  const { PROBE_ROOT: root, PROBE_REQUEST: request } = process.env;
  assert.ok(root && request);
  const settingsManager = SettingsManager.inMemory({}, { projectTrusted: false });
  const resourceLoader = new DefaultResourceLoader({
    cwd, agentDir, settingsManager, additionalExtensionPaths: [root],
    noExtensions: true, noSkills: true, noContextFiles: true,
  });
  await resourceLoader.reload();
  assert.equal(settingsManager.getEnableSkillCommands(), true);
  assert.deepEqual(resourceLoader.getExtensions().errors, []);
  assert.deepEqual(resourceLoader.getExtensions().warnings ?? [], []);
  assert.deepEqual(resourceLoader.getSkills().diagnostics, []);

  const path = join(root, "skills/deliberate-inquiry/SKILL.md");
  const { frontmatter, body } = parseFrontmatter(readFileSync(path, "utf8"));
  assert.equal(frontmatter.name, "deliberate-inquiry");
  assert.ok(body.trim());
  const { session } = await createAgentSession({
    cwd, agentDir, settingsManager, resourceLoader, sessionManager: SessionManager.inMemory(cwd), tools: [],
  });
  try {
    assert.deepEqual(session.getActiveToolNames(), []);
    assert.deepEqual(session.getCallableToolNames(), []);
    assert.deepEqual(session.getAllTools(), []);
    assert.equal(await session.followUp("/skill:deliberate-inquiry " + request), "queued");
    const { steering, followUp } = session.clearQueue();
    assert.deepEqual(steering, []);
    assert.equal(followUp.length, 1);
    const block = parseSkillBlock(followUp[0]);
    assert.ok(block, "Pi did not expand deliberate-inquiry");
    const { name, location, content, userMessage } = block;
    assert.equal(content, `References are relative to ${dirname(path)}.\n\n${body}`);
    return { name, location, userMessage };
  } finally {
    session.dispose();
  }
}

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
    let expansion;
    if (mode === "expandInquiry") {
      expansion = await expandInquiry(ctx.cwd, getAgentDir());
    } else if (mode) {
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
    const prompt = ctx.getSystemPrompt();
    const commands = pi.getCommands().map(c => [c.name, c.source, c.sourceInfo.path]);
    // Inspect every advertised skill, not just names we expect to find.
    const advertised = [...prompt.matchAll(/<available_skills>(.*?)<\/available_skills>/gs)].flatMap(([, list]) =>
      [...list.matchAll(/<skill>(.*?)<\/skill>/gs)].map(([, entry]) => {
        const name = entry.match(/<name>([^<]+)<\/name>/)?.[1];
        const path = commands.find(([id, source]) => id === `skill:${name}` && source === "skill")?.[2];
        assert.ok(name && path);
        const escaped = path.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
          .replaceAll('"', "&quot;").replaceAll("'", "&apos;");
        assert.ok(entry.includes(`<location>${escaped}</location>`));
        assert.match(entry, /<description>[^<]+<\/description>/);
        return name;
      }));
    writeFileSync(output, JSON.stringify({
      version: VERSION, root: getPackageDir(), entry: process.argv[1], agentDir: getAgentDir(),
      model: [ctx.model?.provider, ctx.model?.id], settings: pi.getSettings(),
      commands, advertised, expansion,
      specialistAdvertised: prompt.includes("<name>system2-role-test-engineer</name>"),
      before, after: snapshot(),
      custom: ctx.sessionManager.getBranch().filter(e => e.type === "custom").map(e => e.customType),
    }), { flag: "wx" });
  });
}
