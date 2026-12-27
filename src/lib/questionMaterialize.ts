// tb_1791586270_32802_2: материализация плейлиста-вопроса в штатные маркеры.
// tb_1791654032_27281_1: кнопки больше нет — импорт вопрос-плейлиста сразу
// пишет штатные маркеры (in/out-пары режут клипы в XML, комменты едут
// с автором agent:<роль>). Чистый модуль без DOM/LS-зависимостей.
import type { QuestionBox, QuestionEntryFields, QuestionMarker } from "./questionPlaylist";
import { WHOLE_FILE_MARKER_SUFFIX, isQuestionPlaylist, normalizeQuestionEntry } from "./questionPlaylist";
import { pickMomentFields, type MomentFields } from "./momentFields";
import type { QuestionPlaylist } from "./questionPlaylist";
import type { Playlist } from "./playlist";
import { AGENT_AUTHOR_PREFIX } from "./commentAuthor";

// tb_1791754893_1275_4: label короткий (манифест §5.1: ≤80 — иначе имя
// маркера в Premiere обрезается на полуслове).
export const MATERIALIZED_LABEL_MAX = 80;

function clampLabel(raw: string): string {
  return raw.slice(0, MATERIALIZED_LABEL_MAX);
}

// Полная форма штатного маркера (зеркало PlayerTimeMarker из App.tsx /
// BareMarker из панелей: лишнего не требуем, недостающего не пишем).
export interface MaterializedMarker extends MomentFields {
  marker_id: string;
  // tb_1791809796_24701_1: вопрос хранит свой id полем — обратный разбор
  // санитизированного id не нужен (выжимка answersFromMarkers берёт отсюда).
  question_id: string;
  schema_version: "cut_time_marker_v1";
  project_id: string;
  timeline_id: string;
  media_path: string;
  content_hash: string | null;
  kind: "favorite" | "negative" | "in" | "out" | "comment" | "chat";
  start_sec: number;
  end_sec: number;
  anchor_sec: number;
  score: number;
  label: string;
  text: string;
  author: string;
  context_slice: null;
  cam_payload: null;
  chat_thread_id: null;
  comment_thread_id: null;
  source_engine: string;
  // tb_1791654032_27281_1: статуса нет — задачи живут в таскборде.
  // Старые файлы со status читаются как раньше (поле просто игнорируется).
  created_at: string;
  updated_at: string;
}

export interface MaterializeContext {
  /** media_path будущего маркера (asset-URL открытого файла). */
  mediaPath: string;
  /** Подпись: уже готовое "agent:<роль>" (см. agentAuthorFor). */
  author: string;
  now: string;
}

// id детерминированы, но дедуп — НЕ по голому id: один и тот же вопрос на
// ДРУГОМ видео — это новые маркеры, а не дубли (кейс оператора 13.10:
// новый плейлист поверх открытого с теми же question_id — всё резалось,
// видео уже новое — Markers пуст). Ключ дедупа — тройка id + media_path +
// anchor (сиблинги одного path+qid различаются якорем, см. markerDedupKey).
function sanitizeIdPart(raw: string): string {
  const clean = String(raw ?? "").trim().replace(/[^A-Za-z0-9_-]+/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "");
  return (clean || "q").slice(0, 48);
}

export function materializedMarkerId(questionId: string, suffix: string): string {
  return `${materializedMarkerPrefix(questionId)}${suffix}`;
}

/** Префикс id маркеров вопроса — им же ищем родителя ответа. */
export function materializedMarkerPrefix(questionId: string): string {
  return `qmat_${sanitizeIdPart(questionId)}_`;
}

function frac3(n: number): string {
  return n.toFixed(3);
}

// tb_1791754893_1275_4: регион текстом в маркер — XMEML/EDL/SRT везут только
// текст (полей под геометрию нет, честно): ` [region 0.310,0.220,0.180,0.240]`
// или с концом ` [region … → …]`. Плеер рамку рисует из записи плейлиста,
// не отсюда — суффикс только для экспорта/человека.
export function formatRegionSuffix(bbox: QuestionBox | undefined, bboxEnd?: QuestionBox | undefined): string {
  if (!bbox) return "";
  const head = `${frac3(bbox.x)},${frac3(bbox.y)},${frac3(bbox.w)},${frac3(bbox.h)}`;
  if (bboxEnd) {
    const tail = `${frac3(bboxEnd.x)},${frac3(bboxEnd.y)},${frac3(bboxEnd.w)},${frac3(bboxEnd.h)}`;
    return ` [region ${head} → ${tail}]`;
  }
  return ` [region ${head}]`;
}

