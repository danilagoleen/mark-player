import { describe, expect, it } from "vitest";
import { exportToSidecar } from "../srtUtils";
import { buildPlaylistMarkersJson } from "./playlistMediaExports";
import { normalizeImportedMarker } from "./markersJson";
import {
  MOMENT_FIELD_NAMES,
  PLACEHOLDER_PROJECT_ID,
  momentFieldsOf,
  pickMomentFields,
} from "./momentFields";
import APP_SOURCE from "../App.tsx?raw";
import MARKERS_JSON_SOURCE from "./markersJson.ts?raw";

// Шаг 2 программы «общий контракт» (tb_1798301940_26771_2): маркер плеера умеет
// НЕСТИ необязательные поля контракта (docs/MOMENT_EVENT_CONTRACT.md): contract,
// project_id, asset_id, source, fps, user_id, role, station. Плеер их не придумывает:
// что пришло из файла, то и уезжает дальше; чего нет, того в файле нет (старые
// экспорты остаются теми же байт-в-байт).

const FIELDS = {
  contract: "vetka.cut.moment_event/1",
  project_id: "proj_demo_1",
  asset_id: "asset_demo_7",
  source: "camera_a",
  fps: 25,
  user_id: "u_demo_1",
  role: "editor",
  station: "edit_bay_1",
};

function storedMarker(extra: Record<string, unknown> = {}) {
  return {
    marker_id: "marker_demo_1",
    schema_version: "cut_time_marker_v1",
    project_id: PLACEHOLDER_PROJECT_ID,
    timeline_id: "main",
    media_path: "/media/demo/a.mp4",
    content_hash: null,
    kind: "comment",
    start_sec: 1,
    end_sec: 2,
    anchor_sec: 1.5,
    score: 0.6,
    label: "Comment",
    text: "demo",
    author: "reviewer_a",
    context_slice: null,
    cam_payload: null,
    chat_thread_id: null,
    comment_thread_id: null,
    source_engine: "player_lab",
    created_at: "2026-01-01T10:00:00.000Z",
    updated_at: "2026-01-01T10:00:00.000Z",
    ...extra,
  };
}

const OLD_SIDECAR_KEYS = [
  "marker_id", "kind", "start_sec", "end_sec", "anchor_sec", "label", "text",
  "author", "reply_to", "created_at", "question_id",
];

describe("momentFields: список полей совпадает с контрактом", () => {
  it("восемь имён, в порядке контракта", () => {
    expect([...MOMENT_FIELD_NAMES]).toEqual([
      "contract", "project_id", "asset_id", "source", "fps", "user_id", "role", "station",
    ]);
  });

  it("заглушка project_id в хранимом маркере называется cut_demo", () => {
    expect(PLACEHOLDER_PROJECT_ID).toBe("cut_demo");
  });
});

describe("pickMomentFields: берёт только годное, ничего не выдумывает", () => {
  it("полный набор проходит как есть", () => {
    expect(pickMomentFields({ ...FIELDS, kind: "comment", text: "x" })).toEqual(FIELDS);
  });

  it("порядок ключей фиксирован (вывод детерминирован)", () => {
    const shuffled = { station: "s", role: "r", fps: 30, source: "c", contract: "k" };
    expect(Object.keys(pickMomentFields(shuffled))).toEqual(["contract", "source", "fps", "role", "station"]);
  });

  it("не объект и пустой объект дают пустой результат", () => {
    expect(pickMomentFields(null)).toEqual({});
    expect(pickMomentFields("x")).toEqual({});
    expect(pickMomentFields([FIELDS])).toEqual({});
    expect(pickMomentFields({})).toEqual({});
  });

  it("строки: пробелы срезаются, пустые, не-строки и слишком длинные отбрасываются", () => {
    expect(pickMomentFields({ asset_id: "  a1  " })).toEqual({ asset_id: "a1" });
    expect(pickMomentFields({ asset_id: "   ", role: "", source: 5, user_id: null, station: {} })).toEqual({});
    expect(pickMomentFields({ asset_id: "x".repeat(257) })).toEqual({});
    expect(pickMomentFields({ asset_id: "x".repeat(256) })).toEqual({ asset_id: "x".repeat(256) });
  });

  it("fps: число больше нуля; число-строка приводится; нуль, минус, NaN, булево и мусор нет", () => {
    expect(pickMomentFields({ fps: 29.97 })).toEqual({ fps: 29.97 });
    expect(pickMomentFields({ fps: "25" })).toEqual({ fps: 25 });
    for (const bad of [0, -25, Number.NaN, Infinity, true, false, "", "abc", null, [25]]) {
      expect(pickMomentFields({ fps: bad })).toEqual({});
    }
  });

  it("лишние поля маркера (внутренние, чужие) не просачиваются", () => {
    const got = pickMomentFields({ ...FIELDS, score: 0.6, source_engine: "player_lab", media_path: "/media/demo/a.mp4" });
    expect(Object.keys(got).sort()).toEqual([...MOMENT_FIELD_NAMES].sort());
  });
});

