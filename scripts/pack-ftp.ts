import { cp, mkdir, rm } from "node:fs/promises";
import { resolve } from "node:path";

const ROOT = resolve(import.meta.dir, "..");
const BUILD_DIR = resolve(ROOT, ".build");
const PYTHON_DIR = resolve(ROOT, "python");

async function runStep(cmd: string[]) {
  const proc = Bun.spawn(cmd, { cwd: ROOT, stdout: "inherit", stderr: "inherit" });
  const exitCode = await proc.exited;
  if (exitCode !== 0) {
    process.exit(exitCode);
  }
}

await rm(BUILD_DIR, { recursive: true, force: true });
await mkdir(BUILD_DIR, { recursive: true });

await runStep(["bun", "x", "tsc", "--noEmit"]);
await runStep(["bun", "x", "vite", "build", "--outDir", ".build/dist", "--emptyOutDir"]);

for (const fileName of ["app.py", "passenger_wsgi.py", "requirements.txt"]) {
  await cp(resolve(PYTHON_DIR, fileName), resolve(BUILD_DIR, fileName));
}

console.log(`Packed deploy bundle into ${BUILD_DIR}`);