/** Подпись материализованных маркеров: "agent:<кто>" (by из source плейлиста). */
export function agentAuthorFor(by: unknown): string {
  const clean = typeof by === "string" ? by.trim().slice(0, 64) : "";
  if (!clean) return `${AGENT_AUTHOR_PREFIX}agent`;
  if (clean.startsWith(AGENT_AUTHOR_PREFIX) && clean.length > AGENT_AUTHOR_PREFIX.length) return clean;
  return `${AGENT_AUTHOR_PREFIX}${clean}`;
}

function baseMarker(ctx: MaterializeContext, markerId: string, questionId: string): Omit<MaterializedMarker, "kind" | "start_sec" | "end_sec" | "anchor_sec" | "label" | "text"> {
  return {
    marker_id: markerId,
    question_id: questionId,
    schema_version: "cut_time_marker_v1",
    project_id: "cut_demo",
    timeline_id: "main",
    media_path: ctx.mediaPath,
    content_hash: null,
    score: 0.6,
    author: ctx.author,
    context_slice: null,
    cam_payload: null,
    chat_thread_id: null,
    comment_thread_id: null,
    source_engine: "player_lab",
    created_at: ctx.now,
    updated_at: ctx.now,
  };
}

const QUESTION_MARKER_KINDS = ["favorite", "negative", "in", "out", "comment", "chat"] as const;
type QuestionMarkerKind = (typeof QUESTION_MARKER_KINDS)[number];

function normalizeKind(raw: unknown): QuestionMarkerKind {
  return (QUESTION_MARKER_KINDS as readonly string[]).includes(raw as string)
    ? (raw as QuestionMarkerKind)
    : "comment";
}

/**
 * Одна запись вопроса → штатные маркеры: in (in_sec), out (out_sec),
 * комменты из entry.markers. Пустая запись (нет question_id) — [].
 * out без валидного in или out<=in пропускается (ломаную пару не пишем),
 * in-одиночка и комменты — пишутся.
 * tb_1793480340_10647_1: запись БЕЗ in (картинка, вопрос «на весь файл»)
 * получает маркер-родитель `_whole` (комментарий в 0:00 с текстом вопроса):
 * иначе ответу карточки не к чему прикрепиться и «answers won't save».
 */
export function materializeQuestionEntry(
  entry: QuestionEntryFields,
  ctx: MaterializeContext,
): MaterializedMarker[] {
  if (!entry || typeof entry !== "object") return [];
  const qid = typeof entry.question_id === "string" ? entry.question_id.trim() : "";
  if (!qid) return [];
  // Шаг 2 «общего контракта» (tb_1798301940_26771_2): поля момента записи (asset_id, source,
  // project_id, fps, user_id, role, station, contract) едут в каждый её маркер; настоящий
  // project_id перекрывает заглушку cut_demo из baseMarker. Своих значений плеер не ставит.
  const moment = pickMomentFields(entry);
  const out: MaterializedMarker[] = [];
  const question = typeof entry.question === "string" ? entry.question.trim() : "";
  const hypothesis = typeof entry.hypothesis === "string" ? entry.hypothesis.trim() : "";
  const inSec = typeof entry.in_sec === "number" && Number.isFinite(entry.in_sec) && entry.in_sec >= 0
    ? entry.in_sec
    : undefined;
  const outSec = typeof entry.out_sec === "number" && Number.isFinite(entry.out_sec) && entry.out_sec >= 0
    ? entry.out_sec
    : undefined;
  if (inSec !== undefined) {
    out.push({
      ...baseMarker(ctx, materializedMarkerId(qid, "in"), qid),
      ...moment,
      kind: "in",
      start_sec: inSec,
      end_sec: inSec,
      anchor_sec: inSec,
      label: clampLabel(qid),
      text: question + formatRegionSuffix(entry.bbox, entry.bbox_end),
    });
  }
  if (inSec === undefined) {
    out.push({
      ...baseMarker(ctx, materializedMarkerId(qid, WHOLE_FILE_MARKER_SUFFIX), qid),
      ...moment,
      kind: "comment",
      start_sec: 0,
      end_sec: 0,
      anchor_sec: 0,
      label: clampLabel(qid),
      text: question + formatRegionSuffix(entry.bbox, entry.bbox_end),
    });
  }
  if (outSec !== undefined && inSec !== undefined && outSec > inSec) {
    out.push({
      ...baseMarker(ctx, materializedMarkerId(qid, "out"), qid),
      ...moment,
      kind: "out",
      start_sec: outSec,
      end_sec: outSec,
      anchor_sec: outSec,
      label: clampLabel(qid),
      text: question + formatRegionSuffix(entry.bbox, entry.bbox_end),
    });
  }
  const markers: QuestionMarker[] = Array.isArray(entry.markers) ? entry.markers : [];
  markers.forEach((m, i) => {
    if (!m || typeof m !== "object") return;
    const t = typeof m.t_sec === "number" && Number.isFinite(m.t_sec) && m.t_sec >= 0 ? m.t_sec : undefined;
    if (t === undefined) return;
    const kind = normalizeKind(m.kind);
    const mText = typeof m.text === "string" ? m.text.trim() : "";
    out.push({
      ...baseMarker(ctx, materializedMarkerId(qid, `c${i}`), qid),
      ...moment,
      kind,
      start_sec: t,
      end_sec: t,
      anchor_sec: t,
      label: clampLabel(question || qid),
      text: hypothesis ? (mText ? `${hypothesis} — ${mText}` : hypothesis) : mText,
    });
  });
  return out;
}

