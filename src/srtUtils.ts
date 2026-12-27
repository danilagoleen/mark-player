import { formatReplyText, parseReplyText } from "./lib/commentAuthor";
import { isQuestionLineMarker, lineGroupKey } from "./lib/selectionDuration";
import { momentFieldsOf, type MomentFields } from "./lib/momentFields";
import { markerWireKind } from "./lib/markersJson";
import { mediaFsPath } from "./lib/mediaPath";

// tb_1794800630_73214_1: резка in/out для выгрузок (XMEML, txt, EDL). Скобки
// монтажа и черта вопроса агента (qmat_<вопрос>_in/_out) — два слоя: каждый
// держит свой «открытый IN», поэтому пара скобок внутри черты на весь клип не
// съедает черту (раньше такое состояние было невозможно — гард вложенности).
// Черта в выгрузке остаётся штатным клипом/маркером: на ней держится XML.
// Внутри слоя семантика прежняя: новый IN заменяет незакрытый, OUT без IN
// пропускается. Пары идут в порядке своих OUT, сироты IN — отдельно.
function pairCuts<T extends { kind: string; marker_id?: string }>(
  sorted: T[],
): { pairs: { inM: T; outM: T }[]; orphans: T[] } {
  const pending = new Map<string, T>();
  const pairs: { inM: T; outM: T }[] = [];
  for (const m of sorted) {
    if (m.kind !== "in" && m.kind !== "out") continue;
    const layer = typeof m.marker_id === "string" && isQuestionLineMarker({ marker_id: m.marker_id, kind: m.kind })
      ? lineGroupKey(m.marker_id)
      : "bracket";
    if (m.kind === "in") {
      pending.set(layer, m);
      continue;
    }
    const inM = pending.get(layer);
    if (inM) {
      pairs.push({ inM, outM: m });
      pending.delete(layer);
    }
  }
  return { pairs, orphans: [...pending.values()] };
}

export const MARKER_PREFIX = {
  FAVORITE: "\u2605 ",
  NEGATIVE: "\u2717 ",
  IN: "\u21d2 ",
  OUT: "\u2190 ",
  NOTE: "\u00b7 ",
} as const;

const MARKER_KIND_TO_PREFIX: Record<string, string> = {
  favorite: MARKER_PREFIX.FAVORITE,
  negative: MARKER_PREFIX.NEGATIVE,
  in: MARKER_PREFIX.IN,
  out: MARKER_PREFIX.OUT,
  note: MARKER_PREFIX.NOTE,
  comment: MARKER_PREFIX.NOTE,
  chat: MARKER_PREFIX.NOTE,
};

export const KIND_PREFIX: Record<string, string> = {
  favorite: "\u2605 FAVORITE",
  negative: "\u2717 NEGATIVE",
  inout: "\u2912 IN-OUT",
  note: "\u00B7 NOTE",
};

// 0.10.27: глиф для имён с label («✗ Negative») — символ без слова-дубля.
export const KIND_GLYPH: Record<string, string> = {
  favorite: "\u2605",
  negative: "\u2717",
  inout: "\u2912",
  note: "\u00B7",
  comment: "\u00B7",
  chat: "\u00B7",
};

// 0.10.27: цвет маркера для Premiere (<pproColor>). Живой факт из
// IMG_9127.MOV_1_for_red.xml: 4281740498 = 0xFF362CD2 читается как
// ABGR(R210 G44 B54) = красный. Упаковка: 0xFF | B<<16 | G<<8 | R.
// Значения ниже — чистые цвета видов в той же упаковке; ABGR-гипотеза
// проверяется глазами при импорте (если цвета поплывут — пересчитать).
export const KIND_PPRO_COLOR: Record<string, number> = {
  negative: 4278190335, // 0xFF0000FF — красный
  favorite: 4278255360, // 0xFF00FF00 — зелёный
  comment: 4294901760, // 0xFFFF0000 — синий
  note: 4294901760, // 0xFFFF0000 — синий
  chat: 4294901760, // 0xFFFF0000 — синий
};

const PREFIX_TO_KIND: Record<string, string> = {};
for (const [kind, prefix] of Object.entries(KIND_PREFIX)) {
  PREFIX_TO_KIND[prefix] = kind;
}

function toSrtTime(sec: number): string {
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = Math.floor(sec % 60);
  const ms = Math.floor((sec - Math.floor(sec)) * 1000);
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")},${String(ms).padStart(3, "0")}`;
}

function parseSrtTime(str: string): number {
  const [h, m, rest] = str.split(":");
  const [s, ms] = rest.split(",");
  return Number(h) * 3600 + Number(m) * 60 + Number(s) + Number(ms) / 1000;
}

export interface SrtExportable {
  marker_id: string;
  kind: string;
  start_sec: number;
  end_sec: number;
  anchor_sec: number;
  label: string;
  text: string;
  media_path: string;
  /** tb_1791583578_64923_1: автор (agent:<роль> — пометка «ИИ”). */
  author?: string;
  /** tb_1791585558_31907_1: ссылка на родителя (ответ). */
  reply_to?: string;
}

interface SrtImportResult {
  marker_id: string;
  kind: string;
  start_sec: number;
  end_sec: number;
  anchor_sec: number;
  label: string;
  text: string;
  media_path: string;
  /** tb_1791583578_64923_1: автор из 3-го сегмента. */
  author: string;
  /** tb_1791585558_31907_1: ссылка из префикса ↳ <id>: (иначе undefined). */
  reply_to?: string;
}

export function exportMarkersToSrt(markers: SrtExportable[]): string {
  if (!markers.length) return "";
  return markers
    .map((m, i) => {
      const prefix = KIND_PREFIX[m.kind] || m.kind.toUpperCase();
      const text = m.text ? ` | ${m.text}` : "";
      return `${i + 1}\n${toSrtTime(m.start_sec)} --> ${toSrtTime(m.end_sec)}\n${prefix} | ${m.label}${text}`;
    })
    .join("\n\n") + "\n";
}

export interface MarkerPrefixSplit {
  kind: string;
  label: string;
  /** tb_1791583578_64923_1: автор из 3-го сегмента ("" — нет). */
  author: string;
  text: string;
}

// Сегмент-автор: имя/роль без пайпов (agent:Beta, Danila).
// Ровно 3 сегмента + средний под паттерном имени → автор; 4+ сегмента —
// легаси (весь хвост — текст). Край: старый текст ровно с одним "|" внутри,
// где середина похожа на имя, — прочитается как автор (редкость, принято).
const AUTHOR_SEGMENT_RE = /^[\p{L}\p{N} _.\-+:]{1,64}$/u;

// Одноглифные строки собственного V2-экспорта (★ ✗ ⇒ ← ·):
// раньше не совпадали ни с одним словным префиксом и валились в favorite
// целой строкой — теперь разбираются по видам (V1-файлы разбирает
// словная ветка выше, она первая).
const SINGLE_GLYPH_TO_KIND: Record<string, string> = {
  "★": "favorite",
  "✗": "negative",
  "⇒": "in",
  "←": "out",
  "·": "comment",
};

function splitPipeSegments(body: string, kind: string): MarkerPrefixSplit {
  const parts = body
    .split("|")
    .map((s) => s.trim());
  if (parts.length === 3 && AUTHOR_SEGMENT_RE.test(parts[1])) {
    return { kind, label: parts[0] || "", author: parts[1], text: parts[2] };
  }
  return { kind, label: parts[0] || "", author: "", text: parts.slice(1).join(" | ").trim() };
}

/**
 * Выделяет префикс вида из строки реплики (SRT маркеров / кнопка хинта).
 * Без префикса — favorite со всей строкой в label (поведение importSrtToMarkers).
 * Формат с автором: `ГЛИФ label | author | text` (ровно 3 сегмента).
 */
