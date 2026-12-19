import { spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { PYTHON_EXECUTABLE } from "./python-utils";

const port = Number(process.env.JUPYTER_PORT || 8888);
export const API_URL = "http://127.0.0.1:" + port;
const token = randomBytes(32).toString("hex");
export const gatewayHeaders = () => ({ Authorization: "token " + token });
let child: ChildProcess | undefined;
let startup: Promise<void> | undefined;

async function launch() {
  const env = { ...process.env };
  for (const key of Object.keys(env)) {
    if (/(KEY|SECRET|TOKEN|PASSWORD|CREDENTIALS)$/i.test(key)) delete env[key];
  }
  const gateway = spawn(PYTHON_EXECUTABLE, [
    "-P", "-m", "kernel_gateway", "--KernelGatewayApp.ip=127.0.0.1",
    "--KernelGatewayApp.port=" + port, "--KernelGatewayApp.port_retries=0",
  ], {
    windowsHide: true,
    cwd: resolve("uploads"),
    env: { ...env, KG_AUTH_TOKEN: token, KG_LIST_KERNELS: 'True' },
    stdio: ["ignore", "ignore", "inherit"],
  });
  child = gateway;
  let failure: Error | undefined;
  gateway.once("error", error => { failure = error; });
  gateway.once("exit", () => {
    if (child === gateway) {
      child = undefined;
      startup = undefined;
    }
  });
  for (let i = 0; i < 100; i++) {
    if (failure) throw failure;
    if (gateway.exitCode !== null) break;
    try {
      const response = await fetch(API_URL + "/api/kernels", {
        headers: gatewayHeaders(), signal: AbortSignal.timeout(800), redirect: "error",
      });
      if (response.ok && Array.isArray(await response.json())) return;
    } catch {
      // The gateway takes a few seconds to start on the first run.
    }
    await delay(200);
  }
  gateway.kill();
  throw new Error("Jupyter failed to start. Check the Python environment and JUPYTER_PORT.");
}

export function startKernelGateway() {
  return startup ??= launch().catch(error => {
    startup = undefined;
    throw error;
  });
}

process.once("exit", () => child?.kill());
