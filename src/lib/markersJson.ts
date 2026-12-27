import { normalizeReplyTo } from "./commentAuthor";
import { pickMomentFields, type MomentFields } from "./momentFields";

// markersJson.ts — чистая нормализация импорта Markers (JSON).
// tb_1791146800_70644_20: текст едет у маркера ЛЮБОГО вида (buildMarker(kind, text)
// принимает text всегда) — маппинг m.text || m.label живёт здесь, а не инлайном
// в App.tsx, чтобы round-trip fav/neg с текстом был покрыт тестом.

export type ImportableMarkerKind = "favorite" | "negative" | "in" | "out" | "comment" | "chat";

const KNOWN_KINDS: ImportableMarkerKind[] = ["favorite", "negative", "in", "out", "comment", "chat"];

/**
 * Шаг 3 «общего контракта» (tb_1798301973_26771_3): виды approve и return контракта.
 * В плеере им НЕТ своих значков (слово Данилы через Omega 27.12): approve рисуется как
 * favorite, return как negative. Но в данных и обмене остаётся исходный вид: он хранится в
 * поле маркера `event_kind` и уходит наружу вместо `kind`.
 */
export type EventKind = "approve" | "return";

const EVENT_KIND_VISUAL: Record<EventKind, ImportableMarkerKind> = {
  approve: "favorite",
  return: "negative",
};

function isEventKind(value: unknown): value is EventKind {
  return value === "approve" || value === "return";
}

/** Вид события для обмена: исходный (approve, return), если он есть, иначе вид маркера. */
export function markerWireKind(m: { kind: string; event_kind?: unknown }): string {
  return isEventKind(m.event_kind) ? m.event_kind : m.kind;
}

export interface NormalizedMarkerImport {
  kind: ImportableMarkerKind;
  /** approve или return из файла: kind тогда favorite или negative, а исходный вид здесь. */
  eventKind?: EventKind;
  text: string;
  /** tb_1791583578_64923_1: автор из файла (agent:<роль> — пометка «ИИ”). */
  author?: string;
  /** tb_1791585558_31907_1: ссылка на родителя (ответ). */
  reply_to?: string;
  /** tb_1791809796_24701_1: id вопроса у qmat-маркера (выжимка ответов). */
  question_id?: string;
  /**
   * Шаг 2 «общего контракта» (tb_1798301940_26771_2): необязательные поля момента из файла
   * (contract, project_id, asset_id, source, fps, user_id, role, station). Только то, что пришло
   * и годно; ключа нет, если в записи ничего нет. Плеер сам ничего не добавляет.
   */
  moment?: MomentFields;
  anchorSec?: number;
  startSec?: number;
  endSec?: number;
}

function textOrUndefined(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const t = value.trim().slice(0, 64);
  return t.length > 0 ? t : undefined;
}

function finiteNumber(value: unknown): number | undefined {
  if (value === null || value === undefined || value === "") return undefined;
  const n = Number(value);
  return Number.isFinite(n) ? n : undefined;
}

/** Нормализует одну сырую запись из Markers JSON. Не-объект → null (пропустить). */
export function normalizeImportedMarker(entry: unknown): NormalizedMarkerImport | null {
  if (!entry || typeof entry !== "object") return null;
  const m = entry as Record<string, unknown>;
  const eventKind = isEventKind(m.kind) ? m.kind : undefined;
  const kind: ImportableMarkerKind = eventKind
    ? EVENT_KIND_VISUAL[eventKind]
    : KNOWN_KINDS.includes(m.kind as ImportableMarkerKind)
      ? (m.kind as ImportableMarkerKind)
      : "favorite";
  const rawText = m.text ?? m.label ?? "";
  const text = typeof rawText === "string" ? rawText : String(rawText);
  const anchorSec = finiteNumber(m.anchor_sec ?? m.time);
  const startSec = finiteNumber(m.start_sec);
  const endSec = finiteNumber(m.end_sec);
  const norm: NormalizedMarkerImport = { kind, text };
  if (eventKind) norm.eventKind = eventKind;
  const author = textOrUndefined(m.author);
  if (author !== undefined) norm.author = author;
  const replyTo = normalizeReplyTo(m.reply_to);
  if (replyTo !== undefined) norm.reply_to = replyTo;
  const qid = textOrUndefined(m.question_id);
  if (qid !== undefined) norm.question_id = qid;
  const moment = pickMomentFields(m);
  if (Object.keys(moment).length > 0) norm.moment = moment;
  if (anchorSec !== undefined) norm.anchorSec = anchorSec;
  if (startSec !== undefined) norm.startSec = startSec;
  if (endSec !== undefined) norm.endSec = endSec;
  return norm;
}

