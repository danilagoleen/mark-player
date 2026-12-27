// A failed append (full disk, I/O error, failed flush) must not damage the journal, lose a
// confirmed record, or turn an error answer into a later "already stored".
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EVENTS, event, startStand, type Stand } from "./helpers.ts";

// Each switch breaks the next call of that kind once.
const fault = vi.hoisted(() => ({ write: null as null | number, flush: false, truncate: false }));

vi.mock("node:fs", async (importOriginal) => {
  const fs = await importOriginal<typeof import("node:fs")>();
  const broken = (code: string) => Object.assign(new Error(`${code}: injected`), { code });
  const mocked = {
    ...fs,
    writeFileSync(file: any, data: any, options?: any) {
      if (typeof file === "number" && fault.write !== null) {
        const bytes = fault.write;
        fault.write = null;
        fs.writeFileSync(file, Buffer.from(data).subarray(0, bytes));
        throw broken("ENOSPC");
      }
      return fs.writeFileSync(file, data, options);
    },
    fsyncSync(fd: number) {
      if (fault.flush) {
        fault.flush = false;
        throw broken("EIO");
      }
      return fs.fsyncSync(fd);
    },
    ftruncateSync(fd: number, length?: number) {
      if (fault.truncate) {
        fault.truncate = false;
        throw broken("EIO");
      }
      return fs.ftruncateSync(fd, length);
    },
  };
  return { ...mocked, default: mocked };
});

let stand: Stand;
beforeEach(async () => {
  Object.assign(fault, { write: null, flush: false, truncate: false });
  stand = await startStand();
});
afterEach(async () => {
  await stand.destroy();
});

const send = (id: string) => stand.call("POST", EVENTS, "field", { event: event(id) });
const file = () => readFileSync(stand.journalPath, "utf8");
const restart = async () => {
  await stand.stop();
  stand = await startStand({ dir: stand.dir });
};
const stored = async () => {
  const res = await stand.call("GET", EVENTS, "guest");
  return res.body.records.map((r: any) => [r.seq, r.event.marker_id]);
};

const FAILURES: [string, () => void][] = [
  ["the disk fills after part of the record", () => void (fault.write = 20)],
  ["the write fails before the first byte", () => void (fault.write = 0)],
  ["the whole record is written and the flush fails", () => void (fault.flush = true)],
];

describe.each(FAILURES)("append fails: %s", (_name, arm) => {
  it("answers with an error and leaves only confirmed records", async () => {
    await send("m1");
    const before = file();
    arm();
    const failed = await send("m2");
    expect(failed.status).toBe(503);
    expect(failed.body.error.code).toBe("journal_unavailable");
    expect(file()).toBe(before);
    expect(await stored()).toEqual([[1, "m1"]]);
  });

  it("takes the retry as one new record and survives a restart", async () => {
    await send("m1");
    arm();
    await send("m2");
    const retry = await send("m2");
    expect(retry.status).toBe(201);
    expect(retry.body).toMatchObject({ duplicate: false, record: { seq: 2 } });
    expect((await send("m3")).body.record.seq).toBe(3);
    await restart();
    expect(await stored()).toEqual([[1, "m1"], [2, "m2"], [3, "m3"]]);
  });

  it("survives a restart with no retry in between", async () => {
    await send("m1");
    arm();
    await send("m2");
    await restart();
    expect(await stored()).toEqual([[1, "m1"]]);
    expect((await send("m2")).body).toMatchObject({ duplicate: false, record: { seq: 2 } });
  });
});

describe("the failed record cannot be removed either", () => {
  it("refuses every further write until restart and says so in health; reading still works", async () => {
    await send("m1");
    fault.write = 20;
    fault.truncate = true;
    expect((await send("m2")).status).toBe(503);
    const after = file();
    for (const id of ["m2", "m3"]) expect((await send(id)).status).toBe(503);
    expect(file()).toBe(after);
    expect(await stored()).toEqual([[1, "m1"]]);
    const health = await stand.call("GET", "/health");
    expect(health.status).toBe(503);
    expect(health.body).toMatchObject({ status: "journal_unavailable", records: 1 });
  });

  it("drops the half-written record at restart and takes the retry", async () => {
    await send("m1");
    fault.write = 20;
    fault.truncate = true;
    await send("m2");
    await restart();
    expect((await stand.call("GET", "/health")).status).toBe(200);
    expect(await stored()).toEqual([[1, "m1"]]);
    expect((await send("m2")).body).toMatchObject({ duplicate: false, record: { seq: 2 } });
  });

  it("calls a fully written record stored only after flushing it at restart", async () => {
    await send("m1");
    fault.flush = true;
    fault.truncate = true;
    await send("m2");
    await stand.stop();
    fault.flush = true;
    await expect(startStand({ dir: stand.dir })).rejects.toThrow(/EIO/);
    stand = await startStand({ dir: stand.dir });
    expect((await send("m2")).body).toMatchObject({ duplicate: true, differs: false, record: { seq: 2 } });
    expect((await send("m3")).body.record.seq).toBe(3);
  });
});
