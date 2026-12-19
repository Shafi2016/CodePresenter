import { randomUUID } from "node:crypto";
import { WebSocket } from "ws";
import { jupyterGateway, type KernelInfo } from "./jupyter-gateway";

// A browser connection owns one Python kernel. Never retry user code because
// the first execution may already have changed files or made external calls.
export const jupyterBridge = {
  handleConnection(ws: WebSocket) {
    const id = randomUUID();
    const send = (type: string, content: unknown) => {
      if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type, content }));
    };
    let kernel: Promise<KernelInfo> | undefined;
    send("connection_ack", { id });
    ws.on("error", error => console.warn("Notebook connection closed", error.message));
    ws.on("message", async raw => {
      try {
        const { type, content } = JSON.parse(raw.toString());
        if (type === "ping" || type === "heartbeat_response") return;
        if (type === "start_kernel") {
          kernel ??= jupyterGateway.startKernel().catch(error => {
            kernel = undefined;
            throw error;
          });
          send("kernel_started", { ...await kernel, status: "idle" });
          return;
        }
        if (!kernel) throw new Error("Start a Python kernel first.");
        const info = await kernel;
        if (type === "execute_request") {
          send("kernel_status", { id: info.id, status: "busy" });
          try {
            const result = await jupyterGateway.executeCode(info.id, content.code, content.cellId);
            send("execute_result", result);
          } finally {
            send("kernel_status", { id: info.id, status: "idle" });
          }
        } else if (type === "interrupt_kernel") {
          await jupyterGateway.interruptKernel(info.id);
          send("kernel_status", { id: info.id, status: "idle" });
        } else if (type === "restart_kernel") {
          await jupyterGateway.restartKernel(info.id);
          send("kernel_restarted", { ...info, status: "idle" });
          send("kernel_status", { id: info.id, status: "idle" });
        }
      } catch (error) {
        send("error", { error: error instanceof Error ? error.message : "Kernel error" });
      }
    });
    return () => {
      kernel?.then(info => jupyterGateway.deleteKernel(info.id)).catch(() => {});
    };
  },
};
