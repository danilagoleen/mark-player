import { describe, expect, it } from "vitest";
import Ajv2020 from "ajv/dist/2020";
import { exportToSidecar } from "../srtUtils";
import { buildPlaylistMarkersJson } from "./playlistMediaExports";
import { buildAnswersDocument, type AnswerRecord } from "./questionPlaylist";
import { buildReplyMarkerFull } from "./markerReply";
import { MOMENT_FIELD_NAMES } from "./momentFields";

// tb_1798301881_26771_1: контракт «событие момента» v1.
// Один открытый контракт для плеера, сервера, монтажки (TXT, SRT, EDL, XML) и
// агента (question_playlist). Здесь нет правок плеера: проверяются документ,
// JSON Schema и фикстуры. Главное правило теста: фикстуры не придуманы, а равны
// тому, что пишут НАСТОЯЩИЕ писатели плеера (exportToSidecar, buildPlaylistMarkersJson,
// buildAnswersDocument, buildReplyMarkerFull). Если писатель изменится, тест
// покажет, что контракт разошёлся с форматом.
//
// Файлы читаем глобом ?raw: пока файла нет, это пустая строка, а не ошибка
// загрузки, поэтому красный прогон падает утверждением.

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
type Obj = { [key: string]: Json };

const rawFiles = import.meta.glob(
  [
    "../../docs/MOMENT_EVENT_CONTRACT.md",
    "../../docs/schemas/moment_event.v1.schema.json",
    "../../docs/schemas/fixtures/*.json",
  ],
  { query: "?raw", import: "default", eager: true },
) as Record<string, string>;

function raw(rel: string): string {
  return rawFiles[`../../${rel}`] ?? "";
}

const DOC = raw("docs/MOMENT_EVENT_CONTRACT.md");
const SCHEMA_RAW = raw("docs/schemas/moment_event.v1.schema.json");
const FIXTURE_DIR = "docs/schemas/fixtures/";

