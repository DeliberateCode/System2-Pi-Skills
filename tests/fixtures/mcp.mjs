// Local, discovery-only MCP stdio server. No tool calls or external services.
import { createInterface } from "node:readline";

for await (const line of createInterface({ input: process.stdin })) {
  const { id, method, params } = JSON.parse(line);
  if (id === undefined) continue;
  const result = {
    initialize: {
      protocolVersion: params?.protocolVersion,
      serverInfo: { name: "fixture", version: "1" },
      capabilities: { tools: {}, resources: {} },
    },
    "tools/list": { tools: [{ name: "ping", description: "Fixture", inputSchema: { type: "object" } }] },
    "resources/list": { resources: [] },
    "resources/templates/list": { resourceTemplates: [] },
  }[method];
  if (!result) throw new Error(`Unexpected call: ${method}`);
  console.log(JSON.stringify({ jsonrpc: "2.0", id, result }));
}
