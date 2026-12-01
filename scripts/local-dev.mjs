import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createServer } from "node:net";
import { once } from "node:events";
import { config } from "dotenv";

const service = process.argv[2];
if (!["web", "telegram-bot"].includes(service)) throw new Error("Layanan tidak dikenal.");

async function listen(server, address) {
  server.listen(address);
  try {
    await once(server, "listening");
    return true;
  } catch (error) {
    if (error.code === "EADDRINUSE") return false;
    throw error;
  }
}

async function shouldStartWeb() {
  const probe = createServer();
  if (await listen(probe, { port: 3100 })) {
    await new Promise((resolve) => probe.close(resolve));
    return true;
  }

  for (const host of ["127.0.0.1", "[::1]"]) {
    try {
      const response = await fetch(`http://${host}:3100/`, {
        redirect: "error",
        signal: AbortSignal.timeout(10000),
      });
      const html = await response.text();
      if (response.ok && html.includes("HOME DIGITAL") && html.includes("ChatGPT Claim Center")) {
        console.log("Portal sudah berjalan. Buka http://localhost:3100");
        return false;
      }
    } catch {
      // The listener may only accept the other loopback address.
    }
  }
  throw new Error("Port 3100 terpakai, tetapi portal tidak dapat dikenali. Periksa proses yang memakai port tersebut.");
}

async function run() {
  if (service === "telegram-bot") {
    config({ quiet: true });
    if (process.env.TELEGRAM_BOT_ENABLED !== "true" || !process.env.TELEGRAM_BOT_TOKEN) {
      console.log("Telegram nonaktif. Gunakan dashboard /admin.");
      return;
    }
  }
  const guard = createServer((socket) => socket.end());
  try {
    if (process.platform === "win32") {
      // Windows releases the named pipe automatically when the launcher exits.
      const workspace = createHash("sha256").update(process.cwd().toLowerCase()).digest("hex");
      const pipe = `\\\\.\\pipe\\home-digital-${workspace}-${service}`;
      if (!(await listen(guard, pipe))) {
        console.log(`${service} sudah dijalankan dari proyek ini.`);
        return;
      }
    }
    if (service === "web" && !(await shouldStartWeb())) return;
    const child = spawn(process.execPath, [
      process.env.npm_execpath, `--workspace=@home-digital/${service}`, "run", "dev",
    ], { stdio: "inherit" });
    const [code] = await once(child, "exit");
    process.exitCode = code ?? 1;
  } finally {
    if (guard.listening) guard.close();
  }
}

run().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
