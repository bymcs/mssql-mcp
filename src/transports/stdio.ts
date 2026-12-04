import { StdioServerTransport } from "@modelcontextprotocol/server/stdio";
import type { McpServer } from "@modelcontextprotocol/server";
import { closePoolOnShutdown } from "../db/connection.js";
import { formatFatalError } from "../utils/errors.js";

const SHUTDOWN_TIMEOUT_MS = 3000;

export async function runStdioTransport(server: McpServer): Promise<void> {
  const transport = new StdioServerTransport();

  let shuttingDown = false;
  // stderr may already be gone along with the client; logging to it then is pointless.
  const log = (...args: unknown[]) => {
    if (process.stderr.writable) console.error(...args);
  };
  const shutdown = async (reason: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    log(`\nShutting down (${reason})...`);
    // A hung pool close must not keep an orphaned server alive.
    setTimeout(() => process.exit(0), SHUTDOWN_TIMEOUT_MS).unref();
    await closePoolOnShutdown();
    log("Server stopped.");
    process.exit(0);
  };

  // Writing to a client pipe that is already closed fails with EPIPE. Unhandled, that
  // error becomes an uncaughtException whose own console.error fails the same way,
  // looping forever at 100% CPU. The client is gone either way, so shut down.
  // See https://github.com/BYMCS/mssql-mcp/issues/8
  process.stdout.on("error", () => shutdown("stdout-error"));
  process.stderr.on("error", () => shutdown("stderr-error"));

  // Per the MCP stdio spec, the client signals shutdown by closing the child's
  // stdin; the server is expected to exit when stdin reaches EOF. Windows does
  // not reliably deliver OS signals to child processes when the parent exits,
  // so we must also react to stdin EOF and transport close, otherwise orphaned
  // node processes accumulate. See https://github.com/BYMCS/mssql-mcp/issues/2
  transport.onclose = () => shutdown("stdio-close");
  process.stdin.on("end", () => shutdown("stdin-end"));
  process.stdin.on("close", () => shutdown("stdin-close"));

  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGUSR2", () => shutdown("SIGUSR2"));
  process.on("uncaughtException", (err) => {
    log("Uncaught exception:", formatFatalError(err));
    shutdown("uncaughtException");
  });
  process.on("unhandledRejection", (reason) => {
    log("Unhandled rejection:", formatFatalError(reason));
    shutdown("unhandledRejection");
  });

  await server.connect(transport);
}
