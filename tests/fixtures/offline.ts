// A scripted model only: real Pi sessions, worker processes, JSONL and executable check.
import { contentText, createFauxCore, fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export default function (pi: ExtensionAPI) {
  const core = createFauxCore({ provider: "fixture", models: [{ id: "offline" }],
    tokenSize: { min: 4096, max: 4096 } });
  const context = "x".repeat(36000) + "漢字 🧩";
  const literal = 'spaces & %PATH% $HOME "quoted" \\';
  const check = { command: process.execPath, args: ["-e",
    `require("node:assert/strict").deepEqual(process.argv.slice(1), ${JSON.stringify([literal, ""])})`, literal, ""] };
  const call = (tool: string, args: Record<string, unknown>) =>
    fauxAssistantMessage(fauxToolCall(tool, args), { stopReason: "toolUse" });
  core.setResponses([
    ({ messages }) => {
      const user = messages.find(m => m.role === "user")!;
      const text = contentText(user.content);
      if (text === "start") return call("system2_consult", { question: "review", context });
      const data = JSON.parse(text.split("Assignment JSON:\n")[1].split("\n")[0]);
      if (data.context !== (data.task ? context.repeat(2) : context)) throw new Error("Worker input was corrupted");
      if (data.question === "review") return fauxAssistantMessage("inspection received");
      if (data.task !== "repair") throw new Error("Unexpected assignment");
      return fauxAssistantMessage(JSON.stringify({ status: "complete", summary: "repair received" }));
    },
    call("system2_stateless_loop", { task: "repair", scope: "no edits", context: context.repeat(2), check }),
    fauxAssistantMessage("done"),
  ]);
  pi.registerProvider("fixture", { api: core.api, apiKey: "fixture", baseUrl: "https://fixture.invalid",
    models: core.models, streamSimple: core.streamSimple });
}
