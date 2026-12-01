import { resolve } from "node:path";

const ROOT = resolve(import.meta.dir, "..");

const server = Bun.spawn(["bun", "--hot", "server.ts"], {
  cwd: ROOT,
  stdout: "inherit",
  stderr: "inherit",
});

const vite = Bun.spawn(["bun", "x", "vite"], {
  cwd: ROOT,
  stdout: "inherit",
  stderr: "inherit",
});

function shutdown() {
  server.kill();
  vite.kill();
  process.exit(0);
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

await Promise.race([server.exited, vite.exited]);
shutdown();
