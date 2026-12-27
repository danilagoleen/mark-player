import { readFileSync } from "node:fs";
import { createApp } from "./app.ts";

const configPath = process.env.MOMENT_CONFIG;
if (!configPath) {
  console.error("MOMENT_CONFIG is not set: give the path of a config file (see config.example.json)");
  process.exit(1);
}
const config = JSON.parse(readFileSync(configPath, "utf8"));
const journalPath = process.env.MOMENT_JOURNAL ?? "data/journal.jsonl";
const host = process.env.HOST ?? "127.0.0.1";
const port = Number(process.env.PORT ?? 8787);

const server = createApp({ config, journalPath });
if (JSON.stringify(config).includes("example-token-")) {
  console.warn("WARNING: the example tokens are public. Use them only on this machine.");
}
server.listen(port, host, () => console.log(`moment server on http://${host}:${port}, journal ${journalPath}`));
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    server.close(() => process.exit(0));
    server.closeAllConnections();
  });
}
