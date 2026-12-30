import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CLI = path.join(__dirname, "giky-cli.mjs");

test("giky-cli --help prints usage cleanly", () => {
  const out = execFileSync(process.execPath, [CLI, "--help"], { encoding: "utf8" });
  assert.match(out, /giky/i);
});

test("giky-cli mcp responds to JSON-RPC initialize and tools/list", async () => {
  const child = spawn(process.execPath, [CLI, "mcp"], { stdio: ["pipe", "pipe", "pipe"] });
  let buf = "";
  const responses = [];
  child.stdout.on("data", (chunk) => {
    buf += chunk.toString("utf8");
    for (const line of buf.split("\n")) {
      const t = line.trim();
      if (t.startsWith("{") && t.endsWith("}")) {
        try { responses.push(JSON.parse(t)); } catch {}
      }
    }
  });
  child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "test", version: "1.0" } } }) + "\n");
  child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} }) + "\n");
  await new Promise((r) => setTimeout(r, 800));
  child.kill();
  const initResp = responses.find((r) => r.id === 1);
  const toolsResp = responses.find((r) => r.id === 2);
  assert.ok(initResp && initResp.result, "Expected initialize result");
  assert.ok(toolsResp && toolsResp.result && Array.isArray(toolsResp.result.tools) && toolsResp.result.tools.length >= 4, "Expected MCP tools list");
});