/** Сколько записей плейлиста готовы к материализации (есть question_id). */
export function countMaterializable(entries: unknown): number {
  if (!Array.isArray(entries)) return 0;
  return entries.filter(
    (e) => e !== null && typeof e === "object" &&
      typeof (e as { question_id?: unknown }).question_id === "string" &&
      (e as { question_id: string }).question_id.trim() !== "",
  ).length;
}

/** Ключ дедупа импорта: id + медиа + якорь. Тот же вопрос на другом видео —
 * новый маркер; сиблинги одного path+qid (v07: пара A/B, trk-10 — два окна
 * в одном прокси) различаются якорем, иначе окно B резалось как дубль
 * (tb_1791885959_77379_1). Старые ключи вычислимы из лежащих полей —
 * сирот и дублей при переходе нет. */
export function markerDedupKey(
  markerId: string,
  mediaPath: string | null | undefined,
  anchorSec: number | null | undefined,
): string {
  const anchor = typeof anchorSec === "number" && Number.isFinite(anchorSec) ? String(anchorSec) : "";
  return markerId + "\u0000" + (mediaPath ?? "") + "\u0000" + anchor;
}

/** Вычесть уже существующие (повторный импорт того же файла — без дублей). */
export function filterNewMarkers(
  existingKeys: Set<string>,
  markers: MaterializedMarker[],
): MaterializedMarker[] {
  return markers.filter((m) => !existingKeys.has(markerDedupKey(m.marker_id, m.media_path, m.anchor_sec)));
}

/** Лежащий в хранилище маркер — ровно то, что нужно слот-дедупу. */
export interface StoredMarkerRef {
  marker_id: string;
  media_path?: string | null;
  anchor_sec?: number | null;
}

function slotKey(markerId: string, mediaPath: string | null | undefined): string {
  return markerId + "\u0000" + (mediaPath ?? "");
}

/**
 * tb_1794800630_73214_1 (дефект 2 оператора, gold_keys_v1): дедуп по СЛОТУ
 * (marker_id + файл), а не по текущему якорю. Сдвинутый человеком qmat — тот же
 * слот: исходный маркер повторной материализацией не дописывается (раньше —
 * «OUT возвращается и дублируется», и answers.json отдавал исходные скобки).
 * Сиблинги (один qid, два окна на одном файле: одинаковый marker_id, разные
 * якоря) различаются так: сначала точные совпадения якоря, затем оставшиеся
 * лежащие маркеры слота забирают БЛИЖАЙШИЕ по якорю строящиеся (сдвинутое
 * окно), остальное — действительно новое. Вызывать один раз на весь импорт,
 * иначе окно B схлопнется в окно A.
 */