export function splitMarkerPrefixLine(textLine: string): MarkerPrefixSplit {
  for (const [prefix, k] of Object.entries(PREFIX_TO_KIND)) {
    if (textLine.startsWith(prefix)) {
      const pipeIdx = textLine.indexOf("|", prefix.length);
      if (pipeIdx === -1) {
        return { kind: k, label: textLine.slice(prefix.length).replace(/^\s*\|\s*/, "").trim(), author: "", text: "" };
      }
      const parts = textLine
        .slice(pipeIdx + 1)
        .trim()
        .split("|")
        .map((s) => s.trim());
      if (parts.length === 3 && AUTHOR_SEGMENT_RE.test(parts[1])) {
        return { kind: k, label: parts[0] || "", author: parts[1], text: parts[2] };
      }
      return { kind: k, label: parts[0] || "", author: "", text: parts.slice(1).join(" | ").trim() };
    }
  }
  const glyphKind = SINGLE_GLYPH_TO_KIND[textLine.trimStart().charAt(0)];
  if (glyphKind) {
    return splitPipeSegments(textLine.trimStart().slice(1).trim(), glyphKind);
  }
  return { kind: "favorite", label: textLine, author: "", text: "" };
}

export function importSrtToMarkers(srt: string, mediaPath: string): SrtImportResult[] {
  if (!srt.trim()) return [];
  const blocks = srt.trim().split(/\n\n+/);
  const results: SrtImportResult[] = [];
  let index = 0;

  for (const block of blocks) {
    const lines = block.split("\n").map((l) => l.trim()).filter(Boolean);
    if (lines.length < 3) continue;
    const timeLine = lines[1];
    const textLine = lines.slice(2).join(" ");
    const timeMatch = timeLine.match(
      /(\d{2}:\d{2}:\d{2},\d{3})\s*-->\s*(\d{2}:\d{2}:\d{2},\d{3})/,
    );
    if (!timeMatch) continue;
    const startSec = parseSrtTime(timeMatch[1]);
    const endSec = parseSrtTime(timeMatch[2]);
    const { kind, label, author, text } = splitMarkerPrefixLine(textLine);
    const { replyTo, text: cleanText } = parseReplyText(text);

    const anchorSec = (startSec + endSec) / 2;
    index++;
    results.push({
      marker_id: `srt_imported_${index}_${Date.now().toString(36)}`,
      kind,
      start_sec: startSec,
      end_sec: endSec,
      anchor_sec: anchorSec,
      label: label || kind,
      author,
      text: cleanText,
      media_path: mediaPath,
      ...(replyTo ? { reply_to: replyTo } : null),
    });
  }

  return results;
}

export function appendMarkerToSrt(srt: string, marker: SrtExportable): string {
  const blocks = srt.trim() ? srt.trim().split(/\n\n+/) : [];
  const idx = blocks.length + 1;
  const prefix = MARKER_KIND_TO_PREFIX[marker.kind] || MARKER_PREFIX.NOTE;
  const author = (marker.author || "").trim();
  const authorPart = author ? ` | ${author}` : "";
  // tb_1791585558_31907_1: ответ — ссылка в тексте (round-trip импорта).
  const body = marker.reply_to ? formatReplyText(marker.reply_to, marker.text) : marker.text;
  const textPart = body ? ` | ${body}` : "";
  const entry = `${idx}\n${toSrtTime(marker.start_sec)} --> ${toSrtTime(marker.end_sec)}\n${prefix}${marker.label}${authorPart}${textPart}`;
  return srt.trim() ? `${srt.trim()}\n\n${entry}\n` : `${entry}\n`;
}

export function exportMarkersToSrtV2(markers: SrtExportable[]): string {
  if (!markers.length) return "";
  return markers
    .map((m, i) => {
      const prefix = MARKER_KIND_TO_PREFIX[m.kind] || MARKER_PREFIX.NOTE;
      const author = (m.author || "").trim();
      const authorPart = author ? ` | ${author}` : "";
      const body = m.reply_to ? formatReplyText(m.reply_to, m.text) : m.text;
      const textPart = body ? ` | ${body}` : "";
      return `${i + 1}\n${toSrtTime(m.start_sec)} --> ${toSrtTime(m.end_sec)}\n${prefix}${m.label}${authorPart}${textPart}`;
    })
    .join("\n\n") + "\n";
}

interface SidecarMarker extends MomentFields {
  marker_id: string;
  kind: string;
  /** Шаг 3: approve или return (вид маркера favorite или negative, в обмене исходный вид). */
  event_kind?: string;
  start_sec: number;
  end_sec: number;
  anchor_sec: number;
  label: string;
  text: string;
  /** tb_1791583578_64923_1: автор (agent:<роль> — пометка «ИИ”). */
  author?: string;
  /** tb_1791585558_31907_1: ссылка на родителя (ответ). */
  reply_to?: string;
  created_at?: string;
  /** tb_1791809796_24701_1: id вопроса у qmat-маркера (выжимка ответов). */
  question_id?: string;
}

interface SidecarProvisionalEvent {
  provisional_event_id: string;
  event_type: string;
  start_sec: number;
  end_sec: number;
  text: string;
  created_at?: string;
}

export function exportToSidecar(
  markers: SidecarMarker[],
  provisionalEvents: SidecarProvisionalEvent[],
  mediaPath: string,
  // 0.22: content-hash identity — копия/переименование видео находит
  // маркеры по содержимому, не по пути. null = хеш неизвестен (честно).
  contentHash: string | null = null,
): string {
  const sidecar = {
    sos_version: "0.3",
    source: "cut_player",
    // Путь к файлу, не адрес плеера: в адресе loopback-токен, и по нему видео не открыть.
    media_path: mediaFsPath(mediaPath) ?? "",
    content_hash: contentHash,
    generated_at: new Date().toISOString(),
    markers: markers.map((m) => ({
      marker_id: m.marker_id,
      kind: markerWireKind(m),
      start_sec: m.start_sec,
      end_sec: m.end_sec,
      anchor_sec: m.anchor_sec,
      label: m.label,
      text: m.text,
      author: m.author || "",
      reply_to: m.reply_to || "",
      created_at: m.created_at || "",
      question_id: m.question_id || "",
      // Шаг 2 «общего контракта» (tb_1798301940_26771_2): необязательные поля момента пишутся
      // только когда они есть у маркера; заглушка project_id cut_demo наружу не уходит.
      ...momentFieldsOf(m),
    })),
    provisional_events: provisionalEvents.map((e) => ({
      provisional_event_id: e.provisional_event_id,
      event_type: e.event_type,
      start_sec: e.start_sec,
      end_sec: e.end_sec,
      text: e.text,
      created_at: e.created_at || "",
    })),
    vision: null,
  };
  return JSON.stringify(sidecar, null, 2);
}

