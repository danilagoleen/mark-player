// The daemon: MOMENT_ADAPTER_CONFIG=/path/outside/the/repo.json node src/main.ts
// It opens no port; it writes to the player's inbox and calls the server.
import { readFileSync } from "node:fs";
import { createAdapter } from "./sync.ts";

const path = process.env.MOMENT_ADAPTER_CONFIG;
if (!path) {
  console.error("set MOMENT_ADAPTER_CONFIG to the config file (see config.example.json)");
  process.exit(1);
}

const adapter = createAdapter(JSON.parse(readFileSync(path, "utf8")));
const stop = new AbortController();
for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, () => stop.abort());

const rest = () =>
  new Promise<void>((done) => {
    const timer = setTimeout(done, adapter.pollSec * 1000);
    stop.signal.addEventListener("abort", () => (clearTimeout(timer), done()), { once: true });
  });

while (!stop.signal.aborted) {
  try {
    await adapter.syncOnce();
  } catch (error) {
    console.error(`cycle failed: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (!stop.signal.aborted) await rest();
}