export function filterNewMarkersBySlot(
  stored: StoredMarkerRef[],
  markers: MaterializedMarker[],
): MaterializedMarker[] {
  const storedBySlot = new Map<string, number[]>();
  for (const s of Array.isArray(stored) ? stored : []) {
    if (!s || typeof s.marker_id !== "string") continue;
    const key = slotKey(s.marker_id, s.media_path);
    const anchor = typeof s.anchor_sec === "number" && Number.isFinite(s.anchor_sec) ? s.anchor_sec : Number.NaN;
    const list = storedBySlot.get(key);
    if (list) list.push(anchor);
    else storedBySlot.set(key, [anchor]);
  }
  const builtBySlot = new Map<string, number[]>();
  markers.forEach((m, i) => {
    const key = slotKey(m.marker_id, m.media_path);
    const list = builtBySlot.get(key);
    if (list) list.push(i);
    else builtBySlot.set(key, [i]);
  });
  const keep = new Set<number>();
  for (const [key, indexes] of builtBySlot) {
    const lying = [...(storedBySlot.get(key) ?? [])];
    const rest: number[] = [];
    for (const idx of indexes) {
      const at = lying.indexOf(markers[idx].anchor_sec);
      if (at >= 0) lying.splice(at, 1);
      else rest.push(idx);
    }
    while (rest.length > 0 && lying.length > 0) {
      let bi = 0;
      let bj = 0;
      let best = Number.POSITIVE_INFINITY;
      let found = false;
      for (let i = 0; i < rest.length; i += 1) {
        for (let j = 0; j < lying.length; j += 1) {
          const d = Math.abs(markers[rest[i]].anchor_sec - lying[j]);
          const dist = Number.isFinite(d) ? d : Number.POSITIVE_INFINITY;
          if (!found || dist < best) {
            best = dist;
            bi = i;
            bj = j;
            found = true;
          }
        }
      }
      rest.splice(bi, 1);
      lying.splice(bj, 1);
    }
    for (const idx of rest) keep.add(idx);
  }
  return markers.filter((_, i) => keep.has(i));
}

/** Ввод-вывод материализации: панель Playlist и меню File дают свои реализации. */
export interface QuestionMaterializeIO {
  /** Ключи уже лежащих в хранилище маркеров (markerDedupKey — дедуп повторного импорта). */
  readStoredKeys(): Set<string>;
  /** Лежащие маркеры (слот-дедуп): предпочтительнее readStoredKeys. */
  readStoredMarkers?(): StoredMarkerRef[];
  /** Дописать свежие маркеры в хранилище. */
  appendMarkers(markers: MaterializedMarker[]): void;
  /** media_path маркера из пути записи (в Tauri — asset-URL). */
  resolveMediaUrl(path: string): Promise<string | null>;
  /** Разбудить окна (markers:changed — обе стороны перечитывают хранилище). */
  notifyChanged(): void;
}

/**
 * tb_1791840835_63972_1: общая материализация вопрос-плейлиста — один код на
 * оба пути импорта (панель Playlist и File → Open Playlist). Раньше жил
 * только в панели: меню клало записи без маркеров, карточка молчала по гарду
 * (кейс оператора 0.25.58). Возвращает строку статуса для тоста/панели;
 * имя берётся из fileLabel — поля name у файла Беты нет (тост «undefined»).
 */
export async function materializePlaylistQuestions(
  parsed: Playlist,
  fileLabel: string,
  io: QuestionMaterializeIO,
  now?: string,
): Promise<string> {
  const entryCount = parsed.entries.length;
  if (!isQuestionPlaylist(parsed)) {
    return `Loaded ${fileLabel}: ${entryCount} entries.`;
  }
  const qp = parsed as QuestionPlaylist;
  const author = agentAuthorFor(qp.source?.by);
  // tb_1794800630_73214_1: слот-дедуп, если сторона дала лежащие маркеры;
  // иначе — прежний дедуп по ключу с якорем.
  const storedMarkers = io.readStoredMarkers ? io.readStoredMarkers() : null;
  const existingKeys = storedMarkers ? new Set<string>() : io.readStoredKeys();
  const stamp = now ?? new Date().toISOString();
  let fresh: MaterializedMarker[] = [];
  const allBuilt: MaterializedMarker[] = [];
  let questions = 0;
  for (const rawEntry of qp.entries) {
    const norm = normalizeQuestionEntry(rawEntry);
    if (!norm.question_id?.trim()) continue;
    questions += 1;
    const entryPath = (rawEntry as { path?: unknown }).path;
    if (typeof entryPath !== "string" || !entryPath) continue;
    const built = materializeQuestionEntry(norm, {
      mediaPath: (await io.resolveMediaUrl(entryPath)) ?? entryPath,
      author,
      now: stamp,
    });
    if (storedMarkers) {
      allBuilt.push(...built);
      continue;
    }
    for (const m of filterNewMarkers(existingKeys, built)) {
      fresh.push(m);
      existingKeys.add(markerDedupKey(m.marker_id, m.media_path, m.anchor_sec));
    }
  }
  if (storedMarkers) fresh = filterNewMarkersBySlot(storedMarkers, allBuilt);
  if (fresh.length > 0) {
    io.appendMarkers(fresh);
    io.notifyChanged();
  }
  if (questions === 0) return `Loaded ${fileLabel}: no questions.`;
  return fresh.length > 0
    ? `Loaded ${fileLabel}: ${questions} questions → ${fresh.length} markers (${author}).`
    : `Loaded ${fileLabel}: ${questions} questions already in markers.`;
}