function secToTimecode(totalSec: number): string {
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = Math.floor(totalSec % 60);
  const f = Math.round((totalSec % 1) * 25);
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}:${String(f).padStart(2, "0")}`;
}

export function exportMarkersToXml(
  markers: { marker_id: string; kind: string; start_sec: number; end_sec: number; label: string; text: string }[],
): string {
  const lines: string[] = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    "<cut_markers>",
    markers.length === 0 ? "  <!-- no markers -->" : "",
  ];

  for (const m of markers) {
    lines.push("  <marker>");
    lines.push(`    <id>${escapeXml(m.marker_id)}</id>`);
    lines.push(`    <kind>${escapeXml(m.kind)}</kind>`);
    lines.push(`    <start_sec>${m.start_sec.toFixed(3)}</start_sec>`);
    lines.push(`    <end_sec>${m.end_sec.toFixed(3)}</end_sec>`);
    lines.push(`    <start_tc>${secToTimecode(m.start_sec)}</start_tc>`);
    lines.push(`    <end_tc>${secToTimecode(m.end_sec)}</end_tc>`);
    if (m.label) lines.push(`    <label>${escapeXml(m.label)}</label>`);
    if (m.text) lines.push(`    <text>${escapeXml(m.text)}</text>`);
    lines.push("  </marker>");
  }

  lines.push("</cut_markers>");
  return lines.join("\n");
}

function escapeXml(str: string): string {
  return str.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");
}

const XMEML_TICKS_PER_SECOND = 254016000000;

export interface XmemlExportOptions {
  fps: number;
  width: number;
  height: number;
  // 0.10.25: фолбэк-чейн probe ?? naturalSize ?? 1280×720. naturalSize —
  // метадата <video> из браузера, probe не нужен (мёртвый probe больше не
  // роняет вертикалку в ландшафтный таймлайн).
  naturalWidth?: number;
  naturalHeight?: number;
  durationSec: number;
  sourcePath: string;
  sequenceName?: string;
  hasAudio?: boolean;
}

interface XmemlMarkerInput {
  marker_id: string;
  kind: string;
  start_sec: number;
  end_sec: number;
  label: string;
  text: string;
  /** tb_1791583578_64923_1: автор (идёт в имя маркера, виден в Premiere). */
  author?: string;
  /** tb_1791585558_31907_1: ответ — имя с пометкой ↳ (Premiere плоский). */
  reply_to?: string;
}

// Bell №3 + tb_1790752061_6128_1: fps-цепочка XML = container → probe →
// rVFC-оценка → 25. Container (заголовок MP4/MOV) точнее всех: probe в
// релизе мёртв, оценка на E2E давала 46 вместо 50. Раньше XML брал только
// probe и всегда врал timebase 25.
export function resolveXmlFps(
  containerFps: number | null | undefined,
  probeFps: number | null | undefined,
  estimatedFps: number | null | undefined,
): number {
  if (containerFps && containerFps > 0) return containerFps;
  if (probeFps && probeFps > 0) return probeFps;
  if (estimatedFps && estimatedFps > 0) return estimatedFps;
  return 25;
}

export type XmlFpsSource = "container" | "probe" | "estimated" | "fallback";
// EN-тост estimated fps (E2E Premiere 46 vs 50): источник наружу — та же
// цепочка, что resolveXmlFps, чтобы тост и timebase не разъезжались.
// Тост «estimated/fallback» — только для не-контейнерных случаев.
export function resolveXmlFpsSource(
  containerFps: number | null | undefined,
  probeFps: number | null | undefined,
  estimatedFps: number | null | undefined,
): XmlFpsSource {
  if (containerFps && containerFps > 0) return "container";
  if (probeFps && probeFps > 0) return "probe";
  if (estimatedFps && estimatedFps > 0) return "estimated";
  return "fallback";
}

// tb_1791143015_70644_11 (FPS-честность): эвристику не калибруем — честно
// показываем, что детектили и что записали в таймлайн. Дробный detected
// (29.97) → целочисленный timebase (30) + флаг NTSC, который NLE вправе
// прочесть как ровно 30.00 (дрейф ~2 кадра/мин) — это и есть mismatch.
export interface FpsHonesty {
  /** fps из контейнера как распарсили (29.97) — null, если контейнера нет. */
  detected: number | null;
  /** целочисленный timebase, записанный в XML/EDL (30). */
  authoredTimebase: number;
  /** дробный detected → таймлайн с флагом NTSC. */
  ntsc: boolean;
  /** true, когда NLE может прочесть таймлайн иначе, чем детектили. */
  mismatch: boolean;
  /** короткий текст бейджа: «29.97 → 30 NTSC» или «25». */
  badge: string;
}

export function formatFpsShort(fps: number): string {
  return String(Math.round(fps * 100) / 100);
}

export function describeFpsHonesty(
  containerFps: number | null | undefined,
  probeFps: number | null | undefined,
  estimatedFps: number | null | undefined,
): FpsHonesty {
  const resolved = resolveXmlFps(containerFps, probeFps, estimatedFps);
  const authoredTimebase = Math.max(1, Math.round(resolved));
  // Та же граница, что xmemlNtsc на fps, уходящем в экспорт: целое — CFR.
  const ntsc = !Number.isInteger(resolved);
  const detected = typeof containerFps === "number" && containerFps > 0 ? containerFps : null;
  const badge = ntsc && detected !== null
    ? `${formatFpsShort(detected)} → ${authoredTimebase} NTSC`
    : formatFpsShort(authoredTimebase);
  return { detected, authoredTimebase, ntsc, mismatch: ntsc, badge };
}

/** Одна формулировка честности для тостов экспорта и шапки Review Notes. */
export function fpsMismatchNote(h: FpsHonesty): string | undefined {
  if (!h.mismatch) return undefined;
  const src = h.detected !== null ? `detected ${formatFpsShort(h.detected)}` : "non-container source";
  return `timeline ${h.authoredTimebase} NTSC (${src}) — verify fps in NLE`;
}

// 0.12 слайс 1: взрослый таймкод HH:MM:SS:FF как в Premiere — всегда 11
// знаков (табличный моноширинный рендер фиксирует ширину тулбара).
// Кадры — из той же fps-цепочки, что XML timebase (не дублировать резолв).
export function formatTimecode(seconds: number, fps: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "00:00:00:00";
  const rate = Number.isFinite(fps) && fps > 0 ? Math.max(1, Math.round(fps)) : 25;
  const whole = Math.floor(seconds);
  const hours = Math.floor(whole / 3600);
  const mins = Math.floor((whole % 3600) / 60);
  const secs = whole % 60;
  const frames = Math.min(rate - 1, Math.floor((seconds - whole) * rate + 1e-6));
  const p2 = (n: number) => n.toString().padStart(2, "0");
  return `${p2(hours)}:${p2(mins)}:${p2(secs)}:${p2(frames)}`;
}

// Bell №3: аудио по умолчанию считается присутствующим — выбросить реальную
// дорожку хуже, чем отдать пустую. Единственный честный «нет»: элемент знает
// треки (audioTracks поддерживается) и их ноль, либо живой probe без audio.
export function resolveXmlHasAudio(
  audioTracksLength: number | undefined,
  probeOk: boolean,
  probeAudio: boolean,
): boolean {
  if (typeof audioTracksLength === "number") return audioTracksLength > 0;
  if (probeOk) return probeAudio;
  return true;
}

// 0.18: общее ядро XMEML — парсинг in/out, маркеры с цветами ABGR,
// каркас документа. Одиночный экспорт ниже отдаёт сюда парсинг
// (splitSourceClips), плейлист — парсинг и сборку целиком.
interface XmemlClip {
  inF: number;
  outF: number;
}

interface XmemlClipMarker {
  name: string;
  comment: string;
  inF: number;
  outF: number;
  color: number | null;
}

function splitSourceClips(
  markers: XmemlMarkerInput[],
  toFrames: (sec: number) => number,
  durationFrames: number,
): { clips: XmemlClip[]; clipMarkers: XmemlClipMarker[] } {
  // in/out pairs → timeline clips (резка); everything else → clip markers.
  const sorted = [...markers].sort((a, b) => a.start_sec - b.start_sec);
  const clips: XmemlClip[] = [];
  const clipMarkers: XmemlClipMarker[] = [];
  const cuts = pairCuts(sorted);
  for (const { inM, outM } of cuts.pairs) {
    const inF = toFrames(inM.start_sec);
    const outF = toFrames(outM.start_sec);
    if (outF > inF) clips.push({ inF, outF });
  }
  for (const m of sorted) {
    if (m.kind === "in" || m.kind === "out") continue;
    const prefix = KIND_PREFIX[m.kind] || "";
    // 0.10.27: имя — глиф + label («✗ Negative», «★ good»); слово-префикс
    // только когда label пуст (решение пользователя — символы оставить).
    // tb_1790752061_6128_1: без label — один префикс («✗ NEGATIVE»), без
    // прилипшего вида («✗ NEGATIVEnegative»). Виды без префикса (comment,
    // chat) — как раньше, словом-видом.
    const label = (m.label || "").trim();
    const glyph = KIND_GLYPH[m.kind] || "";
    const base = label ? (glyph ? `${glyph} ${label}` : label) : prefix || m.kind;
    const by = (m.author || "").trim();
    const named = by ? `${base} · ${by}` : base;
    clipMarkers.push({
      // tb_1791585558_31907_1: ответ — отдельный маркер с пометкой ↳.
      name: m.reply_to ? `↳ ${named}` : named,
      comment: m.text || "",
      color: KIND_PPRO_COLOR[m.kind] ?? null,
      inF: toFrames(m.start_sec),
      // out=-1 for single-frame markers (Premiere compat fix tb_1781243188)
      outF: m.end_sec > m.start_sec ? toFrames(m.end_sec) : -1,
    });
  }
  for (const orphan of cuts.orphans) {
    const inF = toFrames(orphan.start_sec);
    if (inF < durationFrames) clips.push({ inF, outF: durationFrames });
  }
  if (clips.length === 0) clips.push({ inF: 0, outF: durationFrames });
  return { clips, clipMarkers };
}

interface XmemlSourceBuild {
  fileIdx: number;
  fileName: string;
  sourcePath: string;
  durationFrames: number;
  width: number;
  height: number;
  hasAudio: boolean;
  clipNameBase: string;
  clips: XmemlClip[];
  clipMarkers: XmemlClipMarker[];
}

interface XmemlSequenceSpec {
  timebase: number;
  ntsc: "TRUE" | "FALSE";
  name: string;
  width: number;
  height: number;
  totalFrames: number;
}

function xmemlNtsc(fps: number | undefined): "TRUE" | "FALSE" {
  return typeof fps === "number" && Number.isInteger(fps) && fps > 0 ? "FALSE" : "TRUE";
}

// tb_1790752061_6128_1 (а): NTSC-таймбейс 30 — это 30000/1001 кадр/с, а не 30.
// Раньше кадры считались как sec*30 при ntsc=TRUE: маркеры уезжали на +0.1%
// (~3.6 с/час). Теперь toFrames считает sec*timebase*1000/1001, тики —
// обратное отображение (стена-время), чтобы in/out и pproTicks не разъезжались.
function xmemlFrameRate(fps: number | undefined): {
  timebase: number;
  ntsc: "TRUE" | "FALSE";
  toFrames: (sec: number) => number;
  toTicks: (frame: number) => number;
} {
  const timebase = Math.max(1, Math.round(fps || 25));
  const ntsc = xmemlNtsc(fps);
  const frameLen = ntsc === "TRUE" ? 1001 / 1000 : 1;
  return {
    timebase,
    ntsc,
    toFrames: (sec: number) => Math.max(0, Math.round((sec * timebase) / frameLen)),
    toTicks: (frame: number) => Math.floor(((frame * XMEML_TICKS_PER_SECOND) / timebase) * frameLen),
  };
}

function xmemlRateBlock(timebase: number, ntsc: "TRUE" | "FALSE", indent: string): string {
  return `${indent}<rate>\n${indent}\t<timebase>${timebase}</timebase>\n${indent}\t<ntsc>${ntsc}</ntsc>\n${indent}</rate>`;
}

// Полный <file>: первый clipitem каждого источника определяет файл,
// остальные ссылаются (<file id="file-N" />) — паттерн боевого одиночного.
function pushXmemlFileDef(L: string[], s: XmemlSourceBuild, timebase: number, ntsc: "TRUE" | "FALSE", indent: string): void {
  const rateBlock = (ind: string) => xmemlRateBlock(timebase, ntsc, ind);
  L.push(`${indent}<file id="file-${s.fileIdx}">`);
  L.push(`${indent}\t<name>${escapeXml(s.fileName)}</name>`);
  L.push(`${indent}\t<pathurl>file://localhost${escapeXml(s.sourcePath)}</pathurl>`);
  L.push(rateBlock(`${indent}\t`));
  L.push(`${indent}\t<duration>${s.durationFrames}</duration>`);
  L.push(`${indent}\t<timecode>`);
  L.push(rateBlock(`${indent}\t\t`));
  L.push(`${indent}\t\t<string>00:00:00:00</string>`);
  L.push(`${indent}\t\t<frame>0</frame>`);
  L.push(`${indent}\t\t<displayformat>NDF</displayformat>`);
  L.push(`${indent}\t</timecode>`);
  L.push(`${indent}\t<media>`);
  L.push(`${indent}\t\t<video>`);
  L.push(`${indent}\t\t\t<samplecharacteristics>`);
  L.push(rateBlock(`${indent}\t\t\t\t`));
  L.push(`${indent}\t\t\t\t\t<width>${s.width}</width>`);
  L.push(`${indent}\t\t\t\t\t<height>${s.height}</height>`);
  L.push(`${indent}\t\t\t\t\t<anamorphic>FALSE</anamorphic>`);
  L.push(`${indent}\t\t\t\t\t<pixelaspectratio>square</pixelaspectratio>`);
  L.push(`${indent}\t\t\t\t\t<fielddominance>none</fielddominance>`);
  L.push(`${indent}\t\t\t\t</samplecharacteristics>`);
  L.push(`${indent}\t\t\t</video>`);
  if (s.hasAudio) {
    // Probe carries only the audio codec flag, not samplerate/depth:
    // standard 48kHz/16-bit/stereo assumed (follow-up: extend probe).
    L.push(`${indent}\t\t<audio>`);
    L.push(`${indent}\t\t\t<samplecharacteristics>`);
    L.push(`${indent}\t\t\t\t<depth>16</depth>`);
    L.push(`${indent}\t\t\t\t<samplerate>48000</samplerate>`);
    L.push(`${indent}\t\t\t</samplecharacteristics>`);
    L.push(`${indent}\t\t\t<channelcount>2</channelcount>`);
    L.push(`${indent}\t\t</audio>`);
  }
  L.push(`${indent}\t</media>`);
  L.push(`${indent}</file>`);
}

