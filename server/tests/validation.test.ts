import { readdirSync } from "node:fs";
import Ajv2020 from "ajv/dist/2020";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { validateMomentEvent } from "../src/schema.ts";
import { EVENTS, event, readJson, startStand, type Stand } from "./helpers.ts";

const schema = readJson("../../docs/schemas/moment_event.v1.schema.json");

let stand: Stand;
beforeEach(async () => {
  stand = await startStand();
});
afterEach(async () => {
  await stand.destroy();
});

function eventsIn(value: any): any[] {
  if (Array.isArray(value)) return value.flatMap(eventsIn);
  if (!value || typeof value !== "object") return [];
  if ("kind" in value) return [value];
  return Object.values(value).flatMap(eventsIn);
}

describe("schema of step 1", () => {
  const variants: unknown[] = [
    event("ok"),
    event("ok2", "approve", { content_hash: null, fps: 25, created_at: "" }),
    { marker_id: "x", kind: "comment" },
    { kind: "comment", anchor_sec: 1 },
    event("", "comment"),
    event("k", "star"),
    event("f", "comment", { fps: 0 }),
    event("h", "comment", { content_hash: "zz" }),
    event("h2", "comment", { content_hash: 5 }),
    event("t", "comment", { created_at: "yesterday" }),
    event("s", "comment", { anchor_sec: "1" }),
    event("c", "comment", { contract: "other/2" }),
    null,
    [],
  ];
  for (const name of readdirSync(new URL("../../docs/schemas/fixtures/", import.meta.url))) {
    variants.push(...eventsIn(readJson(`../../docs/schemas/fixtures/${name}`)));
  }

  it("gives the same verdict as ajv on fixtures and broken events", () => {
    const ajv = new Ajv2020({ strict: false }).compile(schema);
    expect(variants.length).toBeGreaterThan(20);
    for (const v of variants) {
      expect([v, validateMomentEvent(schema, v).length === 0]).toEqual([v, ajv(v)]);
    }
  });

  it("refuses a schema keyword it does not know", () => {
    expect(() => validateMomentEvent({ type: "object", maxProperties: 1 }, {})).toThrow(/maxProperties/);
  });

  it("rejects bad input with a readable reason and writes nothing", async () => {
    const cases: [unknown, number, string][] = [
      [{ event: { marker_id: "a", kind: "star", anchor_sec: 1 } }, 422, "kind"],
      [{ event: event("b", "comment", { start_sec: 5, end_sec: 4 }) }, 422, "end_sec"],
      [{ event: event("c", "comment", { reply_to: "c" }) }, 422, "reply_to"],
      [{ event: event("d", "comment", { project_id: "other" }) }, 422, "project_id"],
      [{ event: event("e"), to: "editor" }, 422, "to"],
      [{}, 422, "event"],
      ["{not json", 400, "JSON"],
    ];
    for (const [body, status, word] of cases) {
      const res = await stand.call("POST", EVENTS, "field", body);
      expect([body, res.status]).toEqual([body, status]);
      expect(JSON.stringify(res.body.error)).toContain(word);
    }
    const huge = await stand.call("POST", EVENTS, "field", { event: event("g", "comment", { text: "x".repeat(300_000) }) });
    expect(huge.status).toBe(413);
    expect((await stand.call("GET", EVENTS, "field")).body.records).toEqual([]);
  });

  it("accepts the player placeholder project_id", async () => {
    const res = await stand.call("POST", EVENTS, "field", { event: event("p", "comment", { project_id: "cut_demo" }) });
    expect(res.status).toBe(201);
  });
});
