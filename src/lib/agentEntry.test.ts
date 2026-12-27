import { describe, expect, it } from "vitest";
import readme from "../../README.md?raw";
import manifestDoc from "../../docs/AGENT_DATA_MANIFEST.md?raw";
import playerCtl from "../../scripts/player_ctl.py?raw";
import { buildUIManifest } from "./uiManifest";

// tb_1798117622_43948_1: вход агента в плеер на одном каноническом пути.
// Все пути в документах плеера пишутся ОТ КОРНЯ player_playground (в публичном
// репозитории mark-player это корень репозитория), поэтому они верны и в
// монорепо VETKA, и снаружи. Тест читает те же файлы, что увидит чужой агент.

// AGENTS.md ищем глобом: пока файла нет, это пустая строка, а не ошибка импорта —
// тест падает утверждением, а не загрузкой.
const agentsFiles = import.meta.glob("../../AGENTS.md", {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>;
const agentsMd: string = agentsFiles["../../AGENTS.md"] ?? "";

const existingFiles = new Set(
  Object.keys(import.meta.glob(["../../*.md", "../../docs/*.md", "../../scripts/*.py"])),
);

const LAUNCH = "python3 scripts/player_ctl.py launch";
const PATH_RE = /(?:docs|scripts)\/[A-Za-z0-9_./-]+\.(?:md|py|sh)/g;

function referencedPaths(text: string): string[] {
  return [...new Set(text.match(PATH_RE) ?? [])];
}

describe("AGENTS.md: вход чужого агента в корне плеера", () => {
  it("файл лежит в корне и называет одну команду запуска", () => {
    expect(agentsMd.length).toBeGreaterThan(0);
    expect(agentsMd.includes(LAUNCH)).toBe(true);
  });

  it("указывает манифест данных и плейлист-вопрос путями от корня", () => {
    expect(agentsMd.includes("docs/AGENT_DATA_MANIFEST.md")).toBe(true);
    expect(agentsMd.includes("docs/QUESTION_PLAYLIST.md")).toBe(true);
    expect(agentsMd.includes("scripts/player_ctl.py")).toBe(true);
  });

  it("запрещает open -a и управление через GUI", () => {
    expect(/Do not use `open -a/.test(agentsMd)).toBe(true);
    expect(/GUI/.test(agentsMd)).toBe(true);
  });

  it("говорит про ack, таймаут и коды выхода 4 и 6", () => {
    expect(/ack/.test(agentsMd)).toBe(true);
    expect(/timeout/i.test(agentsMd)).toBe(true);
    expect(/exit code 4/i.test(agentsMd)).toBe(true);
    expect(/exit code 6/i.test(agentsMd)).toBe(true);
  });

  it("честно про платформы: macOS проверен, Windows и Linux названы с оговоркой", () => {
    expect(/macOS/.test(agentsMd)).toBe(true);
    expect(/Windows/.test(agentsMd)).toBe(true);
    expect(/Linux/.test(agentsMd)).toBe(true);
    expect(/not verified|not tested|untested/i.test(agentsMd)).toBe(true);
  });

  it("не просит обходить защиту ОС: установку делает человек", () => {
    expect(/tell the human/i.test(agentsMd)).toBe(true);
  });

  it("не тащит префикс монорепо в команды: player_playground/ только с пометкой VETKA", () => {
    const lines = agentsMd.split("\n").filter((line) => line.includes("player_playground/"));
    expect(lines.filter((line) => !line.includes("VETKA"))).toEqual([]);
    expect(agentsMd.split("\n").filter((line) => /python3\s+player_playground\//.test(line))).toEqual([]);
  });
});

describe("пути в документах плеера существуют от корня плеера", () => {
  for (const [name, text] of [
    ["AGENTS.md", agentsMd],
    ["README.md", readme],
    ["docs/AGENT_DATA_MANIFEST.md", manifestDoc],
  ] as const) {
    it(`${name}: каждая ссылка docs/ и scripts/ ведёт на существующий файл`, () => {
      const missing = referencedPaths(text).filter((p) => !existingFiles.has(`../../${p}`));
      expect(missing).toEqual([]);
    });
  }

  it("команды python3 в манифесте и скрипте без префикса player_playground/", () => {
    const bad = (text: string) => text.split("\n").filter((line) => /python3\s+player_playground\//.test(line));
    expect(bad(manifestDoc)).toEqual([]);
    expect(bad(playerCtl)).toEqual([]);
  });

  it("упоминание player_playground/ в манифесте только с пометкой монорепо VETKA", () => {
    const lines = manifestDoc.split("\n").filter((line) => line.includes("player_playground/"));
    const unmarked = lines.filter((line) => !line.includes("VETKA"));
    expect(unmarked).toEqual([]);
  });

  it("манифест не отсылает к внутренним протоколам и инструментам VETKA", () => {
    expect(manifestDoc.includes("scripts/release/add_tool.sh")).toBe(false);
    expect(manifestDoc.includes("218_ph_CUT_CATALOG")).toBe(false);
    expect(manifestDoc.includes("RECON_PLAYER_FOR_AGENT")).toBe(false);
  });

  it("раздел с командой остаётся в первых 30 строках манифеста", () => {
    const head = manifestDoc.split("\n").slice(0, 30).join("\n");
    expect(head.includes("hpdm-playerctl")).toBe(true);
    expect(manifestDoc.includes(LAUNCH)).toBe(true);
  });

  it("скрипт ссылается на манифест путём от корня плеера", () => {
    const header = playerCtl.split("\n").slice(0, 25).join("\n");
    expect(header.includes("player_playground/")).toBe(false);
    expect(header.includes("docs/AGENT_DATA_MANIFEST.md")).toBe(true);
  });
});

describe("README: вход агента виден с первой страницы GitHub", () => {
  it("ссылка на манифест ведёт в docs/ от корня", () => {
    expect(readme.includes("](docs/AGENT_DATA_MANIFEST.md)")).toBe(true);
    expect(readme.includes("player_playground/docs")).toBe(false);
  });

  it("ссылка на AGENTS.md есть", () => {
    expect(readme.includes("](AGENTS.md)")).toBe(true);
  });
});

describe("манифест приложения: блок входа агента", () => {
  it("entry называет AGENTS.md, скрипт и команду, и всё это существует", () => {
    const manifest = buildUIManifest("0.0.0", []) as unknown as { entry?: Record<string, string> };
    expect(manifest.entry).toEqual({
      agentsMd: "AGENTS.md",
      cli: "scripts/player_ctl.py",
      launch: LAUNCH,
    });
    expect(existingFiles.has("../../scripts/player_ctl.py")).toBe(true);
    expect(agentsMd.includes(manifest.entry?.launch ?? "no-launch")).toBe(true);
  });
});