// 0.10.27: цвет маркера (порядок полей как у Premiere: после out).
function pushXmemlMarkers(L: string[], clipMarkers: XmemlClipMarker[], indent: string): void {
  for (const cm of clipMarkers) {
    L.push(`${indent}<marker>`);
    L.push(`${indent}\t<comment>${escapeXml(cm.comment)}</comment>`);
    L.push(`${indent}\t<name>${escapeXml(cm.name)}</name>`);
    L.push(`${indent}\t<in>${cm.inF}</in>`);
    L.push(`${indent}\t<out>${cm.outF}</out>`);
    if (cm.color !== null) L.push(`${indent}\t<pproColor>${cm.color}</pproColor>`);
    L.push(`${indent}</marker>`);
  }
}

function buildXmemlDocument(sources: XmemlSourceBuild[], seq: XmemlSequenceSpec): string {
  const { timebase } = seq;
  // Тики — стена-время: при NTSC кадр длится 1001/1000 номинала.
  const frameLen = seq.ntsc === "TRUE" ? 1001 / 1000 : 1;
  const toTicks = (frame: number) => Math.floor(((frame * XMEML_TICKS_PER_SECOND) / timebase) * frameLen);
  const rateBlock = (indent: string) => xmemlRateBlock(timebase, seq.ntsc, indent);

  const L: string[] = [];
  L.push('<?xml version="1.0" encoding="UTF-8"?>');
  L.push("<!DOCTYPE xmeml>");
  L.push('<xmeml version="4">');
  L.push(`\t<sequence id="sequence-playerlab">`);
  L.push(`\t\t<duration>${seq.totalFrames}</duration>`);
  L.push(rateBlock("\t\t"));
  L.push(`\t\t<name>${escapeXml(seq.name)}</name>`);
  if (sources.length === 0) L.push("\t\t<!-- no sources -->");
  L.push("\t\t<media>");
  L.push("\t\t\t<video>");
  L.push("\t\t\t\t<format>");
  L.push("\t\t\t\t\t<samplecharacteristics>");
  L.push(rateBlock("\t\t\t\t\t"));
  L.push(`\t\t\t\t\t\t<width>${seq.width}</width>`);
  L.push(`\t\t\t\t\t\t<height>${seq.height}</height>`);
  L.push("\t\t\t\t\t\t<anamorphic>FALSE</anamorphic>");
  L.push("\t\t\t\t\t\t<pixelaspectratio>square</pixelaspectratio>");
  L.push("\t\t\t\t\t\t<fielddominance>none</fielddominance>");
  L.push("\t\t\t\t\t</samplecharacteristics>");
  L.push("\t\t\t\t</format>");
  L.push('\t\t\t\t<track TL.SQTrackShy="0" TL.SQTrackExpandedHeight="55" TL.SQTrackExpanded="0" MZ.TrackTargeted="1">');

  let n = 0;
  let timelinePos = 0;
  for (const s of sources) {
    let firstOfSource = true;
    for (const clip of s.clips) {
      n += 1;
      const len = clip.outF - clip.inF;
      L.push(`\t\t\t\t\t<clipitem id="clipitem-${n}">`);
      L.push(`\t\t\t\t\t\t<masterclipid>masterclip-${s.fileIdx}</masterclipid>`);
      L.push(`\t\t\t\t\t\t<name>${escapeXml(s.clipNameBase)}</name>`);
      L.push("\t\t\t\t\t\t<enabled>TRUE</enabled>");
      L.push(`\t\t\t\t\t\t<duration>${s.durationFrames}</duration>`);
      L.push(rateBlock("\t\t\t\t\t"));
      L.push(`\t\t\t\t\t\t<start>${timelinePos}</start>`);
      L.push(`\t\t\t\t\t\t<end>${timelinePos + len}</end>`);
      L.push(`\t\t\t\t\t\t<in>${clip.inF}</in>`);
      L.push(`\t\t\t\t\t\t<out>${clip.outF}</out>`);
      L.push(`\t\t\t\t\t\t<pproTicksIn>${toTicks(clip.inF)}</pproTicksIn>`);
      L.push(`\t\t\t\t\t\t<pproTicksOut>${toTicks(clip.outF)}</pproTicksOut>`);
      L.push("\t\t\t\t\t\t<alphatype>none</alphatype>");
      L.push("\t\t\t\t\t\t<pixelaspectratio>square</pixelaspectratio>");
      L.push("\t\t\t\t\t\t<anamorphic>FALSE</anamorphic>");
      if (firstOfSource) {
        pushXmemlFileDef(L, s, timebase, seq.ntsc, "\t\t\t\t\t\t");
        firstOfSource = false;
      } else {
        L.push(`\t\t\t\t\t\t<file id="file-${s.fileIdx}" />`);
      }
      pushXmemlMarkers(L, s.clipMarkers, "\t\t\t\t\t\t");
      L.push("\t\t\t\t\t</clipitem>");
      timelinePos += len;
    }
  }
  L.push("\t\t\t\t\t<enabled>TRUE</enabled>");
  L.push("\t\t\t\t\t<locked>FALSE</locked>");
  L.push("\t\t\t\t</track>");
  L.push("\t\t\t</video>");

  if (sources.some((s) => s.hasAudio)) {
    L.push("\t\t<audio>");
    L.push('\t\t\t\t<track TL.SQTrackShy="0" TL.SQTrackExpandedHeight="25" TL.SQTrackExpanded="0" MZ.TrackTargeted="0">');
    let an = 0;
    let audioPos = 0;
    for (const s of sources) {
      for (const clip of s.clips) {
        const len = clip.outF - clip.inF;
        // Немой источник не даёт clipitem, но его спан двигает позицию —
        // иначе звук рассинхронизируется с видео.
        if (!s.hasAudio) { audioPos += len; continue; }
        an += 1;
        L.push(`\t\t\t\t\t<clipitem id="clipitem-a${an}">`);
        L.push(`\t\t\t\t\t\t<masterclipid>masterclip-${s.fileIdx}</masterclipid>`);
        L.push(`\t\t\t\t\t\t<name>${escapeXml(s.clipNameBase)}</name>`);
        L.push("\t\t\t\t\t\t<enabled>TRUE</enabled>");
        L.push(`\t\t\t\t\t\t<duration>${s.durationFrames}</duration>`);
        L.push(rateBlock("\t\t\t\t\t"));
        L.push(`\t\t\t\t\t\t<start>${audioPos}</start>`);
        L.push(`\t\t\t\t\t\t<end>${audioPos + len}</end>`);
        L.push(`\t\t\t\t\t\t<in>${clip.inF}</in>`);
        L.push(`\t\t\t\t\t\t<out>${clip.outF}</out>`);
        L.push(`\t\t\t\t\t\t<pproTicksIn>${toTicks(clip.inF)}</pproTicksIn>`);
        L.push(`\t\t\t\t\t\t<pproTicksOut>${toTicks(clip.outF)}</pproTicksOut>`);
        L.push(`\t\t\t\t\t\t<file id="file-${s.fileIdx}" />`);
        L.push("\t\t\t\t\t</clipitem>");
        audioPos += len;
      }
    }
    L.push("\t\t\t\t\t<enabled>TRUE</enabled>");
    L.push("\t\t\t\t\t<locked>FALSE</locked>");
    L.push("\t\t\t\t</track>");
    L.push("\t\t\t</audio>");
  }

  L.push("\t\t</media>");
  L.push("\t\t<timecode>");
  L.push(rateBlock("\t\t"));
  L.push("\t\t\t<string>00:00:00:00</string>");
  L.push("\t\t\t<frame>0</frame>");
  L.push("\t\t\t<displayformat>NDF</displayformat>");
  L.push("\t\t</timecode>");
  L.push("\t</sequence>");
  L.push("</xmeml>");
  return L.join("\n");
}

