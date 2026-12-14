import { stripVTControlCharacters } from "node:util";

// Only errors constructed here have messages suitable for the parent. Host exceptions
// can include credentials, complete argv or the input to a failed JSON.parse.
export class Failure extends Error {
  diagnostic?: string;

  constructor(reason: string, diagnostic?: string) {
    super(reason);
    if (diagnostic) this.diagnostic = excerpt(diagnostic);
  }
}

export function excerpt(value: string, limit = 2048): string {
  const text = stripVTControlCharacters(value)
    .replace(/[\x00-\x08\x0b-\x1f\x7f]/g, "")
    .replace(/-----BEGIN [^-\n]*PRIVATE KEY-----[\s\S]*?(?:-----END [^-\n]*PRIVATE KEY-----|$)/g, "[redacted]")
    .replace(/["']?\bauthorization["']?[ \t]*:[ \t]*["']?(?:basic|bearer|digest|token|apikey)[ \t]+[\w.+/~-][^\n]*/gi, "[redacted]")
    .replace(/["']?\b(?:cookie["']?[ \t]*:[ \t]*["']?[\w!#$%&'*+.^`|~-]+=|x-api-key["']?[ \t]*:)[^\n]*/gi, "[redacted]")
    .replace(/--(?:api[_-]?key|token|password|secret)(?:=|\s+)[^\n]+/gi, "[redacted]")
    .replace(/\b(?:bearer\s+|sk-|gh[pousr]_|github_pat_)[\w.+/=-]+|:\/\/[^\s/]+@/gi, "[redacted]")
    .trim();
  return text.length > limit ? `${text.slice(0, limit)}… [shortened]` : text;
}

export type Evidence = {
  model?: string;
  sameModel?: boolean;
  attempts?: number;
  summary?: string;
  check?: { command: string; code?: number; diagnostic?: string };
};

export type Outcome = {
  outcome: "completed" | "check_passed" | "worker_reported_complete" | "blocked" | "failed" | "cancelled" | "limit_reached";
  response?: string;
  reason?: string;
  diagnostic?: string;
  blocker?: string;
};

export function result(details: Evidence & Outcome) {
  const { outcome, model, attempts, summary, check, response, reason, diagnostic, blocker } = details;
  const text = [
    [outcome, model, details.sameModel && "same as parent", attempts !== undefined && `attempts: ${attempts}`]
      .filter(Boolean).join(" · "),
    reason, response, summary, blocker && `Blocker: ${blocker}`,
    outcome === "worker_reported_complete" && "No executable acceptance check was supplied.",
    check && `Latest check: ${check.command} (${check.code === undefined ? "incomplete" : `exit ${check.code}`})`,
    check?.diagnostic, diagnostic,
  ].filter(Boolean).join("\n");
  return { content: [{ type: "text" as const, text }], details, isError: outcome === "failed" };
}
