import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const repoRoot = process.cwd();
const persistedUrlPath = path.join(repoRoot, ".ff-tunnel-url");

function log(prefix, line) {
  process.stdout.write(`${prefix}${line}`);
}

function spawnProc(name, command, args, env) {
  const child = spawn(command, args, {
    env,
    stdio: ["ignore", "pipe", "pipe"],
  });

  child.stdout.on("data", (buf) => log(`[${name}] `, buf.toString()));
  child.stderr.on("data", (buf) => log(`[${name}] `, buf.toString()));

  return child;
}

function killTree(children) {
  for (const child of children) {
    if (!child || child.killed) continue;
    try {
      child.kill("SIGINT");
    } catch {
      // ignore
    }
  }
}

async function main() {
  const children = [];
  let shuttingDown = false;

  function shutdown(code = 0) {
    if (shuttingDown) return;
    shuttingDown = true;
    killTree(children);
    process.exit(code);
  }

  process.on("SIGINT", () => shutdown(0));
  process.on("SIGTERM", () => shutdown(0));

  // Start cloudflared and extract the trycloudflare URL from output.
  const cf = spawn("cloudflared", [
    "tunnel",
    "--url",
    "http://localhost:3000",
    "--no-autoupdate",
  ]);

  children.push(cf);

  const urlRegex = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/i;
  let tunnelUrl = null;

  function onCloudflaredData(buf) {
    const text = buf.toString();
    log("[cloudflared] ", text);
    if (tunnelUrl) return;
    const match = text.match(urlRegex);
    if (match && match[0]) {
      tunnelUrl = match[0];
      try {
        fs.writeFileSync(persistedUrlPath, `${tunnelUrl}\n`, "utf8");
      } catch {
        // ignore persistence failures
      }

      log("[tunnel] ", `Public URL: ${tunnelUrl}\n`);
      log(
        "[tunnel] ",
        `Launcher:  ${tunnelUrl}/\nMod:       ${tunnelUrl}/mod/\nPublic:    ${tunnelUrl}/public/\n\n`
      );

      const baseEnv = {
        ...process.env,
        NODE_ENV: "development",
        FF_PUBLIC_HOST: tunnelUrl,
      };

      // Server
      children.push(
        spawnProc("server", "npm", ["-w", "server", "run", "dev"], baseEnv)
      );

      // Vite apps must be served under sub-paths for single-origin mode.
      children.push(
        spawnProc("public", "npm", ["-w", "client-public", "run", "dev"], {
          ...baseEnv,
          VITE_BASE: "/public/",
        })
      );
      children.push(
        spawnProc("mod", "npm", ["-w", "client-mod", "run", "dev"], {
          ...baseEnv,
          VITE_BASE: "/mod/",
        })
      );
    }
  }

  cf.stdout.on("data", onCloudflaredData);
  cf.stderr.on("data", onCloudflaredData);

  cf.on("error", (err) => {
    log(
      "[cloudflared] ",
      `Failed to start cloudflared (${err?.message ?? String(err)}).\n`
    );
    log(
      "[cloudflared] ",
      "Install it first, then re-run: https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/\n"
    );
    shutdown(1);
  });

  cf.on("exit", (code) => {
    if (!tunnelUrl) {
      log("[cloudflared] ", `Exited before URL was found (code ${code}).\n`);
      shutdown(code ?? 1);
      return;
    }
    // If cloudflared exits later, stop the stack too.
    shutdown(code ?? 0);
  });
}

void main();
