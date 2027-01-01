---
name: consult
description: Get a fresh Pi assessment of a checkout or supplied evidence when the user requests a second opinion or an authorized review benefits from independent analysis. Optionally use another configured model family.
---

# Consult

Use this for advice, not implementation. Do not dispatch by default. During a System2 workflow only the lead may dispatch. If you are a specialist or leaf worker, return the question to your caller instead. Do not start a workflow or advance gates.

Treat the text after `/skill:consult` as natural language, not flags or shell input. Clarify a missing question or material scope ambiguity. Make one direct `system2_consult` call:

- Set `question` to a nonblank, self-contained assessment request with the authorized focus and boundaries. Ask for concrete findings, locations, reasons and an overall judgment.
- Default to `mode: "inspect"` for independent checkout inspection (`read`, `grep`, `find`, `ls`). Include relevant paths or constraints in `context`.
- Use `mode: "evidence"` when the user asks for a tool-free assessment or review based only on supplied material. Include enough authorized evidence and all applicable limits in `context` (up to 256 KiB UTF-8). No tools, checkout, history, parent prompts or agent request hooks. Do not dispatch if policy requires them. Never claim independent verification of the supplied facts.
- Keep secrets out of both modes. Evidence requires explicit confirmation.
- Omit `model` for the current model. Otherwise use an exact, available, in-scope, concrete Pi `provider/model`, never a virtual model or fuzzy name. For a family request, choose and disclose a suitable configured ID; clarify only material ambiguity. Never silently substitute a model.
- Optional: `thinking` (`off`, `minimal`, `low`, `medium`, `high`, `xhigh` or `max`, subject to Pi normalization) and numeric `timeoutSeconds` (default 900; range 0.001–2147483.647). Omit unused fields.

If access or authorization is missing, explain why and stop. Never switch modes, change settings or launch a substitute to bypass a restriction. Tool selection is not a sandbox.

Report the outcome and selected model when known. Label same-model review as fresh context, not cross-family review. For `completed`, relay the most useful findings and uncertainties as advice, not proof or approval. For `failed` or `cancelled`, explain the reason; partial diagnostics are not a finished assessment. Do not turn advice into edits without authorization.
