import { spawn } from "node:child_process";
import { createServer } from "vite";

const apiPort = process.env.API_PORT || "8765";
const backend = spawn(
  "python3",
  ["-m", "transit.server", "--host", "127.0.0.1", "--port", apiPort],
  { stdio: "inherit" },
);
const server = await createServer({
  server: {
    host: "0.0.0.0",
    port: Number(process.env.PORT || 5173),
    proxy: { "/api": "http://127.0.0.1:" + apiPort },
  },
});
let stopping = false;
async function stop(code = 0) {
  if (stopping) return;
  stopping = true;
  backend.kill();
  await server.close();
  process.exit(code);
}
process.on("SIGINT", () => stop());
process.on("SIGTERM", () => stop());
backend.on("exit", (code) => stop(code ?? 1));
await server.listen();
server.printUrls();
