import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ROUTES } from "../src/app.ts";
import { readJson, startStand, type Stand } from "./helpers.ts";

let stand: Stand;
beforeEach(async () => {
  stand = await startStand();
});
afterEach(async () => {
  await stand.destroy();
});

describe("OpenAPI", () => {
  it("describes exactly the routes the server has", async () => {
    const doc = readJson("../openapi.json");
    const described = Object.entries(doc.paths as Record<string, object>)
      .flatMap(([path, item]) => Object.keys(item).filter((k) => k !== "parameters").map((m) => `${m.toUpperCase()} ${path}`))
      .sort();
    expect(ROUTES.length).toBeGreaterThan(0);
    expect(described).toEqual(ROUTES.map((r) => `${r.method} ${r.path}`).sort());
    expect((await stand.call("GET", "/openapi.json")).body).toEqual(doc);
  });

  it("answers the health check without a token", async () => {
    const res = await stand.call("GET", "/health");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: "ok", records: 0 });
  });
});