/** Записи маркеров из разобранного файла: голый массив или объект с `markers`. Иное: пусто. */
export function extractMarkerEntries(parsed: unknown): unknown[] {
  if (Array.isArray(parsed)) return parsed;
  if (parsed !== null && typeof parsed === "object") {
    const list = (parsed as { markers?: unknown }).markers;
    if (Array.isArray(list)) return list;
  }
  return [];
}

/** Маркер, как его кладёт импорт (структурно совместим с хранимым маркером плеера). */
export interface ImportedMarkerRecord extends MomentFields {
  marker_id: string;
  schema_version: "cut_time_marker_v1";
  project_id: string;
  timeline_id: string;
  media_path: string;
  content_hash: string | null;
  kind: ImportableMarkerKind;
  event_kind?: EventKind;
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
  reply_to?: string;
  question_id?: string;
  created_at: string;
  updated_at: string;
}

export interface ImportContext {
  /** ключ открытого видео (media_path маркеров) */
  media: string;
  hash: string | null;
  /** куда встаёт маркер без времени */
  playhead: number;
  now: string;
  /** id, которые уже есть в хранилище; функция дополняет набор принятыми */
  seenIds: Set<string>;
  /** подпись текущего подписанта, если у записи нет автора */
  fallbackAuthor: string;
  createId: () => string;
  labelFor: (kind: ImportableMarkerKind) => string;
}

export interface ImportedBatch {
  added: ImportedMarkerRecord[];
  /** уже были (по marker_id) */
  dupes: number;
  /** не объекты и прочий мусор */
  skipped: number;
}

/**
 * Импорт Markers JSON в маркеры плеера (меню Import и глагол import_markers: один путь).
 * tb_1791146800_70644_20: нормализация в чистом модуле. id из файла сохраняем (цепочки
 * reply_to и question_id целы при круге); повторная доставка тех же id даёт ноль новых.
 */
export function buildImportedMarkers(entries: readonly unknown[], ctx: ImportContext): ImportedBatch {
  const added: ImportedMarkerRecord[] = [];
  let dupes = 0;
  let skipped = 0;
  for (const m of entries) {
    const norm = normalizeImportedMarker(m);
    if (!norm) {
      skipped += 1;
      continue;
    }
    const raw = m as Record<string, unknown>;
    const rawId = typeof raw.marker_id === "string" && raw.marker_id ? raw.marker_id : ctx.createId();
    if (ctx.seenIds.has(rawId)) {
      dupes += 1;
      continue;
    }
    ctx.seenIds.add(rawId);
    const rawLabel = typeof raw.label === "string" ? raw.label.trim().slice(0, 64) : "";
    const anchor = norm.anchorSec ?? norm.startSec ?? ctx.playhead;
    added.push({
      marker_id: rawId,
      schema_version: "cut_time_marker_v1",
      project_id: "cut_demo",
      timeline_id: "main",
      media_path: ctx.media,
      content_hash: ctx.hash,
      kind: norm.kind,
      ...(norm.eventKind ? { event_kind: norm.eventKind } : {}),
      start_sec: norm.startSec ?? anchor - 0.5,
      end_sec: norm.endSec ?? anchor + 0.5,
      anchor_sec: anchor,
      score: norm.kind === "favorite" ? 0.85 : 0.6,
      label: rawLabel || ctx.labelFor(norm.kind),
      text: norm.text,
      // tb_1791583578_64923_1: автор из файла (agent:<роль>) едет в маркер.
      author: norm.author ?? ctx.fallbackAuthor,
      context_slice: null,
      cam_payload: null,
      chat_thread_id: null,
      comment_thread_id: null,
      source_engine: "player_lab",
      // tb_1791585558_31907_1: ссылка ответа. tb_1791809796_24701_1: id вопроса.
      ...(norm.reply_to ? { reply_to: norm.reply_to } : {}),
      ...(norm.question_id ? { question_id: norm.question_id } : {}),
      // Шаг 2: поля момента из файла как есть (настоящий project_id перекрывает заглушку).
      ...(norm.moment ?? {}),
      created_at: ctx.now,
      updated_at: ctx.now,
    });
  }
  return { added, dupes, skipped };
}
