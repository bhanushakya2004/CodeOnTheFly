import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import * as esbuild from "esbuild";
import { Miniflare } from "miniflare";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const workerEntry = path.resolve(__dirname, "../src/index.ts");

/**
 * Starts the Code Mode Worker inside local Cloudflare `workerd` via Miniflare v5
 * with the `LOADER` worker-loader binding enabled. Works across Node >= 22.15 and Docker.
 */
export async function startCodemodeWorkerd(options = {}) {
  const host = options.host ?? process.env.CODEMODE_BIND_HOST ?? "127.0.0.1";
  const port = options.port ?? Number(process.env.CODEMODE_PORT ?? 8787);
  const environment = options.environment ?? process.env.HARNESS_ENV ?? "development";
  const gatewayUrl =
    options.gatewayUrl ?? process.env.GATEWAY_URL ?? "http://127.0.0.1:7100/mcp";
  const gatewayToolsUrl =
    options.gatewayToolsUrl ??
    gatewayUrl.replace(/\/mcp\/?$/, "/tools");
  const gatewayWorkerToken =
    options.gatewayWorkerToken ??
    process.env.GATEWAY_WORKER_TOKEN ??
    "dev-worker-gateway-token";
  const codemodeWorkerToken =
    options.codemodeWorkerToken ??
    process.env.CODEMODE_WORKER_TOKEN ??
    "dev-host-worker-token";

  const built = await esbuild.build({
    entryPoints: [workerEntry],
    bundle: true,
    write: false,
    format: "esm",
    platform: "neutral",
    mainFields: ["module", "main"],
    conditions: ["workerd", "worker", "browser", "default"],
    external: ["cloudflare:workers", "node:*"],
  });

  const code = built.outputFiles[0].text;

  const mf = new Miniflare({
    host,
    port,
    workers: [
      {
        config: {
          name: "codeonthefly-codemode-worker",
          compatibilityDate: "2026-11-01",
          compatibilityFlags: ["nodejs_compat"],
          manifest: {
            mainModule: "index.mjs",
            modules: {
              "index.mjs": { type: "esm", contents: code },
            },
          },
          env: {
            LOADER: { type: "worker-loader" },
            ENVIRONMENT: { type: "text", value: environment },
            GATEWAY_URL: { type: "text", value: gatewayUrl },
            GATEWAY_TOOLS_URL: { type: "text", value: gatewayToolsUrl },
            GATEWAY_WORKER_TOKEN: { type: "text", value: gatewayWorkerToken },
            CODEMODE_WORKER_TOKEN: { type: "text", value: codemodeWorkerToken },
          },
        },
      },
    ],
  });

  const urlObj = await mf.ready;
  const baseUrl = urlObj.toString().replace(/\/$/, "");

  return {
    url: `${baseUrl}/mcp`,
    healthUrl: `${baseUrl}/healthz`,
    port: Number(urlObj.port || port),
    async close() {
      await mf.dispose();
    },
  };
}

const isEntrypoint =
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(process.argv[1]).href;

if (isEntrypoint) {
  startCodemodeWorkerd()
    .then((handle) => {
      process.stderr.write(
        JSON.stringify({
          ts: new Date().toISOString(),
          level: "info",
          event: "codemode_worker.listening",
          service: "codemode-worker",
          attrs: { url: handle.url },
        }) + "\n",
      );

      const shutdown = async () => {
        await handle.close();
        process.exit(0);
      };
      process.on("SIGINT", () => void shutdown());
      process.on("SIGTERM", () => void shutdown());
    })
    .catch((err) => {
      process.stderr.write(`Failed to start codemode-worker: ${String(err)}\n`);
      process.exit(1);
    });
}
