import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const entry = fileURLToPath(new URL("../../src/index.js", import.meta.url));

// Regression for #8: when the client's pipes are gone before the server finishes
// booting, the first stderr write fails with EPIPE. That must shut the server down
// instead of looping between the stream error and the uncaughtException handler.
test("stdio server exits when the client's output pipes are already closed", async () => {
  const child = spawn(process.execPath, [entry], {
    stdio: ["pipe", "pipe", "pipe"],
    env: { ...process.env, MCP_TRANSPORT: "stdio" },
  });
  // Client vanishes: its read ends close, stdin stays open so only EPIPE can end the server.
  child.stdout.destroy();
  child.stderr.destroy();

  const exited = new Promise<number | null>((resolve) => child.on("exit", (code) => resolve(code)));
  const timeout = new Promise<"timeout">((resolve) => setTimeout(() => resolve("timeout"), 8000).unref());
  const result = await Promise.race([exited, timeout]);
  if (result === "timeout") child.kill();

  assert.notEqual(result, "timeout", "server kept running after its client pipes broke");
});