// 0.18: весь плейлист — один sequence для Premiere. Порядок — из entries,
// склейки — из in/out каждого элемента, offset нарастает длительностями.
// Timebase — fps-цепочка первого элемента (Premiere берёт fps первого видео).
export interface XmemlPlaylistItemInput {
  sourcePath: string;
  clipName: string;
  durationSec: number;
  width: number;
  height: number;
  hasAudio: boolean;
  markers: XmemlMarkerInput[];
}

export interface XmemlPlaylistOptions {
  fps: number;
  seqWidth: number;
  seqHeight: number;
  sequenceName: string;
}

export function exportPlaylistToXmeml(items: XmemlPlaylistItemInput[], opts: XmemlPlaylistOptions): string {
  const { timebase, ntsc, toFrames } = xmemlFrameRate(opts.fps);
  const seqName = opts.sequenceName || "Playlist";
  const seqWidth = Math.max(1, Math.round(opts.seqWidth || 1280));
  const seqHeight = Math.max(1, Math.round(opts.seqHeight || 720));
  const sources: XmemlSourceBuild[] = items.map((it, i) => {
    const durationFrames = Math.max(1, toFrames(it.durationSec || 0));
    const { clips, clipMarkers } = splitSourceClips(it.markers, toFrames, durationFrames);
    return {
      fileIdx: i + 1,
      fileName: it.sourcePath.split(/[\\/]/).pop() || "media",
      sourcePath: it.sourcePath,
      durationFrames,
      width: Math.max(1, Math.round(it.width || seqWidth)),
      height: Math.max(1, Math.round(it.height || seqHeight)),
      hasAudio: it.hasAudio === true,
      clipNameBase: it.clipName || `Clip ${i + 1}`,
      clips,
      clipMarkers,
    };
  });
  const totalFrames = sources.reduce(
    (acc, s) => acc + s.clips.reduce((a, c) => a + (c.outF - c.inF), 0),
    0,
  );
  return buildXmemlDocument(sources, {
    timebase,
    ntsc,
    name: seqName,
    width: seqWidth,
    height: seqHeight,
    totalFrames,
  });
}

// 0.18: метаданные элементов плейлиста. Сид — известное (длительность
// из entries, probe/natural текущего); остальное добирает loader —
// скрытый video preload="metadata", без полной загрузки файлов.
// Loader инжектируется: чистые тесты без DOM, боевое — через toAssetUrl.
export interface PlaylistMetaSeed {
  durationSec?: number;
  width?: number;
  height?: number;
}

export interface PlaylistMeta {
  durationSec: number;
  width: number;
  height: number;
}

