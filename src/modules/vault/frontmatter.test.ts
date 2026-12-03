import { describe, expect, test } from "bun:test";
import { asString, parseNote, readPath } from "./frontmatter";

describe("parseNote", () => {
  test("parses the real shape of a ficha, nesting included", () => {
    const note = parseNote(
      [
        "---",
        "tipo: video",
        "fecha: 2026-11-01",
        'titulo: "La final soñada Gen.G vs T1 puede pasar: así quedaron los cuartos"',
        "cuenta: principal",
        "formato: previa",
        "series: [worlds-2026]",
        "hashtags: [leagueoflegends, lol, kaisa, axelsine]",
        "voz: tts-dui",
        'archivo: "CapCut\\\\Videos\\\\Previa cuartos.mp4"',
        "duracion_s: 232",
        "experimento: null",
        'url: "https://www.tiktok.com/@axelsine13/video/7703357917159853313"',
        "stats:",
        '  actualizado: "2026-11-16"',
        "  corte_dias: 14",
        "  tiktok:",
        '    id: "7703357917159853313"',
        "    vistas: 11897",
        "    guardados: null",
        "  instagram:",
        '    id: "18104963516535608"',
        "---",
        "",
        "# Guion",
        "Cuerpo de la nota.",
      ].join("\n"),
    );

    expect(note).not.toBeNull();
    const fm = note!.frontmatter;
    expect(fm.tipo).toBe("video");
    // Una fecha NO es un número: 2026-11-01 tiene que quedarse como texto.
    expect(fm.fecha).toBe("2026-11-01");
    // El título lleva dos puntos dentro: el corte es en el PRIMER ": ".
    expect(fm.titulo).toBe(
      "La final soñada Gen.G vs T1 puede pasar: así quedaron los cuartos",
    );
    expect(fm.series).toEqual(["worlds-2026"]);
    expect(fm.hashtags).toEqual(["leagueoflegends", "lol", "kaisa", "axelsine"]);
    expect(fm.archivo).toBe("CapCut\\Videos\\Previa cuartos.mp4");
    expect(fm.duracion_s).toBe(232);
    expect(fm.experimento).toBeNull();
    expect(note!.body).toContain("# Guion");
  });

  test("keeps long ids as text so they do not lose precision", () => {
    // Un id de TikTok son 19 dígitos: como Number se redondea y deja de
    // emparejar. Va entre comillas en el vault, y además el parser no
    // convierte números de más de 15 dígitos.
    const note = parseNote(
      ["---", "a: 7703357917159853313", 'b: "7703357917159853313"', "---", ""].join("\n"),
    );
    expect(note!.frontmatter.a).toBe("7703357917159853313");
    expect(note!.frontmatter.b).toBe("7703357917159853313");
  });

  test("reads nested paths and ignores what it does not understand", () => {
    const note = parseNote(
      [
        "---",
        "stats:",
        "  tiktok:",
        '    id: "123"',
        "esto no es una clave valida",
        "ok: 1",
        "---",
        "",
      ].join("\n"),
    );
    expect(readPath(note!.frontmatter, "stats.tiktok.id")).toBe("123");
    expect(readPath(note!.frontmatter, "stats.instagram.id")).toBeUndefined();
    expect(readPath(note!.frontmatter, "stats.tiktok.id.nope")).toBeUndefined();
    // Una línea rara no aborta el parseo del resto.
    expect(note!.frontmatter.ok).toBe(1);
  });

  test("quoted values win over the null keyword", () => {
    const note = parseNote(['---', 'a: null', 'b: "null"', "---", ""].join("\n"));
    expect(note!.frontmatter.a).toBeNull();
    expect(note!.frontmatter.b).toBe("null");
  });

  test("a note without frontmatter is not an error", () => {
    expect(parseNote("# Solo prosa\n")).toBeNull();
    expect(parseNote("---\nsin cierre\n")).toBeNull();
  });

  test("CRLF files parse the same", () => {
    const note = parseNote("---\r\ntipo: video\r\n---\r\n\r\ncuerpo\r\n");
    expect(note!.frontmatter.tipo).toBe("video");
  });
});

describe("asString", () => {
  test("normalises to a non-empty string or null", () => {
    expect(asString("  hola  ")).toBe("hola");
    expect(asString("")).toBeNull();
    expect(asString(null)).toBeNull();
    expect(asString(undefined)).toBeNull();
    expect(asString(232)).toBe("232");
    expect(asString(["a"])).toBeNull();
  });
});


describe("parseNote: claves con letras no ASCII", () => {
  test("a key like `reacción:` closes the previous map instead of leaking into it", () => {
    const note = parseNote(
      ["---", "stats:", "  tiktok:", "    views: 1", "reacción:", "  id: 555", "---", ""].join("\n"),
    );
    expect(readPath(note!.frontmatter, "stats.tiktok.id")).toBeUndefined();
    expect(readPath(note!.frontmatter, "reacción.id")).toBe(555);
  });
});
