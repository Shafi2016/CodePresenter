import type { IncomingMessage, Server } from "node:http";

// The app executes Python as the current OS user. Apply the same boundary
// to HTTP and WebSocket upgrades, including when the browser sends no Origin.
export function localRequest(req: IncomingMessage, server: Server): boolean {
  const address = server.address();
  if (!address || typeof address === "string") return false;
  if (req.socket.remoteAddress !== "127.0.0.1") return false;
  const { host, origin } = req.headers;
  if (host !== "127.0.0.1:" + address.port && host !== "localhost:" + address.port) return false;
  if (origin !== undefined && origin !== "http://" + host) return false;
  const site = req.headers["sec-fetch-site"];
  return site === undefined || site === "same-origin" || site === "none";
}