export async function resolvePlaylistMetadata(
  paths: string[],
  seeds: Record<string, PlaylistMetaSeed | undefined>,
  loadMeta: (path: string) => Promise<PlaylistMeta | null>,
): Promise<Record<string, PlaylistMeta>> {
  const out: Record<string, PlaylistMeta> = {};
  for (const p of paths) {
    const s = seeds[p] ?? {};
    const seedDur = s.durationSec ?? 0;
    const seedW = s.width ?? 0;
    const seedH = s.height ?? 0;
    if (seedDur > 0 && seedW > 0 && seedH > 0) {
      out[p] = { durationSec: seedDur, width: seedW, height: seedH };
      continue;
    }
    let loaded: PlaylistMeta | null = null;
    try {
      loaded = await loadMeta(p);
    } catch {
      loaded = null;
    }
    out[p] = {
      durationSec: seedDur > 0 ? seedDur : (loaded?.durationSec ?? 0),
      width: seedW > 0 ? seedW : (loaded?.width ?? 0),
      height: seedH > 0 ? seedH : (loaded?.height ?? 0),
    };
  }
  return out;
}

// 0.19: Review Notes — человекочитаемый список правок (фидбэк Васи Эсманова:
// продюсеры боятся XML, монтажёр в CapCut — импорта XML там нет).
// Формат: `HH:MM:SS:FF — имя: текст`, in/out-пары — `Cut START → END`,
// сортировка по времени, fps из той же цепочки, что XML timebase.
// Только EN (вердикт Белла по видимым строкам).
export interface ReviewNoteInput {
  /** tb_1794800630_73214_1: по id резка отличает черту вопроса от скобок монтажа. */
  marker_id?: string;
  kind: string;
  start_sec: number;
  end_sec: number;
  label: string;
  text: string;
  /** tb_1791583578_64923_1: автор (идёт в имя строкой reviewMarkerName). */
  author?: string;
  /** tb_1791585558_31907_1: ответ — пометка ↳ в имени. */
  reply_to?: string;
}

// Имя маркера как в XMEML (глиф + label, префикс только без label) —
// человек читает те же слова, что монтажка.
// tb_1791583578_64923_1: автор — суффиксом (виден в Premiere/EDL/txt).
// tb_1791585558_31907_1: ответ — префикс ↳ (плоский список, без дерева).
export function reviewMarkerName(kind: string, label: string, author?: string, replyTo?: string): string {
  const clean = (label || "").trim();
  const glyph = KIND_GLYPH[kind] || "";
  const base = clean ? (glyph ? `${glyph} ${clean}` : clean) : KIND_PREFIX[kind] || kind;
  const by = (author || "").trim();
  const named = by ? `${base} · ${by}` : base;
  return (replyTo || "").trim() ? `↳ ${named}` : named;
}

export function exportCommentsToText(
  markers: ReviewNoteInput[],
  fps: number,
  header?: string,
  // 0.23: ссылка на кадр у строки (таск Белла: заметки с картинками).
  // Нет колбэка или null для маркера — строка как раньше, без ссылки.
  frameNameOf?: (marker: ReviewNoteInput & { marker_id?: string }) => string | null,
  // tb_1791143015_70644_11: строка честности (fpsMismatchNote) — шапкой после header.
  honestyNote?: string | null,
): string {
  const L: string[] = [];
  if (header) L.push(header);
  if (honestyNote) L.push(honestyNote);
  const tc = (sec: number) => formatTimecode(sec, fps);
  const sorted = [...markers].sort((a, b) => a.start_sec - b.start_sec);
  const singles: ReviewNoteInput[] = [];
  const cuts = pairCuts(sorted);
  for (const { inM, outM } of cuts.pairs) L.push(`Cut ${tc(inM.start_sec)} → ${tc(outM.start_sec)}`);
  for (const orphan of cuts.orphans) L.push(`Cut ${tc(orphan.start_sec)} → end`);
  for (const m of sorted) {
    if (m.kind === "in" || m.kind === "out") continue;
    singles.push(m);
  }
  for (const m of singles) {
    const name = reviewMarkerName(m.kind, m.label, m.author, m.reply_to);
    const text = (m.text || "").trim();
    const body = text ? `${name}: ${text}` : name;
    // Диапазон — только осмысленный (>1с): дефолтные ±0.5 вокруг якоря
    // остаются точкой, иначе каждая строка шумела бы стрелкой.
    const span = m.end_sec - m.start_sec > 1 ? `${tc(m.start_sec)} → ${tc(m.end_sec)}` : tc(m.start_sec);
    const frame = frameNameOf ? frameNameOf(m) : null;
    L.push(frame ? `${span} — ${body} [frame: ${frame}]` : `${span} — ${body}`);
  }
  return L.join("\n");
}

// 0.24: маркеры для DaVinci Resolve. XMEML-маркеры (<marker>/<pproColor> —
// диалект Premiere) DaVinci молча игнорит: в его собственном экспорте
// <comments/> пустые. Штатный ввоз — Timelines > Import > Timeline Markers
// from EDL, диалект от сотрудника BMD:
//   001  001      V     C   00:00:04:00 00:00:04:01 ... |C:ResolveColorBlue |M:text |D:300
// События точечные (1 кадр), длительность — через |D: в кадрах.
export interface EdlMarkerInput {
  /** tb_1794800630_73214_1: см. ReviewNoteInput.marker_id. */
  marker_id?: string;
  kind: string;
  start_sec: number;
  end_sec: number;
  label: string;
  text: string;
  /** tb_1791583578_64923_1: автор (идёт в note; EDL строго ASCII). */
  author?: string;
  /** tb_1791585558_31907_1: ответ — пометка ↳ в note. */
  reply_to?: string;
}

// Цвета палитры DaVinci (порядок как в UI): Blue Cyan Green Yellow Red Pink
// Purple Fuchsia Rose Lavender Sky Mint Lemon Sand Cocoa Cream.
const KIND_RESOLVE_COLOR: Record<string, string> = {
  favorite: "Green",
  comment: "Blue",
  negative: "Red",
  in: "Yellow",
  out: "Yellow",
  chat: "Cyan",
  note: "Blue",
};

export function resolveMarkerColor(kind: string): string {
  return KIND_RESOLVE_COLOR[kind] ?? "Blue";
}

// 0.24.1: EDL — строго ASCII. Resolve игнорит не-латиницу в маркерах
// (форум BMD: лечится ничем, только латиница), а Premiere читает UTF-8
// TITLE как Latin-1 (муджибейк ÂÎ вместо ДО). Кириллицу транслитерируем
// (читаемо: ДО → DO), остальное — NFKD-strip.
const CYRILLIC_TO_LATIN: Record<string, string> = {
  А: "A", а: "a", Б: "B", б: "b", В: "V", в: "v", Г: "G", г: "g",
  Д: "D", д: "d", Е: "E", е: "e", Ё: "Yo", ё: "yo", Ж: "Zh", ж: "zh",
  З: "Z", з: "z", И: "I", и: "i", Й: "Y", й: "y", К: "K", к: "k",
  Л: "L", л: "l", М: "M", м: "m", Н: "N", н: "n", О: "O", о: "o",
  П: "P", п: "p", Р: "R", р: "r", С: "S", с: "s", Т: "T", т: "t",
  У: "U", у: "u", Ф: "F", ф: "f", Х: "Kh", х: "kh", Ц: "Ts", ц: "ts",
  Ч: "Ch", ч: "ch", Ш: "Sh", ш: "sh", Щ: "Shch", щ: "shch",
  Ъ: "", ъ: "", Ы: "Y", ы: "y", Ь: "", ь: "",
  Э: "E", э: "e", Ю: "Yu", ю: "yu", Я: "Ya", я: "ya",
  І: "I", і: "i", Ї: "Yi", ї: "yi", Є: "Ye", є: "ye", Ґ: "G", ґ: "g",
  Ў: "U", ў: "u",
};

export function edlAscii(value: string | null | undefined): string {
  const mapped = String(value ?? "").replace(/[\u0400-\u052f]/g, (ch) => CYRILLIC_TO_LATIN[ch] ?? "");
  return mapped
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^\x20-\x7e]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

// |M: — без разделителя | и переводов строк: ломают разбор DaVinci.
// Плюс edlAscii: только латиница (см. выше).
export function sanitizeEdlNote(value: string | null | undefined): string {
  return edlAscii(String(value ?? "").replace(/\|/g, "/").replace(/[\r\n\t]+/g, " "));
}

