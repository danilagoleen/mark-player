// The queue and the memory of the adapter, one file in its data folder.
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { writeAtomic } from "./files.ts";

export type MomentEvent = Record<string, unknown> & { marker_id: string };
export type State = {
  version: 1;
  /** Journal position of the server up to which everything was taken. */
  cursor: number;
  /** marker_id -> how the adapter got to know it: never sent again. */
  known: Record<string, "sent" | "received" | "rejected">;
  /** To the server, in order. */
  outbox: MomentEvent[];
  /** From the server, not yet in the player. */
  incoming: MomentEvent[];
  rejected: { marker_id: string; status: number; code: string }[];
};

const empty = (): State => ({ version: 1, cursor: 0, known: {}, outbox: [], incoming: [], rejected: [] });

export function openState(dir: string) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const path = join(dir, "state.json");
  let state = empty();
  if (existsSync(path)) {
    // A damaged file holds events that may exist nowhere else: stop, do not overwrite it.
    try {
      state = JSON.parse(readFileSync(path, "utf8")) as State;
    } catch {
      throw new Error(`${path} is damaged; repair it or move it aside`);
    }
    if (state.version !== 1) throw new Error(`${path} has an unknown version`);
  }
  return { state, save: () => writeAtomic(path, JSON.stringify(state, null, 2)) };
}
