import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";

const port = 31987;
const base = `http://127.0.0.1:${port}`;
const child = spawn(process.execPath, ["backend/server.mjs"], {
  env: { ...process.env, PORT: String(port), GITHUB_TOKEN: "", FIREBASE_SERVICE_ACCOUNT_JSON: "", MCP_PROXY_SECRET: "test-mcp-proxy-secret-0123456789abcdef" },
  stdio: "ignore"
});
try {
  let healthy = false;
  for (let i = 0; i < 30; i++) {
    try {
      const response = await fetch(base + "/health");
      if (response.ok && (await response.json()).ok === true) { healthy = true; break; }
    } catch {}
    await delay(300);
  }
  assert.equal(healthy, true, "Backend health endpoint did not start.");

  const initialize = await fetch(base + "/api/mcp", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: "Bearer test-mcp-proxy-secret-0123456789abcdef" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-03-26" } })
  });
  const initialized = await initialize.json();
  assert.equal(initialized.result.serverInfo.name, "the-apk-creator");

  const toolsResponse = await fetch(base + "/api/mcp", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: "Bearer test-mcp-proxy-secret-0123456789abcdef" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} })
  });
  const tools = await toolsResponse.json();
  const names = tools.result.tools.map(tool => tool.name);
  assert.deepEqual(names, ["create_apk_build", "get_build_status", "get_apk_download"]);
  process.stdout.write("Backend health and MCP smoke tests passed.\n");
} finally {
  child.kill("SIGTERM");
}
