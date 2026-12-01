import { rm } from "node:fs/promises";
import { resolve } from "node:path";

const ROOT = resolve(import.meta.dir, "..");
const BUILD_DIR = resolve(ROOT, ".build");
const ENV_DEPLOY_PATH = resolve(ROOT, ".env.deploy");

interface FtpConfig {
  host: string;
  user: string;
  pass: string;
  remoteDir: string;
}

async function loadFtpConfig(): Promise<FtpConfig> {
  const envMap: Record<string, string> = {};
  const file = Bun.file(ENV_DEPLOY_PATH);
  if (await file.exists()) {
    const text = await file.text();
    for (const rawLine of text.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith("#")) continue;
      const eq = line.indexOf("=");
      if (eq === -1) continue;
      const key = line.slice(0, eq).trim();
      const val = line.slice(eq + 1).trim();
      envMap[key] = val;
    }
  }

  const host = process.env.FTP_HOST || envMap.FTP_HOST || "";
  const user = process.env.FTP_USER || envMap.FTP_USER || "";
  const pass = process.env.FTP_PASS || envMap.FTP_PASS || "";
  const remoteDir = (process.env.FTP_REMOTE_DIR ?? envMap.FTP_REMOTE_DIR ?? "").replace(/^\/+|\/+$/g, "");

  if (!host || !user || !pass) {
    throw new Error("Missing FTP_HOST, FTP_USER, or FTP_PASS in .env.deploy");
  }

  return { host, user, pass, remoteDir };
}

async function main() {
  const cfg = await loadFtpConfig();

  try {
    console.log("[1/4] Building and packing into ./.build ...");
    const packProc = Bun.spawn(["bun", "run", "pack:ftp"], {
      cwd: ROOT,
      stdout: "inherit",
      stderr: "inherit",
    });
    if ((await packProc.exited) !== 0) {
      throw new Error("Build / pack-ftp failed");
    }

    const pythonBin = process.platform === "win32" ? "python" : "python3";
    const syncProc = Bun.spawn([pythonBin, resolve(import.meta.dir, "ftp_sync.py"), BUILD_DIR], {
      cwd: ROOT,
      stdout: "inherit",
      stderr: "inherit",
      env: {
        ...process.env,
        FTP_HOST: cfg.host,
        FTP_USER: cfg.user,
        FTP_PASS: cfg.pass,
        FTP_REMOTE_DIR: cfg.remoteDir,
      },
    });
    if ((await syncProc.exited) !== 0) {
      throw new Error("FTP sync failed");
    }

    console.log("Deploy completed!");
  } finally {
    await rm(BUILD_DIR, { recursive: true, force: true });
    console.log("Cleaned ./.build");
  }
}

await main();