export interface EdlExportOpts {
  /** Reel-имя источника (дефолт AX — одиночный файл). */
  reel?: string;
  /** Сдвиг REC-таймлайна в секундах (плейлист: склейка подряд). SRC не трогает. */
  recOffsetSec?: number;
  /** Стартовый номер события (плейлист: сквозная нумерация). */
  startNum?: number;
  /** false — без TITLE/FCM-шапки (плейлист: шапка одна на документ). */
  header?: boolean;
}

type EdlEvent = { start: number; end: number; kind: string; name: string };

// in/out-пары — одно событие диапазоном (как Cut-строки в .txt),
// остальное — точечные события; сирота-in — точка.
function computeEdlEvents(sorted: EdlMarkerInput[]): EdlEvent[] {
  const singles: EdlMarkerInput[] = [];
  const spans: { start: number; end: number }[] = [];
  const cuts = pairCuts(sorted);
  for (const { inM, outM } of cuts.pairs) spans.push({ start: inM.start_sec, end: outM.start_sec });
  // сирота-in — точечный Cut (как в .txt: "Cut X → end", конца не знаем).
  for (const orphan of cuts.orphans) spans.push({ start: orphan.start_sec, end: orphan.start_sec });
  for (const m of sorted) {
    if (m.kind === "in" || m.kind === "out") continue;
    singles.push(m);
  }
  return [
    ...spans.map((s) => ({ start: s.start, end: s.end, kind: "in", name: "Cut" })),
    ...singles.map((m) => {
      // EDL строго ASCII: ↳ не переживёт edlAscii — пометка ответа ">> ".
      const name = reviewMarkerName(m.kind, m.label, m.author, m.reply_to).replace(/^↳ /, ">> ");
      const text = (m.text || "").trim();
      return { start: m.start_sec, end: m.end_sec, kind: m.kind, name: text ? `${name}: ${text}` : name };
    }),
  ].sort((a, b) => a.start - b.start);
}

export interface EdlPlaylistFile {
  reel: string;
  markers: EdlMarkerInput[];
  fps: number;
  recOffsetSec: number;
}

// Плейлист одним EDL: шапка одна, нумерация сквозная, SRC — родные
// таймкоды файла, REC — сквозная лента со сдвигом, reel — файл.
export function exportPlaylistToEdl(files: EdlPlaylistFile[], title?: string): string {
  const L: string[] = [`TITLE: ${edlAscii(title) || "Mark Player playlist"}`, "FCM: NON-DROP FRAME", ""];
  let num = 1;
  for (const f of files) {
    const body = exportMarkersToEdl(f.markers, f.fps, undefined, {
      reel: f.reel,
      recOffsetSec: f.recOffsetSec,
      startNum: num,
      header: false,
    });
    if (body) L.push(body);
    num += computeEdlEvents([...f.markers].sort((a, b) => a.start_sec - b.start_sec)).length;
  }
  return L.join("\n");
}

export function exportMarkersToEdl(markers: EdlMarkerInput[], fps: number, title?: string, opts?: EdlExportOpts): string {
  const safeFps = Number.isFinite(fps) && fps > 0 ? fps : 25;
  // Поле reel — 9 знаков (как AX + 7 пробелов у одиночного): дефолтный
  // вывод байт-в-байт совпадает со старым.
  const reel = (opts?.reel || "AX").slice(0, 9).padEnd(9);
  const recOffset = Number.isFinite(opts?.recOffsetSec) ? (opts?.recOffsetSec as number) : 0;
  const startNum = Number.isFinite(opts?.startNum) ? Math.max(1, Math.floor(opts?.startNum as number)) : 1;
  const L: string[] = opts?.header === false
    ? []
    : [`TITLE: ${edlAscii(title) || "Mark Player markers"}`, "FCM: NON-DROP FRAME", ""];
  const sorted = [...markers].sort((a, b) => a.start_sec - b.start_sec);
  const events = computeEdlEvents(sorted);
  events.forEach((e, i) => {
    const num = String(startNum + i).padStart(3, "0");
    const startSec = Math.max(0, e.start);
    const durFrames = Math.max(1, Math.round(Math.max(0, e.end - e.start) * safeFps));
    // 0.24.1: out строго > in (нулевую длительность парсеры дропают молча).
    const tcIn = formatTimecode(startSec, safeFps);
    const tcOut = formatTimecode(startSec + durFrames / safeFps, safeFps);
    const recIn = formatTimecode(Math.max(0, startSec + recOffset), safeFps);
    const recOut = formatTimecode(Math.max(0, startSec + recOffset + durFrames / safeFps), safeFps);
    // Коммент — формой как нативный экспорт маркеров Resolve:
    // текст, затем пайпы. Один note и в тексте, и в |M:|.
    const note = (sanitizeEdlNote(e.name) || e.kind).slice(0, 255);
    L.push(`${num}  ${reel}V     C        ${tcIn} ${tcOut} ${recIn} ${recOut}`);
    L.push(`* ${note} |C:ResolveColor${resolveMarkerColor(e.kind)} |M:${note} |D:${durFrames}`);
  });
  return L.join("\n");
}

