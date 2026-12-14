import { stripVTControlCharacters } from "node:util";
import type { ExecResult, JsonAgentSessionEvent } from "@earendil-works/pi-coding-agent";
import type { Selection } from "./policy.ts";
import { Failure } from "./results.ts";

function startup(result: ExecResult, model: Selection) {
  const { code } = result;
  const pin = `${model.selector}\n${model.name ?? ""}`.toLowerCase();
  // Workers deliberately disable MCP and pin a model independently of other cycling patterns.
  const stderr = stripVTControlCharacters(result.stderr)
    .replace(/^Extension error \(.+\): MCP server "[\w-]+" is registered, but no loaded extension connects MCP servers; another extension may have replaced the built-in MCP support$/gm, "")
    .replace(/^Warning: No models match pattern "([^"\r\n]+)"$/gm,
      (line, pattern: string) => {
        // Pi accepts partial IDs/names, globs and :thinking. Ignore only a provably unrelated miss.
        const [base] = pattern.toLowerCase().split(":", 1);
        if (/[\\[({!]/.test(base)) return line;
        for (const literal of base.split(/[/*?]/)) {
          if (!pin.includes(literal.trim())) return "";
        }
        return line;
      });
  if (/using custom model id|could not restore model|falling back to|model fallback|unknown provider|no models match pattern|model [^\n]*not found/i.test(stderr)) {
    throw new Failure("Pi could not reproduce the requested model or model scope. No fallback accepted.");
  }
  if (/(?:failed to|could not) (?:load|install|register|read)|extension error|invalid (?:\w+ )?settings|extension path does not exist|^error:/im.test(stderr)) {
    throw new Failure(`Pi startup or required resource failed (exit ${code}).`, stderr);
  }
  if (code !== 0) throw new Failure(`Pi worker exited with code ${code}.`, stderr);
}

function record(line: string): JsonAgentSessionEvent | { type: "session" } {
  let event;
  try {
    event = JSON.parse(line);
  } catch {
    throw new Failure("Malformed Pi JSONL record.");
  }
  if (typeof event?.type !== "string" || !event.type.trim()) throw new Failure("Invalid Pi event record.");
  return event;
}

export function assessment(result: ExecResult, model: Selection): string {
  startup(result, model);
  if (!result.stdout.endsWith("\n")) throw new Failure("Incomplete Pi JSONL framing: expected LF.");
  let answer: { stop: string; text: string; error?: string; toolCall: boolean } | undefined;
  let settled = false;
  let aborted = false;
  for (const line of result.stdout.slice(0, -1).split("\n")) {
    const event = record(line);
    // Pi also emits custom notices without starting a turn (triggerTurn: false).
    if ((event.type === "message_start" || event.type === "message_end") && event.message?.role === "custom") continue;
    switch (event.type) {
      case "session":
      case "agent_start":
      case "turn_start":
      case "message_start":
      case "message_update":
      case "tool_execution_start":
      case "tool_execution_update":
      case "tool_execution_end":
      case "auto_retry_start":
        answer = undefined;
        settled = false;
        break;
      case "turn_end":
      case "agent_end":
        if (settled || (event.type === "agent_end" && event.willRetry)) answer = undefined;
        settled = false;
        break;
      case "message_end": {
        settled = false;
        answer = undefined;
        const message = event.message;
        if (!message || typeof message.role !== "string" || !message.role) throw new Failure("Malformed Pi message_end.");
        if (message.role !== "assistant") break;
        if (message.provider !== model.provider || message.model !== model.id) {
          throw new Failure("Worker assistant provider/model is missing or differs from the pinned model.");
        }
        if (!Array.isArray(message.content) || typeof message.stopReason !== "string" ||
            message.content.some(block => !block || !["text", "thinking", "toolCall"].includes(block.type) ||
              (block.type === "text" && typeof block.text !== "string"))) {
          throw new Failure("Malformed Pi assistant message.");
        }
        answer = {
          stop: message.stopReason,
          text: message.content.filter(block => block.type === "text").map(block => block.text).join("\n"),
          toolCall: message.content.some(block => block.type === "toolCall"),
          error: typeof message.errorMessage === "string" ? message.errorMessage : undefined,
        };
        break;
      }
      case "agent_settled":
        if (typeof event.aborted !== "boolean" || settled) throw new Failure("Invalid Pi agent_settled event.");
        settled = true;
        aborted = event.aborted;
        break;
    }
  }
  const partial = [answer?.error, answer?.text].filter(Boolean).join("\n");
  if (!settled) throw new Failure("Missing final Pi agent_settled event.", partial);
  if (aborted) throw new Failure("Pi worker settled aborted.", partial);
  if (!answer) throw new Failure("Missing final assistant message_end.");
  if (answer.stop !== "stop") {
    const reason = ["error", "aborted", "length", "toolUse", "pending", "deferred"].includes(answer.stop)
      ? answer.stop : "unknown stop reason";
    throw new Failure(`Incomplete assistant response: ${reason}.`, partial);
  }
  if (answer.toolCall || !answer.text.trim()) throw new Failure("No usable final assistant response.", partial);
  return answer.text;
}
