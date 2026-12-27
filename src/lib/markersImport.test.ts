import { describe, expect, it } from "vitest";
import appSource from "../App.tsx?raw";
import {
  confirmImportVideo,
  decideMarkersImportTarget,
  readSidecarBinding,
  singlePlaylistMediaPath,
} from "./markersImport";

// tb_1791854416_63972_5: импорт везёт видео — решения чистого модуля.
describe("readSidecarBinding", () => {
  it("SOS-верх: media_path + content_hash", () => {
    expect(readSidecarBinding({ media_path: "/v/a.mp4", content_hash: "ch1:x", markers: [] })).toEqual({
      mediaPath: "/v/a.mp4",
      contentHash: "ch1:x",
    });
  });

  it("голый массив и мусор — без привязки", () => {
    expect(readSidecarBinding([{ kind: "favorite" }])).toEqual({ mediaPath: null, contentHash: null });
    expect(readSidecarBinding(null)).toEqual({ mediaPath: null, contentHash: null });
    expect(readSidecarBinding({ media_path: "  ", content_hash: 42 })).toEqual({ mediaPath: null, contentHash: null });
  });
});

describe("singlePlaylistMediaPath", () => {
  it("25 записей на один mp4 (капча Беты) — этот путь", () => {
    const entries = Array.from({ length: 25 }, (_, i) => ({ path: "/v/c.mp4", question_id: `cal-${i}` }));
    expect(singlePlaylistMediaPath(entries)).toBe("/v/c.mp4");
  });

  it("разные пути — не гадаем", () => {
    expect(singlePlaylistMediaPath([{ path: "/v/a.mp4" }, { path: "/v/b.mp4" }])).toBeNull();
  });

  it("пусто/без путей — null", () => {
    expect(singlePlaylistMediaPath([])).toBeNull();
    expect(singlePlaylistMediaPath([{ name: "x" }])).toBeNull();
    expect(singlePlaylistMediaPath(null)).toBeNull();
  });
});

describe("decideMarkersImportTarget", () => {
  it("привязка + Tauri + видео нет — открыть", () => {
    expect(decideMarkersImportTarget({ mediaPath: "/v/a.mp4", contentHash: null }, null, true)).toEqual({
      mode: "open",
      path: "/v/a.mp4",
    });
  });

  it("привязка + Tauri + открыто другое — открыть (кейс оператора)", () => {
    expect(decideMarkersImportTarget({ mediaPath: "/v/a.mp4", contentHash: null }, "/v/b.mp4", true)).toEqual({
      mode: "open",
      path: "/v/a.mp4",
    });
  });

  it("привязка + Tauri + оно же открыто — цеплять", () => {
    expect(
      decideMarkersImportTarget({ mediaPath: "/v/a.mp4", contentHash: null }, "/v/a.mp4", true),
    ).toEqual({ mode: "attach" });
  });

  it("голый массив + есть видео — цеплять на текущее (редкий кейс цел)", () => {
    expect(decideMarkersImportTarget({ mediaPath: null, contentHash: null }, "/v/b.mp4", true)).toEqual({
      mode: "attach",
    });
  });

  it("голый массив + нет видео — честный need-video", () => {
    expect(decideMarkersImportTarget({ mediaPath: null, contentHash: null }, null, true)).toEqual({
      mode: "need-video",
    });
  });

  it("веб (файлы не открыть): привязка не открывает — цеплять/need-video", () => {
    expect(decideMarkersImportTarget({ mediaPath: "/v/a.mp4", contentHash: null }, "/v/b.mp4", false)).toEqual({
      mode: "attach",
    });
    expect(decideMarkersImportTarget({ mediaPath: "/v/a.mp4", contentHash: null }, null, false)).toEqual({
      mode: "need-video",
    });
  });
});

// tb_1798362940_16586_2: маркеры не должны лечь на прежнее видео, когда видео файла не открылось.
describe("confirmImportVideo", () => {
  const noSleep = async () => {};
  const readable = async () => "ch1:new";

  it("отказ формата — ошибка с причиной, файл не читаем", async () => {
    let read = 0;
    const out = await confirmImportVideo({
      opened: { ok: false, reason: "mkv is not playable" },
      readHash: async () => { read += 1; return "ch1:x"; },
      currentKey: () => "asset://old",
      sleep: noSleep,
    });
    expect(out).toEqual({ ok: false, reason: "mkv is not playable" });
    expect(read).toBe(0);
  });

  it("файл не читается (нет на диске) — ошибка, хотя плеер переключился", async () => {
    const out = await confirmImportVideo({
      opened: { ok: true, mediaKey: "asset://new" },
      readHash: async () => null,
      currentKey: () => "asset://new",
      sleep: noSleep,
    });
    expect(out.ok).toBe(false);
  });

  it("реф обновился поздно — ждём и берём путь и хеш открытого", async () => {
    let polls = 0;
    const out = await confirmImportVideo({
      opened: { ok: true, mediaKey: "asset://new" },
      readHash: readable,
      currentKey: () => (++polls > 3 ? "asset://new" : "asset://old"),
      sleep: noSleep,
    });
    expect(out).toEqual({ ok: true, media: "asset://new", hash: "ch1:new" });
    expect(polls).toBe(4);
  });

  it("плеер так и не переключился — ошибка после ограниченного ожидания", async () => {
    let slept = 0;
    const out = await confirmImportVideo({
      opened: { ok: true, mediaKey: "asset://new" },
      readHash: readable,
      currentKey: () => "asset://old",
      sleep: async (ms) => { slept += ms; },
      timeoutMs: 200,
    });
    expect(out.ok).toBe(false);
    expect(slept).toBeGreaterThan(0);
    expect(slept).toBeLessThanOrEqual(200);
  });

  it("обычное успешное открытие — без ожидания", async () => {
    let slept = 0;
    const out = await confirmImportVideo({
      opened: { ok: true, mediaKey: "asset://new" },
      readHash: readable,
      currentKey: () => "asset://new",
      sleep: async () => { slept += 1; },
    });
    expect(out).toEqual({ ok: true, media: "asset://new", hash: "ch1:new" });
    expect(slept).toBe(0);
  });
});

describe("App проводит импорт через подтверждение видео", () => {
  it("меню и глагол: confirmImportVideo, статус open_failed, ошибка в ack", () => {
    expect(/confirmImportVideo\(/.test(appSource)).toBe(true);
    expect(/status:\s*"open_failed"/.test(appSource)).toBe(true);
    expect(/out\.status === "open_failed"[\s\S]{0,120}AgentVerbError\("open_failed"/.test(appSource)).toBe(true);
    expect(/out\.status === "open_failed"[\s\S]{0,120}setContextToast/.test(appSource)).toBe(true);
  });

  it("handleOpenPath говорит, открылось ли", () => {
    expect(/async function handleOpenPath\([^\n]*\): Promise<OpenMediaResult>/.test(appSource)).toBe(true);
  });
});