// XMEML v4 export for Adobe Premiere Pro import.
// Mirrors scripts/cut_xml_export.py (battle-tested 2026-07-15, RECON_XML_EXPORT_PREMIERE_v4):
// <sequence> directly under <xmeml>, ~15-field clipitems, pproTicks,
// markers inside clipitem, file://localhost pathurl, out=-1 for point markers.
// 0.18: shared core below (splitSourceClips/buildXmemlDocument) serves single + playlist.
// [signal: xmeml v4 каркас] [project: cut-player]
export function exportMarkersToXmeml(markers: XmemlMarkerInput[], opts: XmemlExportOptions): string {
  const { timebase, ntsc, toFrames, toTicks } = xmemlFrameRate(opts.fps);
  const rateBlock = (indent: string) =>
    `${indent}<rate>\n${indent}\t<timebase>${timebase}</timebase>\n${indent}\t<ntsc>${ntsc}</ntsc>\n${indent}</rate>`;

  const durationFrames = Math.max(1, toFrames(opts.durationSec || 0));
  const fileName = opts.sourcePath.split(/[\\/]/).pop() || "media";
  const seqName = opts.sequenceName || "Review";
  // 0.10.25: dims сиквенса — probe ?? naturalSize ?? 1280×720.
  const seqWidth = Math.max(1, Math.round(opts.width || opts.naturalWidth || 1280));
  const seqHeight = Math.max(1, Math.round(opts.height || opts.naturalHeight || 720));

  // 0.18: парсинг — общий splitSourceClips (тот же код, что был здесь inline).
  const { clips, clipMarkers } = splitSourceClips(markers, toFrames, durationFrames);

  const L: string[] = [];
  L.push('<?xml version="1.0" encoding="UTF-8"?>');
  L.push("<!DOCTYPE xmeml>");
  L.push('<xmeml version="4">');
  L.push(`\t<sequence id="sequence-playerlab">`);
  L.push(`\t\t<duration>${durationFrames}</duration>`);
  L.push(rateBlock("\t\t"));
  L.push(`\t\t<name>${escapeXml(seqName)}</name>`);
  L.push("\t\t<media>");
  L.push("\t\t\t<video>");
  L.push("\t\t\t\t<format>");
  L.push("\t\t\t\t\t<samplecharacteristics>");
  L.push(rateBlock("\t\t\t\t\t"));
    L.push(`\t\t\t\t\t\t<width>${seqWidth}</width>`);
    L.push(`\t\t\t\t\t\t<height>${seqHeight}</height>`);
    L.push("\t\t\t\t\t\t<anamorphic>FALSE</anamorphic>");
    L.push("\t\t\t\t\t\t<pixelaspectratio>square</pixelaspectratio>");
    L.push("\t\t\t\t\t\t<fielddominance>none</fielddominance>");
    L.push("\t\t\t\t\t</samplecharacteristics>");
    L.push("\t\t\t\t</format>");
  L.push('\t\t\t\t<track TL.SQTrackShy="0" TL.SQTrackExpandedHeight="55" TL.SQTrackExpanded="0" MZ.TrackTargeted="1">');

  let timelinePos = 0;
  clips.forEach((clip, idx) => {
    const n = idx + 1;
    L.push(`\t\t\t\t\t<clipitem id="clipitem-${n}">`);
    L.push("\t\t\t\t\t\t<masterclipid>masterclip-1</masterclipid>");
    L.push(`\t\t\t\t\t\t<name>${escapeXml(seqName)} ${n}</name>`);
    L.push("\t\t\t\t\t\t<enabled>TRUE</enabled>");
    L.push(`\t\t\t\t\t\t<duration>${durationFrames}</duration>`);
    L.push(rateBlock("\t\t\t\t\t"));
    L.push(`\t\t\t\t\t\t<start>${timelinePos}</start>`);
    L.push(`\t\t\t\t\t\t<end>${timelinePos + (clip.outF - clip.inF)}</end>`);
    L.push(`\t\t\t\t\t\t<in>${clip.inF}</in>`);
    L.push(`\t\t\t\t\t\t<out>${clip.outF}</out>`);
    L.push(`\t\t\t\t\t\t<pproTicksIn>${toTicks(clip.inF)}</pproTicksIn>`);
    L.push(`\t\t\t\t\t\t<pproTicksOut>${toTicks(clip.outF)}</pproTicksOut>`);
    L.push("\t\t\t\t\t\t<alphatype>none</alphatype>");
    L.push("\t\t\t\t\t\t<pixelaspectratio>square</pixelaspectratio>");
    L.push("\t\t\t\t\t\t<anamorphic>FALSE</anamorphic>");
    if (idx === 0) {
      L.push('\t\t\t\t\t\t<file id="file-1">');
      L.push(`\t\t\t\t\t\t\t<name>${escapeXml(fileName)}</name>`);
      L.push(`\t\t\t\t\t\t\t<pathurl>file://localhost${escapeXml(opts.sourcePath)}</pathurl>`);
      L.push(rateBlock("\t\t\t\t\t\t"));
      L.push(`\t\t\t\t\t\t\t<duration>${durationFrames}</duration>`);
      L.push("\t\t\t\t\t\t\t<timecode>");
      L.push(rateBlock("\t\t\t\t\t\t\t"));
      L.push("\t\t\t\t\t\t\t\t<string>00:00:00:00</string>");
      L.push("\t\t\t\t\t\t\t\t<frame>0</frame>");
      L.push("\t\t\t\t\t\t\t\t<displayformat>NDF</displayformat>");
      L.push("\t\t\t\t\t\t\t</timecode>");
      L.push("\t\t\t\t\t\t\t<media>");
      L.push("\t\t\t\t\t\t\t\t<video>");
      L.push("\t\t\t\t\t\t\t\t\t<samplecharacteristics>");
      L.push(rateBlock("\t\t\t\t\t\t\t\t\t"));
      L.push(`\t\t\t\t\t\t\t\t\t\t<width>${seqWidth}</width>`);
      L.push(`\t\t\t\t\t\t\t\t\t\t<height>${seqHeight}</height>`);
      L.push("\t\t\t\t\t\t\t\t\t\t<anamorphic>FALSE</anamorphic>");
      L.push("\t\t\t\t\t\t\t\t\t\t<pixelaspectratio>square</pixelaspectratio>");
      L.push("\t\t\t\t\t\t\t\t\t\t<fielddominance>none</fielddominance>");
      L.push("\t\t\t\t\t\t\t\t\t</samplecharacteristics>");
      L.push("\t\t\t\t\t\t\t\t</video>");
      if (opts.hasAudio) {
        // Probe carries only the audio codec flag, not samplerate/depth:
        // standard 48kHz/16-bit/stereo assumed (follow-up: extend probe).
        L.push("\t\t\t\t\t\t\t\t<audio>");
        L.push("\t\t\t\t\t\t\t\t\t<samplecharacteristics>");
        L.push("\t\t\t\t\t\t\t\t\t\t<depth>16</depth>");
        L.push("\t\t\t\t\t\t\t\t\t\t<samplerate>48000</samplerate>");
        L.push("\t\t\t\t\t\t\t\t\t</samplecharacteristics>");
        L.push("\t\t\t\t\t\t\t\t\t<channelcount>2</channelcount>");
        L.push("\t\t\t\t\t\t\t\t</audio>");
      }
      L.push("\t\t\t\t\t\t\t</media>");
      L.push("\t\t\t\t\t\t</file>");
    } else {
      L.push('\t\t\t\t\t\t<file id="file-1" />');
    }
    for (const cm of clipMarkers) {
      L.push("\t\t\t\t\t\t<marker>");
      L.push(`\t\t\t\t\t\t\t<comment>${escapeXml(cm.comment)}</comment>`);
      L.push(`\t\t\t\t\t\t\t<name>${escapeXml(cm.name)}</name>`);
      L.push(`\t\t\t\t\t\t\t<in>${cm.inF}</in>`);
      L.push(`\t\t\t\t\t\t\t<out>${cm.outF}</out>`);
      // 0.10.27: цвет маркера (порядок полей как у Premiere: после out).
      if (cm.color !== null) L.push(`\t\t\t\t\t\t\t<pproColor>${cm.color}</pproColor>`);
      L.push("\t\t\t\t\t\t</marker>");
    }
    L.push("\t\t\t\t\t</clipitem>");
    timelinePos += clip.outF - clip.inF;
  });
  L.push("\t\t\t\t\t<enabled>TRUE</enabled>");
  L.push("\t\t\t\t\t<locked>FALSE</locked>");
  L.push("\t\t\t\t</track>");
  L.push("\t\t\t</video>");

  if (opts.hasAudio) {
    L.push("\t\t\t<audio>");
    L.push('\t\t\t\t<track TL.SQTrackShy="0" TL.SQTrackExpandedHeight="25" TL.SQTrackExpanded="0" MZ.TrackTargeted="0">');
    let audioPos = 0;
    clips.forEach((clip, idx) => {
      const n = idx + 1;
      L.push(`\t\t\t\t\t<clipitem id="clipitem-a${n}">`);
      L.push("\t\t\t\t\t\t<masterclipid>masterclip-1</masterclipid>");
      L.push(`\t\t\t\t\t\t<name>${escapeXml(seqName)} ${n}</name>`);
      L.push("\t\t\t\t\t\t<enabled>TRUE</enabled>");
      L.push(`\t\t\t\t\t\t<duration>${durationFrames}</duration>`);
      L.push(rateBlock("\t\t\t\t\t"));
      L.push(`\t\t\t\t\t\t<start>${audioPos}</start>`);
      L.push(`\t\t\t\t\t\t<end>${audioPos + (clip.outF - clip.inF)}</end>`);
      L.push(`\t\t\t\t\t\t<in>${clip.inF}</in>`);
      L.push(`\t\t\t\t\t\t<out>${clip.outF}</out>`);
      L.push(`\t\t\t\t\t\t<pproTicksIn>${toTicks(clip.inF)}</pproTicksIn>`);
      L.push(`\t\t\t\t\t\t<pproTicksOut>${toTicks(clip.outF)}</pproTicksOut>`);
      L.push('\t\t\t\t\t\t<file id="file-1" />');
      L.push("\t\t\t\t\t</clipitem>");
      audioPos += clip.outF - clip.inF;
    });
    L.push("\t\t\t\t\t<enabled>TRUE</enabled>");
    L.push("\t\t\t\t\t<locked>FALSE</locked>");
    L.push("\t\t\t\t</track>");
    L.push("\t\t\t</audio>");
  }

  L.push("\t\t</media>");
  L.push("\t\t<timecode>");
  L.push(rateBlock("\t\t"));
  L.push("\t\t\t<string>00:00:00:00</string>");
  L.push("\t\t\t<frame>0</frame>");
  L.push("\t\t\t<displayformat>NDF</displayformat>");
  L.push("\t\t</timecode>");
  L.push("\t</sequence>");
  L.push("</xmeml>");
  return L.join("\n");
}
