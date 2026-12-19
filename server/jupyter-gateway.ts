/**
 * Direct integration with Jupyter Server/Kernel Gateway channels (Node ws).
 * Minimal, resilient, and with proper WS error visibility.
 */

import axios from "axios";
import { v4 as uuidv4 } from "uuid";
import WebSocket from "ws";

type ExecStatus = "ok" | "error";

import { API_URL, startKernelGateway, gatewayHeaders } from "./kernel-launcher";

const WS_TIMEOUT_MS = Number(process.env.JUPYTER_WS_TIMEOUT_MS || process.env.EXECUTION_TIMEOUT_MS || 30 * 60 * 1000);
const DRAIN_AFTER_REPLY_MS = Number(process.env.JUPYTER_DRAIN_AFTER_REPLY_MS || 200);
const DRAIN_AFTER_IDLE_MS = Number(process.env.JUPYTER_DRAIN_AFTER_IDLE_MS || 150);
const PING_INTERVAL_MS = Number(process.env.JUPYTER_WS_PING_INTERVAL_MS || 25_000);

export interface KernelInfo { id: string; name: string; }

export class JupyterGateway {
  private sessionId = uuidv4();

  async listKernels(): Promise<KernelInfo[]> {
    await startKernelGateway();
    const { data } = await axios.get(`${API_URL}/api/kernels`, {
      headers: gatewayHeaders(), proxy: false,
      timeout: 10_000,
    });
    return data;
  }

  async startKernel(name = "python3"): Promise<KernelInfo> {
    await startKernelGateway();
    const { data } = await axios.post(
      `${API_URL}/api/kernels`,
      { name },
      { headers: gatewayHeaders(), proxy: false, timeout: 15_000 }
    );
    return data;
  }

