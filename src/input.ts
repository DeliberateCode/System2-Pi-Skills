import { Type, type Static, type TSchema } from "typebox";
import { Check } from "typebox/value";
import { Failure } from "./results.ts";

const nonblank = Type.String({ pattern: "\\S" });
const duration = Type.Optional(Type.Number({ minimum: 0.001, maximum: 2147483.647 }));
const shared = {
  context: Type.Optional(Type.String({ description: "Relevant evidence, up to 256 KiB of UTF-8." })),
  model: Type.Optional(Type.String({ pattern: "\\S", description: "Exact configured provider/model; defaults to the parent model." })),
  thinking: Type.Optional(Type.String({ enum: ["off", "minimal", "low", "medium", "high", "xhigh", "max"] })),
};

export const consultSchema = Type.Object({
  question: nonblank,
  ...shared,
  timeoutSeconds: duration,
}, { additionalProperties: false });

export const loopSchema = Type.Object({
  task: nonblank,
  scope: nonblank,
  ...shared,
  maxPasses: Type.Optional(Type.Integer({ minimum: 1, maximum: Number.MAX_SAFE_INTEGER })),
  workerTimeoutSeconds: duration,
  check: Type.Optional(Type.Object({
    command: nonblank,
    args: Type.Array(Type.String()),
    timeoutSeconds: duration,
  }, { additionalProperties: false })),
}, { additionalProperties: false });

const inquiryUsage = "Start needs a message, reply needs id and message, end takes only id. Only start accepts persist.";
export const inquirySchema = Type.Object({
  action: Type.String({ enum: ["start", "reply", "end"] }),
  id: Type.Optional(Type.String({ pattern: "^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$" })),
  message: Type.Optional(nonblank),
  persist: Type.Optional(Type.Boolean({ description: "Start only: request authorized native storage. Omit on reply and end." })),
  timeoutSeconds: duration,
}, { additionalProperties: false });

export type Inquiry = Static<typeof inquirySchema>;
export type Consult = Static<typeof consultSchema>;
export type Loop = Static<typeof loopSchema>;

// Run on raw arguments before Pi's coercion and again at the execution boundary.
export function validate<T extends TSchema>(schema: T, value: unknown): Static<T> {
  if (!Check(schema, value)) {
    const hint = schema === inquirySchema ? ` ${inquiryUsage}` : "";
    throw new Failure(`Invalid utility arguments: check required fields, types and limits.${hint}`);
  }
  const input = value as Consult | Loop | Inquiry;
  if ("action" in input) {
    const { action, id, message, timeoutSeconds } = input;
    if ((action === "start") !== (id === undefined) || (action === "end") !== (message === undefined) ||
        (action === "end" && timeoutSeconds !== undefined) || (action !== "start" && "persist" in input)) {
      throw new Failure(inquiryUsage);
    }
    if (message && Buffer.byteLength(message) > 256 * 1024) throw new Failure("Message exceeds 256 KiB of UTF-8.");
    return value;
  }
  if (input.context !== undefined && Buffer.byteLength(input.context) > 256 * 1024) {
    throw new Failure("Context exceeds 256 KiB of UTF-8.");
  }
  if ("check" in input && input.check && [input.check.command, ...input.check.args].some(s => s.includes("\0"))) {
    throw new Failure("Check executable and arguments cannot contain NUL.");
  }
  return value;
}
