import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { seat, startServer, type Seat } from "./helpers.ts";

let server: Awaited<ReturnType<typeof startServer>>;
const seats: Seat[] = [];
const make = async (user: string, role: string, options?: Parameters<typeof seat>[3]) => {
  const s = await seat(server.url, user, role, options);
  seats.push(s);
  return s;
};

beforeEach(async () => {
  server = await startServer();
});
afterEach(async () => {
  seats.splice(0).forEach((s) => s.close());
  await server.stop();
});

const restartServer = async () => (server = await startServer(server.dir, server.port));

describe("the server is away", () => {
  it("keeps events in a file and delivers each exactly once after the server is back", async () => {
    const a = await make("field", "field");
    await a.player.openVideo(a.video);
    a.player.mark("m1", 1);
    await a.sync();
    await server.stop();
    a.player.mark("m2", 2);
    await a.sync();
    a.player.mark("m3", 3);
    await a.sync();
    expect(a.state().outbox.map((e: any) => e.marker_id)).toEqual(["m2", "m3"]);
    a.restart();
    await restartServer();
    await a.sync();
    await a.sync();
    expect(server.records().map((r) => r.event.marker_id)).toEqual(["m1", "m2", "m3"]);
    expect(a.state().outbox).toEqual([]);
  });

  it("does not duplicate an event whose answer was lost", async () => {
    const a = await make("field", "field");
    await a.player.openVideo(a.video);
    a.player.mark("m1", 1);
    await a.sync();
    // As if the process died after the server stored the event and before the queue was updated.
    const state = a.state();
    state.outbox = [server.records()[0].event];
    delete state.known.m1;
    writeFileSync(join(a.dataDir, "state.json"), JSON.stringify(state));
    a.restart();
    await a.sync();
    expect(server.records()).toHaveLength(1);
    expect(a.state().outbox).toEqual([]);
    expect(a.state().known.m1).toBe("sent");
  });

  it("a refused event is set aside and does not block the queue", async () => {
    const a = await make("field", "field");
    await a.player.openVideo(a.video);
    a.player.mark("no", 1, { kind: "favorite", event_kind: "approve" });
    a.player.mark("yes", 2);
    await a.sync();
    await a.sync();
    expect(server.records().map((r) => r.event.marker_id)).toEqual(["yes"]);
    expect(a.state().outbox).toEqual([]);
    expect(a.state().rejected).toMatchObject([{ marker_id: "no", status: 403 }]);
  });

  it("a wrong token keeps the queue for later", async () => {
    const a = await make("field", "field", { config: { token: "example-token-wrong-not-a-secret" } });
    await a.player.openVideo(a.video);
    a.player.mark("m1", 1);
    await a.sync();
    expect(a.state().outbox).toHaveLength(1);
    expect(a.state().rejected).toEqual([]);
  });

  it("refuses to start over a damaged queue file instead of emptying it", async () => {
    const a = await make("field", "field");
    await a.player.openVideo(a.video);
    a.player.mark("m1", 1);
    await a.sync();
    writeFileSync(join(a.dataDir, "state.json"), "{ half");
    expect(() => a.restart()).toThrow(/state\.json/);
    expect(readFileSync(join(a.dataDir, "state.json"), "utf8")).toBe("{ half");
  });
});

describe("the player is away", () => {
  it("still pulls from the server, keeps the events and leaves no command waiting", async () => {
    const a = await make("field", "field");
    await a.player.openVideo(a.video);
    a.player.mark("m1", 1);
    await a.sync();
    const b = await make("editor", "editor", { player: false });
    await b.sync();
    expect(b.state().incoming).toHaveLength(1);
    expect(b.logs.join("\n")).toContain("player");
    expect(existsSync(join(b.player.dir, "inbox"))).toBe(true);
    await b.player.tick();
    expect(b.player.seen).toEqual([]);
  });
});
