import "dotenv/config";
import express from "express";
import { registerRoutes } from "./routes";
import { localRequest } from "./local-only";
import pythonWriterRoutes from "./python-writer-routes";
import { videoRenderRouter } from "./video-render-routes";
import { setupVite, serveStatic } from "../shared/server/vite";

const app = express();
app.disable("x-powered-by");
app.use((req, res, next) => {
  if (!localRequest(req, server)) return res.sendStatus(403);
  res.set("X-Frame-Options", "SAMEORIGIN");
  res.set("X-Content-Type-Options", "nosniff");
  next();
});
app.use(express.json({ limit: "24mb" }));
app.get("/api/health", (_req, res) => res.json({ ok: true }));
app.use("/api/python", pythonWriterRoutes);
app.use("/api/video", videoRenderRouter);
const server = await registerRoutes(app);
app.use("/api", (_req, res) => res.sendStatus(404));

if (process.argv[1]?.endsWith(".ts")) await setupVite(app, server, process.cwd());
else serveStatic(app, process.cwd());

const port = Number(process.env.PORT || 8080);
server.listen(port, "127.0.0.1", () => {
  (server as typeof server & { initWebSocketServer(): void }).initWebSocketServer();
  console.log("CodePresenter running at http://127.0.0.1:" + port);
});
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => process.exit(0));
}