function isObj(v: unknown): v is Obj {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function parseOrEmpty(text: string): unknown {
  return text ? JSON.parse(text) : null;
}

const parsedSchema = parseOrEmpty(SCHEMA_RAW);
const schema: Obj = isObj(parsedSchema) ? parsedSchema : {};

function fixture(name: string): unknown {
  return parseOrEmpty(raw(`${FIXTURE_DIR}${name}`));
}

const FIXTURE_NAMES = [
  "real_sidecar_sos_0_3.json",
  "real_playlist_markers_1.json",
  "real_stored_markers.json",
  "real_markers_short_array.json",
  "real_answers_v2.json",
  "route_reviewer_editor.json",
  "route_show_star_path.json",
  "negative_no_id.json",
  "negative_end_before_start.json",
  "negative_unknown_kind.json",
] as const;

const CONTRACT_ID = "vetka.cut.moment_event/1";
const NEW_OPTIONAL_FIELDS = ["contract", "project_id", "asset_id", "source", "fps", "user_id", "role", "station"];
const REAL_KINDS = ["favorite", "negative", "in", "out", "comment", "chat"];
const NEW_KINDS = ["approve", "return"];

// ---------------------------------------------------------------------------
// Малый проверяющий узкого подмножества JSON Schema (ajv в репозитории нет, сети
// для установки нет). Он ОТКАЗЫВАЕТСЯ от схемы с неизвестным ключевым словом,
// а не молча его пропускает: иначе ограничение в схеме могло бы ничего не значить.
// Подмножество: $ref на $defs, type, const, enum, pattern, minLength, minimum,
// exclusiveMinimum, required, properties, additionalProperties(false), items,
// anyOf, oneOf, allOf. Всё остальное из списка аннотаций игнорируется осознанно.
// ---------------------------------------------------------------------------
const SUPPORTED = new Set([
  "$ref", "type", "const", "enum", "pattern", "minLength", "minimum", "exclusiveMinimum",
  "required", "properties", "additionalProperties", "items", "anyOf", "oneOf", "allOf",
]);
const ANNOTATIONS = new Set([
  "$schema", "$id", "$comment", "$defs", "title", "description", "examples", "default",
  "x-semantic-rules", "x-contract",
]);

function typeIs(name: string, value: unknown): boolean {
  switch (name) {
    case "string": return typeof value === "string";
    case "number": return typeof value === "number" && Number.isFinite(value);
    case "integer": return typeof value === "number" && Number.isInteger(value);
    case "boolean": return typeof value === "boolean";
    case "null": return value === null;
    case "object": return isObj(value);
    case "array": return Array.isArray(value);
    default: return false;
  }
}

function same(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function validateWith(sch: Obj, value: unknown, at = "$"): string[] {
  const errs: string[] = [];
  for (const key of Object.keys(sch)) {
    if (!SUPPORTED.has(key) && !ANNOTATIONS.has(key)) errs.push(`${at}: checker does not support keyword "${key}"`);
  }
  if (typeof sch.$ref === "string") {
    const m = /^#\/\$defs\/([A-Za-z0-9_]+)$/.exec(sch.$ref);
    const defs = isObj(schema.$defs) ? schema.$defs : {};
    const target = m ? defs[m[1]] : undefined;
    if (isObj(target)) errs.push(...validateWith(target, value, at));
    else errs.push(`${at}: unresolved $ref ${sch.$ref}`);
  }
  if (sch.type !== undefined) {
    const types = Array.isArray(sch.type) ? sch.type : [sch.type];
    if (!types.some((t) => typeof t === "string" && typeIs(t, value))) {
      errs.push(`${at}: expected type ${JSON.stringify(sch.type)}`);
    }
  }
  if ("const" in sch && !same(sch.const, value)) errs.push(`${at}: expected const ${JSON.stringify(sch.const)}`);
  if (Array.isArray(sch.enum) && !sch.enum.some((x) => same(x, value))) {
    errs.push(`${at}: value ${JSON.stringify(value)} is not in the enum`);
  }
  if (typeof value === "string") {
    if (typeof sch.pattern === "string" && !new RegExp(sch.pattern).test(value)) {
      errs.push(`${at}: does not match pattern ${sch.pattern}`);
    }
    if (typeof sch.minLength === "number" && value.length < sch.minLength) errs.push(`${at}: shorter than ${sch.minLength}`);
  }
  if (typeof value === "number") {
    if (typeof sch.minimum === "number" && value < sch.minimum) errs.push(`${at}: below minimum ${sch.minimum}`);
    if (typeof sch.exclusiveMinimum === "number" && value <= sch.exclusiveMinimum) {
      errs.push(`${at}: not above ${sch.exclusiveMinimum}`);
    }
  }
  if (isObj(value)) {
    if (Array.isArray(sch.required)) {
      for (const k of sch.required) if (typeof k === "string" && !(k in value)) errs.push(`${at}: missing required "${k}"`);
    }
    const props = isObj(sch.properties) ? sch.properties : {};
    for (const [k, sub] of Object.entries(props)) {
      if (k in value && isObj(sub)) errs.push(...validateWith(sub, value[k], `${at}.${k}`));
    }
    if (sch.additionalProperties === false) {
      for (const k of Object.keys(value)) if (!(k in props)) errs.push(`${at}: extra property "${k}"`);
    }
  }
  if (Array.isArray(value) && isObj(sch.items)) {
    value.forEach((item, i) => errs.push(...validateWith(sch.items as Obj, item, `${at}[${i}]`)));
  }
  if (Array.isArray(sch.allOf)) {
    for (const sub of sch.allOf) if (isObj(sub)) errs.push(...validateWith(sub, value, at));
  }
  if (Array.isArray(sch.anyOf)) {
    const ok = sch.anyOf.some((sub) => isObj(sub) && validateWith(sub, value, at).length === 0);
    if (!ok) errs.push(`${at}: matches none of anyOf`);
  }
  if (Array.isArray(sch.oneOf)) {
    const hits = sch.oneOf.filter((sub) => isObj(sub) && validateWith(sub, value, at).length === 0).length;
    if (hits !== 1) errs.push(`${at}: matches ${hits} of oneOf, expected exactly 1`);
  }
  return errs;
}

/** Правила между полями: JSON Schema draft 2020-12 их не выражает, поэтому они в контракте отдельно (R1, R2). */
function semanticErrors(ev: Obj): string[] {
  const errs: string[] = [];
  if (typeof ev.start_sec === "number" && typeof ev.end_sec === "number" && ev.end_sec < ev.start_sec) {
    errs.push("R1: end_sec is before start_sec");
  }
  if (typeof ev.reply_to === "string" && ev.reply_to !== "" && ev.reply_to === ev.marker_id) {
    errs.push("R2: reply_to points at the event itself");
  }
  return errs;
}

function eventErrors(ev: unknown): string[] {
  return [...validateWith(schema, ev), ...(isObj(ev) ? semanticErrors(ev) : [])];
}

function answerErrors(rec: unknown): string[] {
  return validateWith({ $ref: "#/$defs/answer_record" }, rec);
}

function eventsOf(value: unknown): Obj[] {
  return Array.isArray(value) ? value.filter(isObj) : [];
}

// ---------------------------------------------------------------------------

describe("схема события момента: файл и устройство", () => {
  it("файл схемы на месте, draft 2020-12, версия контракта лежит в поле", () => {
    expect(SCHEMA_RAW.length).toBeGreaterThan(0);
    expect(schema.$schema).toBe("https://json-schema.org/draft/2020-12/schema");
    expect(typeof schema.$id).toBe("string");
    const props = isObj(schema.properties) ? schema.properties : {};
    const contract = props.contract;
    expect(isObj(contract) && contract.const).toBe(CONTRACT_ID);
  });

  it("обязательны только id события и его вид; все новые поля необязательные", () => {
    expect(schema.required).toEqual(["marker_id", "kind"]);
    const props = isObj(schema.properties) ? schema.properties : {};
    for (const field of NEW_OPTIONAL_FIELDS) expect(field in props).toBe(true);
    const required = Array.isArray(schema.required) ? schema.required : [];
    for (const field of NEW_OPTIONAL_FIELDS) expect(required.includes(field)).toBe(false);
  });

  it("лишние поля разрешены: additionalProperties не запрещены", () => {
    expect(SCHEMA_RAW.length).toBeGreaterThan(0);
    expect(schema.additionalProperties).not.toBe(false);
    const withExtra = { marker_id: "m1", kind: "comment", anchor_sec: 1, some_future_field: { a: 1 } };
    expect(eventErrors(withExtra)).toEqual([]);
  });

  it("виды: шесть настоящих видов плеера и два новых вердикта; reply видом не является", () => {
    const props = isObj(schema.properties) ? schema.properties : {};
    const kind = props.kind;
    const kinds = isObj(kind) && Array.isArray(kind.enum) ? kind.enum : [];
    expect([...kinds].sort()).toEqual([...REAL_KINDS, ...NEW_KINDS].sort());
    expect(kinds.includes("reply")).toBe(false);
  });

  it("проверяющий не молчит: незнакомое ключевое слово и неверный тип дают ошибку", () => {
    expect(validateWith({ frobnicate: 1 }, {}).length).toBeGreaterThan(0);
    expect(validateWith({ type: "string" }, 5).length).toBeGreaterThan(0);
    expect(validateWith({ type: "string" }, "x")).toEqual([]);
  });

  it("минимальное событие и событие со всеми новыми полями проходят", () => {
    // пустая схема принимает всё: без файла схемы этот тест не имеет права быть зелёным
    expect(SCHEMA_RAW.length).toBeGreaterThan(0);
    expect(eventErrors({ marker_id: "m1", kind: "comment", anchor_sec: 12.5 })).toEqual([]);
    expect(eventErrors({ marker_id: "m2", kind: "approve", start_sec: 1, end_sec: 2 })).toEqual([]);
    const full = {
      contract: CONTRACT_ID,
      marker_id: "m3",
      kind: "return",
      reply_to: "m2",
      project_id: "demo_show",
      asset_id: "asset_0007",
      source: "camera_a",
      media_path: "/media/demo/clip_a.mov",
      content_hash: `ch1:${"0123456789abcdef".repeat(4)}`,
      start_sec: 10,
      end_sec: 12,
      anchor_sec: 11,
      fps: 25,
      author: "producer_c",
      user_id: "u_demo_3",
      role: "producer",
      station: "edit_bay_2",
      text: "shorter",
      created_at: "2026-12-01T10:00:00.000Z",
    };
    expect(eventErrors(full)).toEqual([]);
  });

  it("узкие места схемы: fps не нуль, версия контракта не чужая, хеш не мусор, время не строка", () => {
    const base = { marker_id: "m1", kind: "comment", anchor_sec: 1 };
    expect(eventErrors({ ...base, fps: 0 }).length).toBeGreaterThan(0);
    expect(eventErrors({ ...base, contract: "other/9" }).length).toBeGreaterThan(0);
    expect(eventErrors({ ...base, content_hash: "not-a-hash" }).length).toBeGreaterThan(0);
    expect(eventErrors({ ...base, content_hash: null })).toEqual([]);
    expect(eventErrors({ ...base, anchor_sec: "12" }).length).toBeGreaterThan(0);
    expect(eventErrors({ ...base, marker_id: "" }).length).toBeGreaterThan(0);
  });

  it("каждое событие должно иметь хоть какую-то точку времени", () => {
    expect(eventErrors({ marker_id: "m1", kind: "comment" }).length).toBeGreaterThan(0);
    expect(eventErrors({ marker_id: "m1", kind: "comment", start_sec: 3 })).toEqual([]);
  });
});

describe("фикстуры: все файлы на месте", () => {
  for (const name of FIXTURE_NAMES) {
    it(`${name} существует и читается как JSON`, () => {
      const text = raw(`${FIXTURE_DIR}${name}`);
      expect(text.length).toBeGreaterThan(0);
      expect(() => JSON.parse(text)).not.toThrow();
    });
  }
});

describe("реальные выгрузки плеера входят в схему как подмножество", () => {
  it("sidecar .sos.json 0.3: фикстура равна тому, что пишет exportToSidecar, и каждое событие проходит", () => {
    const doc = fixture("real_sidecar_sos_0_3.json") as Obj;
    expect(isObj(doc)).toBe(true);
    expect(doc.sos_version).toBe("0.3");
    const written = JSON.parse(
      exportToSidecar(
        doc.markers as unknown as Parameters<typeof exportToSidecar>[0],
        doc.provisional_events as unknown as Parameters<typeof exportToSidecar>[1],
        doc.media_path as string,
        doc.content_hash as string | null,
      ),
    ) as Obj;
    written.generated_at = doc.generated_at;
    expect(doc).toEqual(written);
    const events = eventsOf(doc.markers);
    expect(events.length).toBeGreaterThanOrEqual(4);
    for (const ev of events) expect(eventErrors(ev)).toEqual([]);
    // привязка к видео лежит наверху файла: media_path и content_hash
    expect(typeof doc.media_path).toBe("string");
    expect(typeof doc.content_hash).toBe("string");
    // есть и ответ (reply_to), и маркер вопроса (question_id)
    expect(events.some((e) => typeof e.reply_to === "string" && e.reply_to !== "")).toBe(true);
    expect(events.some((e) => typeof e.question_id === "string" && e.question_id !== "")).toBe(true);
  });

  it("playlist markers 1: фикстура равна тому, что пишет buildPlaylistMarkersJson, и каждое событие проходит", () => {
    const doc = fixture("real_playlist_markers_1.json") as Obj;
    expect(isObj(doc)).toBe(true);
    expect(doc.playlist_markers_version).toBe("1");
    const written = JSON.parse(
      buildPlaylistMarkersJson(
        doc.playlist as string,
        doc.files as unknown as Parameters<typeof buildPlaylistMarkersJson>[1],
      ),
    ) as Obj;
    written.generated_at = doc.generated_at;
    expect(doc).toEqual(written);
    const files = Array.isArray(doc.files) ? doc.files.filter(isObj) : [];
    expect(files.length).toBeGreaterThanOrEqual(2);
    for (const f of files) for (const ev of eventsOf(f.markers)) expect(eventErrors(ev)).toEqual([]);
  });

  it("хранимые маркеры плеера: каждый проходит, ответ равен тому, что строит buildReplyMarkerFull", () => {
    const list = eventsOf(fixture("real_stored_markers.json"));
    expect(list.length).toBeGreaterThanOrEqual(3);
    for (const ev of list) expect(eventErrors(ev)).toEqual([]);
    const reply = list.find((e) => typeof e.reply_to === "string" && e.reply_to !== "");
    expect(reply).toBeDefined();
    const parent = list.find((e) => e.marker_id === reply?.reply_to);
    expect(parent).toBeDefined();
    const built = buildReplyMarkerFull({
      parent: parent as unknown as Parameters<typeof buildReplyMarkerFull>[0]["parent"],
      text: reply?.text as string,
      author: reply?.author as string,
      label: reply?.label as string,
      now: reply?.created_at as string,
      kind: reply?.kind as "comment" | "favorite" | "negative",
      playheadSec: reply?.anchor_sec as number,
    });
    expect({ ...built, marker_id: reply?.marker_id }).toEqual(reply);
  });

  it("короткий массив Markers JSON: записи без id событиями ещё не являются, с id проходят; time = anchor_sec", () => {
    const list = eventsOf(fixture("real_markers_short_array.json"));
    expect(list.length).toBeGreaterThanOrEqual(2);
    list.forEach((entry, i) => {
      expect(eventErrors(entry).length).toBeGreaterThan(0);
      const anchor = entry.anchor_sec ?? entry.time;
      const { time: _alias, ...rest } = entry;
      void _alias;
      expect(eventErrors({ ...rest, marker_id: `m_import_${i}`, anchor_sec: anchor })).toEqual([]);
    });
    // time — псевдоним только входа плеера: в событие он не входит
    expect(list.some((e) => "time" in e)).toBe(true);
    const props = isObj(schema.properties) ? schema.properties : {};
    expect("time" in props).toBe(false);
  });

  it("answers.json 2: фикстура равна тому, что пишет buildAnswersDocument; каждая запись проходит answer_record", () => {
    const doc = fixture("real_answers_v2.json") as Obj;
    expect(isObj(doc)).toBe(true);
    expect(doc.answers_version).toBe(2);
    const written = buildAnswersDocument(doc.answers as unknown as AnswerRecord[], {
      playlistId: doc.playlist_id as string,
      questionIds: doc.question_ids as string[],
      updatedAt: doc.updated_at as string,
    });
    expect(doc).toEqual(JSON.parse(JSON.stringify(written)));
    const records = eventsOf(doc.answers);
    expect(records.length).toBeGreaterThanOrEqual(3);
    for (const rec of records) expect(answerErrors(rec)).toEqual([]);
    // ответ карточки (без origin) и ответ из своего маркера оператора (с origin и marker_id)
    expect(records.some((r) => r.origin === undefined)).toBe(true);
    expect(records.some((r) => r.origin === "operator_marker" && typeof r.marker_id === "string")).toBe(true);
    // слова вердикта и вида маркера те же: answers.json это выжимка маркеров
    const props = isObj(schema.properties) ? schema.properties : {};
    const kind = props.kind;
    const kinds = isObj(kind) && Array.isArray(kind.enum) ? kind.enum : [];
    for (const rec of records) expect(kinds.includes(rec.verdict as string)).toBe(true);
  });

  it("answer_record отвергает мусор: нет вопроса, чужой вердикт", () => {
    expect(answerErrors({ verdict: "favorite", answered_at: "2026-12-01T10:00:00.000Z" }).length).toBeGreaterThan(0);
    expect(answerErrors({ question_id: "q1", verdict: "maybe", answered_at: "2026-12-01T10:00:00.000Z" }).length).toBeGreaterThan(0);
    expect(answerErrors({ question_id: "q1", verdict: "negative", answered_at: "2026-12-01T10:00:00.000Z" })).toEqual([]);
  });
});

describe("отрицательные фикстуры отвергаются", () => {
  it("нет id: отвергает схема", () => {
    const ev = fixture("negative_no_id.json");
    expect(isObj(ev)).toBe(true);
    expect(validateWith(schema, ev).length).toBeGreaterThan(0);
    expect(eventErrors(ev).some((e) => e.includes("marker_id"))).toBe(true);
  });

  it("неизвестный kind: отвергает схема", () => {
    const ev = fixture("negative_unknown_kind.json");
    expect(isObj(ev)).toBe(true);
    expect(validateWith(schema, ev).length).toBeGreaterThan(0);
  });

  it("end_sec меньше start_sec: схема это не выражает, отвергает правило R1", () => {
    const ev = fixture("negative_end_before_start.json");
    expect(isObj(ev)).toBe(true);
    expect(validateWith(schema, ev)).toEqual([]);
    expect(eventErrors(ev)).toContain("R1: end_sec is before start_sec");
  });

  it("ответ на самого себя отвергает правило R2", () => {
    expect(eventErrors({ marker_id: "m1", kind: "comment", anchor_sec: 1, reply_to: "m1" })).toContain(
      "R2: reply_to points at the event itself",
    );
  });
});

describe("два маршрута как последовательности событий", () => {
  function routeEvents(name: string): Obj[] {
    const doc = fixture(name);
    return isObj(doc) ? eventsOf(doc.events) : [];
  }

  function checkRoute(events: Obj[]): void {
    const seen = new Set<string>();
    let lastAt = "";
    for (const ev of events) {
      expect(eventErrors(ev)).toEqual([]);
      const id = ev.marker_id as string;
      expect(seen.has(id)).toBe(false);
      const parent = typeof ev.reply_to === "string" ? ev.reply_to : "";
      if (parent !== "") expect(seen.has(parent)).toBe(true);
      seen.add(id);
      const at = typeof ev.created_at === "string" ? ev.created_at : "";
      expect(at >= lastAt).toBe(true);
      lastAt = at;
    }
  }

  function collapsedRoles(events: Obj[]): string[] {
    const out: string[] = [];
    for (const ev of events) {
      const role = ev.role as string;
      if (out[out.length - 1] !== role) out.push(role);
    }
    return out;
  }

  it("рецензент → монтажёр (без агентов): комментарий, негатив, ответ, на правку, одобрено", () => {
    const events = routeEvents("route_reviewer_editor.json");
    expect(events.length).toBeGreaterThanOrEqual(5);
    checkRoute(events);
    const kinds = new Set(events.map((e) => e.kind));
    for (const k of ["comment", "negative", "approve", "return"]) expect(kinds.has(k)).toBe(true);
    expect(events.some((e) => typeof e.reply_to === "string" && e.reply_to !== "")).toBe(true);
    expect(collapsedRoles(events).every((r) => r === "client" || r === "editor")).toBe(true);
    expect(events.some((e) => String(e.author).startsWith("agent:"))).toBe(false);
  });

  it("шоу: поле → агенты → монтажёр → продюсер → монтажёр", () => {
    const events = routeEvents("route_show_star_path.json");
    expect(events.length).toBeGreaterThanOrEqual(6);
    checkRoute(events);
    expect(collapsedRoles(events)).toEqual(["field", "agent", "editor", "producer", "editor"]);
    expect(events[0].kind).toBe("favorite");
    const agents = events.filter((e) => e.role === "agent");
    expect(agents.length).toBeGreaterThanOrEqual(2);
    expect(agents.every((e) => String(e.author).startsWith("agent:"))).toBe(true);
    expect(events.some((e) => e.kind === "return")).toBe(true);
  });
});

describe("документ контракта", () => {
  it("документ на месте и называет каждое поле схемы", () => {
    expect(DOC.length).toBeGreaterThan(0);
    const props = isObj(schema.properties) ? Object.keys(schema.properties) : [];
    expect(props.length).toBeGreaterThan(10);
    for (const name of props) expect(DOC.includes(`\`${name}\``)).toBe(true);
  });

  it("документ называет все виды, оба вердикта и правила между полями", () => {
    expect(DOC.length).toBeGreaterThan(0);
    for (const k of [...REAL_KINDS, ...NEW_KINDS]) expect(DOC.includes(`\`${k}\``)).toBe(true);
    const rules = Array.isArray(schema["x-semantic-rules"]) ? schema["x-semantic-rules"].filter(isObj) : [];
    expect(rules.map((r) => r.id)).toEqual(["R1", "R2"]);
    for (const r of rules) expect(DOC.includes(String(r.id))).toBe(true);
  });

  it("документ честно называет, чего нет: схема не выражает R1, EDL только ASCII, approve и return старый плеер читает как favorite", () => {
    expect(/draft 2020-12/.test(DOC)).toBe(true);
    expect(/EDL/.test(DOC) && /ASCII/.test(DOC)).toBe(true);
    expect(/favorite/.test(DOC) && /approve/.test(DOC) && /0\.26\./.test(DOC)).toBe(true);
    expect(/cut_demo/.test(DOC)).toBe(true);
  });

  it("пути в документе от корня плеера: префикса player_playground/ нет", () => {
    expect(DOC.length).toBeGreaterThan(0);
    expect(DOC.includes("player_playground/")).toBe(false);
    expect(DOC.includes("docs/schemas/moment_event.v1.schema.json")).toBe(true);
    expect(DOC.includes("docs/schemas/fixtures/")).toBe(true);
  });

  it("каждый путь docs/schemas/... из документа указывает на существующий файл", () => {
    const known = new Set(Object.keys(rawFiles).map((p) => p.replace("../../", "")));
    const mentioned = [...new Set(DOC.match(/docs\/schemas\/[A-Za-z0-9_./-]+\.json/g) ?? [])];
    expect(mentioned.length).toBeGreaterThan(0);
    for (const p of mentioned) expect(known.has(p)).toBe(true);
  });
});

describe("публичный клон: фикстуры синтетические", () => {
  const ALLOWED_PERSONS = new Set([
    "", "reviewer_a", "editor_b", "producer_c", "field_operator_a", "operator_demo",
    "agent:Check1", "agent:Check2", "agent:Demo",
  ]);
  const ALLOWED_DIGESTS = new Set(["0123456789abcdef".repeat(4), "fedcba9876543210".repeat(4)]);

  function walk(value: unknown, visit: (key: string, v: unknown) => void): void {
    if (Array.isArray(value)) value.forEach((x) => walk(x, visit));
    else if (isObj(value)) {
      for (const [k, v] of Object.entries(value)) {
        visit(k, v);
        walk(v, visit);
      }
    }
  }

  for (const name of FIXTURE_NAMES) {
    it(`${name}: пути только /media/demo/, хеши синтетические, люди из списка, адресов нет`, () => {
      const text = raw(`${FIXTURE_DIR}${name}`);
      expect(text.length).toBeGreaterThan(0);
      expect(/\/Users\/|\/Volumes\/|\/private\/|\/home\/|[A-Za-z]:\\/.test(text)).toBe(false);
      expect(/[A-Za-z0-9._-]+@[A-Za-z0-9-]+\.[A-Za-z]{2,}/.test(text)).toBe(false);
      walk(JSON.parse(text), (key, v) => {
        if (typeof v !== "string") return;
        if (["media_path", "file", "path"].includes(key) && v !== "") expect(v.startsWith("/media/demo/")).toBe(true);
        if (key === "content_hash" && v !== "") {
          expect(/^ch1:[0-9a-f]{64}$/.test(v)).toBe(true);
          expect(ALLOWED_DIGESTS.has(v.slice(4))).toBe(true);
        }
        if (["author", "confirmed_by", "user_id"].includes(key)) {
          expect(ALLOWED_PERSONS.has(v) || /^u_demo_\d+$/.test(v)).toBe(true);
        }
      });
    });
  }
});

// ---------------------------------------------------------------------------
// Шаг 2 (tb_1798301940_26771_2): ajv поставлен по слову оператора и работает вторым,
// независимым проверяющим рядом с маленьким своим: оба обязаны давать один вердикт
// на каждом событии каждой фикстуры. Плюс: плеер с новыми полями пишет события,
// которые проходят схему.

const NEW_FIELD_VALUES = {
  contract: "vetka.cut.moment_event/1",
  project_id: "proj_demo_1",
  asset_id: "asset_demo_7",
  source: "camera_a",
  fps: 25,
  user_id: "u_demo_1",
  role: "editor",
  station: "edit_bay_1",
};

function ajvChecker() {
  // strict, кроме strictRequired: ветки anyOf схемы требуют start_sec/anchor_sec, описанные выше по схеме.
  const ajv = new Ajv2020({ strict: true, strictRequired: false, allErrors: true });
  // Два поля схемы не проверка, а пометка для читателя (правила между полями живут в коде).
  ajv.addKeyword("x-semantic-rules");
  ajv.addKeyword("x-contract");
  ajv.addSchema(schema as object);
  const id = String(schema.$id);
  const event = ajv.getSchema(id);
  const answer = ajv.getSchema(`${id}#/$defs/answer_record`);
  return {
    ajv,
    event: (v: unknown) => (event ? event(v) : false),
    answer: (v: unknown) => (answer ? answer(v) : false),
    hasEvent: Boolean(event),
    hasAnswer: Boolean(answer),
  };
}

function allFixtureEvents(): { name: string; ev: unknown }[] {
  const out: { name: string; ev: unknown }[] = [];
  const sidecar = fixture("real_sidecar_sos_0_3.json");
  if (isObj(sidecar)) eventsOf(sidecar.markers).forEach((ev) => out.push({ name: "real_sidecar_sos_0_3.json", ev }));
  const playlist = fixture("real_playlist_markers_1.json");
  if (isObj(playlist) && Array.isArray(playlist.files)) {
    for (const f of playlist.files) if (isObj(f)) eventsOf(f.markers).forEach((ev) => out.push({ name: "real_playlist_markers_1.json", ev }));
  }
  eventsOf(fixture("real_stored_markers.json")).forEach((ev) => out.push({ name: "real_stored_markers.json", ev }));
  for (const route of ["route_reviewer_editor.json", "route_show_star_path.json"]) {
    const doc = fixture(route);
    if (isObj(doc)) eventsOf(doc.events).forEach((ev) => out.push({ name: route, ev }));
  }
  for (const neg of ["negative_no_id.json", "negative_end_before_start.json", "negative_unknown_kind.json"]) {
    out.push({ name: neg, ev: fixture(neg) });
  }
  return out;
}

describe("ajv: второй проверяющий схемы контракта", () => {
  it("схема компилируется строгим ajv 2020-12, события и запись ответа достаются по id", () => {
    const c = ajvChecker();
    expect(c.hasEvent).toBe(true);
    expect(c.hasAnswer).toBe(true);
  });

  it("на каждом событии каждой фикстуры ajv и маленький проверяющий дают один вердикт", () => {
    const c = ajvChecker();
    const all = allFixtureEvents();
    expect(all.length).toBeGreaterThanOrEqual(25);
    for (const { name, ev } of all) {
      const mini = validateWith(schema, ev).length === 0;
      expect({ name, ajv: c.event(ev) }).toEqual({ name, ajv: mini });
    }
  });

  it("настоящие события проходят, три отрицательные фикстуры отвергаются по схеме (конец раньше начала только по R1)", () => {
    const c = ajvChecker();
    for (const { name, ev } of allFixtureEvents()) {
      const mustFail = name === "negative_no_id.json" || name === "negative_unknown_kind.json";
      expect({ name, ok: c.event(ev) }).toEqual({ name, ok: !mustFail });
    }
  });

  it("новые поля с негодными значениями ajv отвергает", () => {
    const c = ajvChecker();
    const base = { marker_id: "m1", kind: "comment", anchor_sec: 1 };
    expect(c.event({ ...base, fps: 0 })).toBe(false);
    expect(c.event({ ...base, fps: "25" })).toBe(false);
    expect(c.event({ ...base, asset_id: "" })).toBe(false);
    expect(c.event({ ...base, contract: "other/9" })).toBe(false);
    expect(c.event({ ...base, ...NEW_FIELD_VALUES })).toBe(true);
  });
});

describe("плеер с новыми полями пишет события, которые проходят схему", () => {
  const stored = {
    marker_id: "marker_demo_f1",
    kind: "comment",
    start_sec: 1,
    end_sec: 2,
    anchor_sec: 1.5,
    label: "Comment",
    text: "demo",
    author: "reviewer_a",
    created_at: "2026-01-01T10:00:00.000Z",
    ...NEW_FIELD_VALUES,
  };

  it("sidecar: событие несёт все восемь полей и проходит схему обоими проверяющими", () => {
    const doc = JSON.parse(exportToSidecar([stored], [], "/media/demo/a.mp4", null)) as Obj;
    const ev = eventsOf(doc.markers)[0];
    for (const name of MOMENT_FIELD_NAMES) expect(ev[name]).toEqual((NEW_FIELD_VALUES as Record<string, Json>)[name]);
    expect(eventErrors(ev)).toEqual([]);
    expect(ajvChecker().event(ev)).toBe(true);
  });

  it("плейлист-экспорт: то же", () => {
    const doc = JSON.parse(
      buildPlaylistMarkersJson("demo", [{ file: "a.mp4", markers: [stored], provisional_events: [] }]),
    ) as Obj;
    const files = Array.isArray(doc.files) ? doc.files.filter(isObj) : [];
    const ev = eventsOf(files[0].markers)[0];
    expect(eventErrors(ev)).toEqual([]);
    expect(ajvChecker().event(ev)).toBe(true);
  });

  it("answers.json: запись с полями проходит answer_record, негодное поле отвергается", () => {
    const rec: AnswerRecord & Record<string, unknown> = {
      question_id: "q1",
      verdict: "favorite",
      answered_at: "2026-01-01T10:00:00.000Z",
      user_id: "u_demo_1",
      role: "client",
      station: "phone_1",
      fps: 25,
    };
    expect(answerErrors(rec)).toEqual([]);
    expect(ajvChecker().answer(rec)).toBe(true);
    const bad = { ...rec, fps: -1 };
    expect(answerErrors(bad).length).toBeGreaterThan(0);
    expect(ajvChecker().answer(bad)).toBe(false);
    const doc = buildAnswersDocument([rec], { playlistId: "p1", questionIds: ["q1"] });
    expect(doc.answers[0].role).toBe("client");
  });

  it("список полей кода равен списку новых полей схемы и документа", () => {
    const props = isObj(schema.properties) ? schema.properties : {};
    for (const name of MOMENT_FIELD_NAMES) {
      expect(Object.keys(props)).toContain(name);
      expect(DOC.includes(`\`${name}\``)).toBe(true);
    }
    expect(MOMENT_FIELD_NAMES.length).toBe(8);
  });

  it("документ говорит правду про ajv и про версию плеера", () => {
    expect(DOC.includes("ajv в репозитории нет")).toBe(false);
    expect(/ajv/.test(DOC)).toBe(true);
    expect(DOC.includes("Плеер 0.26.x новых полей не пишет")).toBe(false);
    expect(/0\.26\.24/.test(DOC)).toBe(true);
  });
});
