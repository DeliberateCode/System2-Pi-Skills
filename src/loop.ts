import type { Loop } from "./input.ts";
import { excerpt, Failure, type Evidence, type Outcome } from "./results.ts";
import { execute, worker, type Run } from "./worker.ts";

function report(response: string) {
  const text = response.trim();
  const fence = /^```json[ \t]*\r?\n([\s\S]*)\r?\n```$/i.exec(text);
  let value;
  try {
    value = JSON.parse(fence?.[1] ?? text);
  } catch {
    throw new Failure("Expected one JSON worker report without surrounding prose.");
  }
  if (!value || !["complete", "continue", "blocked"].includes(value.status) || typeof value.summary !== "string" ||
      (value.status === "blocked" && (typeof value.blocker !== "string" || !value.blocker.trim()))) {
    throw new Failure("Invalid worker report: require status, summary and a nonblank blocker when blocked.");
  }
  return { status: value.status, summary: excerpt(value.summary), blocker: value.status === "blocked" ? excerpt(value.blocker) : undefined };
}

async function check(run: Run, spec: NonNullable<Loop["check"]>, evidence: Evidence) {
  const { command, args, timeoutSeconds = 300 } = spec;
  evidence.check = { command: excerpt(command, 256) };
  const { code, stdout, stderr } = await execute(run, "Check", command, [...args], timeoutSeconds);
  evidence.check.code = code;
  const output = `${stderr}\n${stdout}`;
  if (code !== 0) {
    const launchError = /^(?:Error: )?spawn (.+) (ENOENT|EACCES|EPERM|ENOEXEC|ENOTDIR|E2BIG|EMFILE|ENFILE)$/s.exec(stderr);
    if (code === 1 && !stdout && launchError?.[1] === command) {
      throw new Failure(`Check could not start: ${launchError[2]}.`, stderr);
    }
    // Match the opening sentence only: remediation may follow, but test names and quotes are not diagnostics.
    const [diagnostic] = output.trim().replace(/^(?:error|fatal):[ \t]*/i, "").split(/\.(?:\s|$)/, 1);
    if (/^(?:unable|failed) to (?:locate|access|load) credentials$/i.test(diagnostic) ||
        /^(?:missing|no|inaccessible|invalid) (?:api[ _-]?key|credentials)(?: found)?$/i.test(diagnostic) ||
        /^(?:credentials (?:are )?(?:unavailable|not found|inaccessible)|authentication required)$/i.test(diagnostic)) {
      throw new Failure("Check requires unavailable credentials. Resolve authentication before retrying.");
    }
  }
  evidence.check.diagnostic = excerpt(output) || undefined;
  return code === 0;
}

export async function loop(run: Run, input: Loop, evidence: Evidence, progress: (text: string) => void): Promise<Outcome> {
  const limit = input.maxPasses ?? 3;
  for (let pass = 1; pass <= limit; pass++) {
    run.signal?.throwIfAborted();
    progress(`Implementation pass ${pass}/${limit} · ${run.model.selector}`);
    const response = await worker(run, input, evidence, () => { evidence.attempts = pass; });
    run.signal?.throwIfAborted();
    const { status, summary, blocker } = report(response);
    evidence.summary = summary;
    if (status === "blocked") return { outcome: "blocked", blocker };
    if (input.check) {
      const passed = await check(run, input.check, evidence);
      run.signal?.throwIfAborted();
      if (status === "complete" && passed) return { outcome: "check_passed" };
    } else if (status === "complete") {
      return { outcome: "worker_reported_complete" };
    }
  }
  return { outcome: "limit_reached" };
}