  async executeCode(
    kernelId: string,
    userCode: string,
    cellId: string
  ): Promise<{ cellId: string; status: ExecStatus; execution_count: number | null; outputs: any[] }> {
    await startKernelGateway();
    const wsUrl = API_URL.replace("http:", "ws:") + "/api/kernels/" + encodeURIComponent(kernelId) + "/channels";
    const codeToSend = userCode;
    const execMsgId = uuidv4();
    const infoMsgId = uuidv4();

    let resolved = false;
    let status: ExecStatus = "ok";
    let execCount: number | null = null;
    const outputs: any[] = [];
    let sawExecuteReply = false;
    let drainTimer: NodeJS.Timeout | null = null;
    let pingTimer: NodeJS.Timeout | null = null;

    const makeMsg = (msg_type: string, content: any, parent?: string) => ({
      header: {
        msg_id: uuidv4(),
        username: "user",
        session: this.sessionId,
        msg_type,
        version: "5.3",
      },
      parent_header: parent ? { msg_id: parent } : {},
      metadata: {},
      content,
      channel: "shell",
    });

    return new Promise((resolve, reject) => {
      const ws = new WebSocket(wsUrl, {
        perMessageDeflate: false,
        headers: gatewayHeaders(),
      });

      const endResolve = () => {
        if (resolved) return;
        resolved = true;
        clearTimers();
        try { ws.close(); } catch { }
        resolve({ cellId, status, execution_count: execCount, outputs });
      };
      const endReject = (err: Error) => {
        if (resolved) return;
        resolved = true;
        clearTimers();
        try { ws.close(); } catch { }
        reject(err);
      };
      const scheduleDrain = (ms: number) => {
        if (drainTimer) clearTimeout(drainTimer);
        drainTimer = setTimeout(endResolve, ms);
      };
      const clearTimers = () => {
        if (drainTimer) clearTimeout(drainTimer);
        if (pingTimer) clearInterval(pingTimer);
        clearTimeout(timeout);
      };

      const timeout = setTimeout(() => {
        endReject(new Error(`WS execution timed out (>${WS_TIMEOUT_MS} ms)`));
      }, WS_TIMEOUT_MS);

      ws.on("open", () => {
        // keep-alive
        pingTimer = setInterval(() => {
          if (ws.readyState === WebSocket.OPEN) {
            try { ws.ping(); } catch { }
          }
        }, PING_INTERVAL_MS);

        // (1) kernel_info to validate channel
        const infoReq = makeMsg("kernel_info_request", {});
        (infoReq.header as any).msg_id = infoMsgId;
        ws.send(JSON.stringify(infoReq));

        // (2) execute request
        const execReq = makeMsg("execute_request", {
          code: codeToSend,
          silent: false,
          store_history: true,
          user_expressions: {},
          allow_stdin: false,
          stop_on_error: true,
        });
        (execReq.header as any).msg_id = execMsgId;
        ws.send(JSON.stringify(execReq));
      });

      ws.on("unexpected-response", (_req, res) => {
        const code = res.statusCode;
        endReject(new Error(`WS upgrade rejected by server (HTTP ${code}). Check JUPYTER_TOKEN / Origin.`));
      });

      ws.on("message", (raw) => {
        try {
          const msg = JSON.parse(typeof raw === "string" ? raw : raw.toString());
          const t = msg?.header?.msg_type;
          const content = msg?.content;
          const parentId = msg?.parent_header?.msg_id;
          if (!t || !content) return;

          switch (t) {
            case "kernel_info_reply":
              break;

            case "status":
              if (content.execution_state === "idle") {
                if (sawExecuteReply) scheduleDrain(DRAIN_AFTER_IDLE_MS);
              }
              break;

            case "execute_input":
              if (parentId === execMsgId) execCount = content.execution_count ?? execCount;
              break;

            case "execute_reply":
              if (parentId === execMsgId) {
                sawExecuteReply = true;
                if (content.status === "error") status = "error";
                scheduleDrain(DRAIN_AFTER_REPLY_MS);
              }
              break;

            case "stream": {
              const name = content.name || "stdout";
              const text = typeof content.text === "string"
                ? content.text
                : Array.isArray(content.text) ? content.text.join("") : "";
              let stream = outputs.find((o) => o.output_type === "stream" && o.name === name);
              if (!stream) {
                stream = { output_type: "stream", name, text: [] as string[] };
                outputs.push(stream);
              }
              const lines = text.endsWith("\n") ? text.slice(0, -1).split("\n") : text.split("\n");
              for (const line of lines) if (line.length) stream.text.push(line);
              break;
            }

            case "display_data":
              outputs.push({ output_type: "display_data", data: content.data, metadata: content.metadata || {} });
              break;

            case "execute_result":
              outputs.push({
                output_type: "execute_result",
                data: content.data,
                metadata: content.metadata || {},
                execution_count: content.execution_count,
              });
              break;

            case "error":
              status = "error";
              outputs.push({
                output_type: "error",
                ename: content.ename,
                evalue: content.evalue,
                traceback: content.traceback,
              });
              scheduleDrain(DRAIN_AFTER_REPLY_MS);
              break;

            default:
              break;
          }
        } catch (e) {
          console.error("[Gateway] WS parse error:", e);
        }
      });

      ws.on("error", (err) => endReject(new Error(`WebSocket error: ${err.message || String(err)}`)));

      ws.on("close", (code, reason) => {
        if (resolved) return;
        if (sawExecuteReply) endResolve();
        else endReject(new Error(`WebSocket closed early (code ${code}) ${reason?.toString?.() || ""}`));
      });
    });
  }

  async interruptKernel(kernelId: string): Promise<void> {
    await startKernelGateway();
    await axios.post(
      `${API_URL}/api/kernels/${encodeURIComponent(kernelId)}/interrupt`,
      {},
      { headers: gatewayHeaders(), proxy: false, timeout: 8_000 }
    );
  }

  async restartKernel(kernelId: string): Promise<void> {
    await startKernelGateway();
    await axios.post(
      `${API_URL}/api/kernels/${encodeURIComponent(kernelId)}/restart`,
      {},
      { headers: gatewayHeaders(), proxy: false, timeout: 15_000 }
    );
  }

  async deleteKernel(kernelId: string): Promise<void> {
    await startKernelGateway();
    await axios.delete(
      `${API_URL}/api/kernels/${encodeURIComponent(kernelId)}`,
      { headers: gatewayHeaders(), proxy: false, timeout: 8_000 }
    );
  }
}

export const jupyterGateway = new JupyterGateway();