describe("momentFieldsOf: что маркер плеера пишет наружу", () => {
  it("заглушка cut_demo наружу не уходит, настоящий project_id уходит", () => {
    expect(momentFieldsOf(storedMarker())).toEqual({});
    expect(momentFieldsOf(storedMarker({ project_id: "proj_demo_1" }))).toEqual({ project_id: "proj_demo_1" });
    expect(momentFieldsOf(storedMarker({ project_id: " cut_demo " }))).toEqual({});
  });

  it("новые поля маркера уходят, остальное нет", () => {
    expect(momentFieldsOf(storedMarker(FIELDS))).toEqual(FIELDS);
  });
});

describe("старые экспорты остаются теми же (ничего не заполняется по умолчанию)", () => {
  it("sidecar: у маркера без новых полей ровно прежние 11 ключей", () => {
    const doc = JSON.parse(exportToSidecar([storedMarker()], [], "/media/demo/a.mp4", null));
    expect(Object.keys(doc.markers[0])).toEqual(OLD_SIDECAR_KEYS);
  });

  it("плейлист-экспорт: у маркера без новых полей ровно прежние 10 ключей", () => {
    const doc = JSON.parse(
      buildPlaylistMarkersJson("demo", [{ file: "a.mp4", markers: [storedMarker()], provisional_events: [] }]),
    );
    expect(Object.keys(doc.files[0].markers[0])).toEqual(OLD_SIDECAR_KEYS.filter((k) => k !== "question_id"));
  });

  it("импорт: запись без новых полей не получает ключа moment", () => {
    const norm = normalizeImportedMarker({ kind: "comment", text: "x", anchor_sec: 3 });
    expect(norm).not.toBeNull();
    expect("moment" in (norm as object)).toBe(false);
  });
});

describe("круг: маркер с новыми полями → экспорт → импорт → те же поля", () => {
  it("sidecar .sos.json", () => {
    const doc = JSON.parse(exportToSidecar([storedMarker(FIELDS)], [], "/media/demo/a.mp4", null));
    expect(Object.keys(doc.markers[0])).toEqual([...OLD_SIDECAR_KEYS, ...MOMENT_FIELD_NAMES]);
    const back = normalizeImportedMarker(doc.markers[0]);
    expect(back?.moment).toEqual(FIELDS);
  });

  it("плейлист-экспорт", () => {
    const doc = JSON.parse(
      buildPlaylistMarkersJson("demo", [
        { file: "a.mp4", markers: [storedMarker(FIELDS)], provisional_events: [] },
      ]),
    );
    const back = normalizeImportedMarker(doc.files[0].markers[0]);
    expect(back?.moment).toEqual(FIELDS);
  });

  it("частичный набор: уходит и приходит ровно то, что было", () => {
    const part = { asset_id: "asset_demo_7", role: "agent" };
    const doc = JSON.parse(exportToSidecar([storedMarker(part)], [], "/media/demo/a.mp4", null));
    expect(Object.keys(doc.markers[0])).toEqual([...OLD_SIDECAR_KEYS, "asset_id", "role"]);
    expect(normalizeImportedMarker(doc.markers[0])?.moment).toEqual(part);
  });

  it("повторный круг даёт тот же результат (идемпотентно)", () => {
    const first = JSON.parse(exportToSidecar([storedMarker(FIELDS)], [], "/media/demo/a.mp4", null)).markers[0];
    const imported = { ...storedMarker({ ...normalizeImportedMarker(first)?.moment }) };
    const second = JSON.parse(exportToSidecar([imported], [], "/media/demo/a.mp4", null)).markers[0];
    expect(second).toEqual(first);
  });
});

describe("импорт Markers JSON кладёт поля в маркер и не придумывает их (с шага 3 импорт живёт в markersJson.ts)", () => {
  const importBlock = (() => {
    const start = MARKERS_JSON_SOURCE.indexOf("normalizeImportedMarker(m)");
    return start >= 0 ? MARKERS_JSON_SOURCE.slice(start, start + 3600) : "";
  })();

  it("блок импорта найден", () => {
    expect(importBlock.length).toBeGreaterThan(0);
  });

  it("поля из файла кладутся после заглушки project_id (настоящий id перекрывает cut_demo)", () => {
    expect(/project_id: "cut_demo",[\s\S]*\.\.\.\(norm\.moment \?\? \{\}\)/.test(importBlock)).toBe(true);
  });

  it("экспорт плейлиста несёт поля маркера", () => {
    expect(/\.\.\.momentFieldsOf\(m\)/.test(APP_SOURCE)).toBe(true);
  });

  it("плеер сам не заполняет поля: нигде нет присвоения user_id/role/station/asset_id/source", () => {
    const writes = APP_SOURCE.match(/\b(user_id|asset_id|station)\s*:\s*["'`]/g) ?? [];
    expect(writes).toEqual([]);
    expect(/\brole\s*:\s*["'`](field|producer|editor|agent|client)["'`]/.test(APP_SOURCE)).toBe(false);
  });
});
