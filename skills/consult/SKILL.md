---
name: consult
description: Get a fresh, inspection-only Pi assessment when the user requests a second opinion or an authorized review benefits from independent analysis. Optionally use another configured model family.
---

# Consult

Use this for advice, not implementation. Do not dispatch by default. During a System2 workflow only the lead may dispatch. If you are a specialist or leaf worker, return the question to your caller instead. Do not start a workflow or advance gates.

Treat the text after `/skill:consult` as natural language, not flags or shell input. Clarify a missing question or material scope ambiguity. Make one direct `system2_consult` call:

- Set `question` to a nonblank, self-contained assessment request with the authorized focus and boundaries. Ask for concrete findings, locations, reasons and an overall judgment.
- Optionally supply `context` as a string of relevant paths, constraints or evidence (at most 256 KiB UTF-8). In an Orca bot chat the reviewer has **no tools or checkout**. Include authorized excerpts and applicable review limits yourself. Never include bot identity, private memory, credentials or host instructions. The user reviews the assignment before it is sent. If a policy requires session prompts or Pi agent request hooks, do not dispatch. In ordinary Pi the worker sees this checkout but not the conversation, and can use only `read`, `grep`, `find` and `ls`. Keep secrets out.
- Omit `model` for the current model. Otherwise use an exact, available, in-scope, concrete Pi `provider/model`, never a virtual model or fuzzy name. For a family request, choose and disclose a suitable configured ID; clarify only material ambiguity. Never silently substitute a model.
- Optional: `thinking` (`off`, `minimal`, `low`, `medium`, `high`, `xhigh` or `max`, subject to Pi normalization) and numeric `timeoutSeconds` (default 900; range 0.001–2147483.647). Omit unused fields.

If the tool or required access is unavailable, explain the limitation. Do not bypass restrictions, change parent settings or launch a substitute worker. Tool selection is not a sandbox.

Report the outcome and selected model when known. Label same-model review as fresh context, not cross-family review. For `completed`, relay the most useful findings and uncertainties as advice, not proof or approval. For `failed` or `cancelled`, explain the reason; partial diagnostics are not a finished assessment. Do not turn advice into edits without authorization.
