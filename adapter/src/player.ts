// The player's command queue (docs/AGENT_DATA_MANIFEST.md §5.5): a command file in inbox/,
// one answer in ack/. No port and no network on this side.
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { writeAtomic } from "./files.ts";

/** Ids of this adapter's commands; only files that carry it are ever deleted. */
const PREFIX = "mma-";

export type Ack = {
  status: "done" | "error" | "expired";
  result?: Record<string, unknown>;
  error?: { code: string; message: string; media_path?: string; content_hash?: string };
};

export class PlayerUnavailable extends Error {}

const pause = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

export function createPlayer(dir: string, ackTimeoutMs: number) {
  const inbox = join(dir, "inbox");
  const acks = join(dir, "ack");

  /** Removes what is left of answered commands, once the player has moved the command away. */
  function sweep(): void {
    if (!existsSync(acks)) return;
    for (const name of readdirSync(acks)) {
      if (!name.startsWith(PREFIX) || !name.endsWith(".ack.json")) continue;
      const id = name.slice(0, -".ack.json".length);
      // Removing the answer first would make the player run the command again.
      if (existsSync(join(inbox, `${id}.cmd.json`))) continue;
      rmSync(join(inbox, "done", `${id}.cmd.json`), { force: true });
      rmSync(join(dir, "exports", `${id}.markers.json`), { force: true });
      rmSync(join(acks, name), { force: true });
    }
  }

  async function run(verb: "export_markers" | "import_markers", args: Record<string, unknown>): Promise<Ack> {
    if (!existsSync(inbox)) throw new PlayerUnavailable("the player has not created its inbox yet");
    const id = `${PREFIX}${randomUUID()}`;
    const command = join(inbox, `${id}.cmd.json`);
    const answer = join(acks, `${id}.ack.json`);
    const now = Date.now();
    writeAtomic(
      command,
      JSON.stringify({
        cmd_version: 1,
        id,
        verb,
        args,
        author: "mark-moment-adapter",
        created_at: new Date(now).toISOString(),
        expires_at: new Date(now + ackTimeoutMs).toISOString(),
      }),
    );
    while (Date.now() - now < ackTimeoutMs) {
      if (existsSync(answer)) {
        try {
          return JSON.parse(readFileSync(answer, "utf8")) as Ack;
        } catch {
          // still being written: read it on the next step
        }
      }
      await pause(20);
    }
    // Nobody answered: take the command back, so that it does not run later unseen.
    rmSync(command, { force: true });
    throw new PlayerUnavailable(`the player did not answer ${verb}; is it running?`);
  }

  /** The export file the player named, read only from its own exports folder. */
  function readExport(path: string): unknown {
    const full = resolve(path);
    if (!full.startsWith(resolve(dir, "exports") + sep)) throw new Error("the player named an export outside its exports folder");
    return JSON.parse(readFileSync(full, "utf8"));
  }

  return { run, sweep, readExport };
}
