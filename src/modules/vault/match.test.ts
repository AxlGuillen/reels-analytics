import { describe, expect, test } from "bun:test";
import { matchFichas, similarity, type Candidate, type Ficha } from "./match";

const ficha = (overrides: Partial<Ficha> & { path: string }): Ficha => ({
  titulo: null,
  cuenta: "principal",
  formato: null,
  voz: null,
  experimento: null,
  estado: "publicado",
  publishedOn: "2026-11-27",
  tiktokId: null,
  instagramId: null,
  reelsIds: [],
  frontmatter: {},
  ...overrides,
});

const candidate = (overrides: Partial<Candidate> & { externalId: string }): Candidate => ({
  videoId: `uuid-${overrides.externalId}`,
  platform: "tiktok",
  accountId: "acc-principal",
  handle: "axelsine13",
  caption: null,
  publishedOn: "2026-11-27",
  ...overrides,
});

describe("similarity", () => {
  test("separates titles that share almost every word", () => {
    // El caso real: las guías de build se llaman igual salvo el campeón, así
    // que los bigramas (que pesan el orden) son los que las distinguen.
    const jhin = "Lo que arma el mejor Jhin del mundo según contra quién juega";
    const swain = "Lo que arma el mejor Swain support del mundo según contra quién juega";
    expect(similarity(jhin, jhin)).toBe(1);
    expect(similarity(jhin, swain)).toBeLessThan(0.9);
    expect(similarity(jhin, swain)).toBeGreaterThan(0.5);
  });

  test("ignores accents, case and punctuation", () => {
    expect(similarity("Así decide su build", "asi decide su build!!")).toBe(1);
  });

  test("empty text scores zero instead of throwing", () => {
    expect(similarity("", "algo")).toBe(0);
    expect(similarity("algo", "")).toBe(0);
  });
});

describe("matchFichas", () => {
  test("exact id wins and a cross-posted ficha yields one row per platform", () => {
    const f = ficha({
      path: "2026-11/previa.md",
      titulo: "Previa de cuartos",
      tiktokId: "7703357917159853313",
      instagramId: "18104963516535608",
    });
    const report = matchFichas(
      [f],
      [
        candidate({ externalId: "7703357917159853313" }),
        candidate({
          externalId: "18104963516535608",
          platform: "instagram",
          accountId: "acc-ig",
        }),
        candidate({ externalId: "otro" }),
      ],
    );
    expect(report.matches).toHaveLength(2);
    expect(report.matches.map((m) => m.platform).sort()).toEqual([
      "instagram",
      "tiktok",
    ]);
    expect(report.matches.every((m) => m.matchedBy === "stats_id")).toBe(true);
    expect(report.matches.every((m) => m.confidence === 1)).toBe(true);
    expect(report.unmatched).toHaveLength(0);
  });

  test("an id the catalog does not have falls through to fuzzy", () => {
    const report = matchFichas(
      [
        ficha({
          path: "a.md",
          titulo: "Lo que arma el mejor Swain support del mundo",
          tiktokId: "id-que-no-existe",
        }),
      ],
      [
        candidate({
          externalId: "v1",
          caption: "Lo que arma el mejor Swain support del mundo #lolsito #swain",
        }),
      ],
    );
    expect(report.matches).toHaveLength(1);
    expect(report.matches[0].matchedBy).toBe("fuzzy");
    expect(report.matches[0].externalId).toBe("v1");
  });

  test("the caption's hashtags do not drag the score down", () => {
    const report = matchFichas(
      [ficha({ path: "a.md", titulo: "Udyr cumple 17 años" })],
      [
        candidate({
          externalId: "v1",
          caption:
            "Udyr cumple 17 años #cumplelolero #leagueoflegends #lol #udyr #axelsine #humor #viral",
        }),
      ],
    );
    expect(report.matches[0].confidence).toBe(1);
  });

  test("two near-identical candidates are reported as ambiguous, not guessed", () => {
    // "Top 5 jugadas del día N" sale cada día: sin margen, el emparejado
    // sería una moneda al aire y contaminaría el experimento para siempre.
    const report = matchFichas(
      [
        ficha({
          path: "top5.md",
          cuenta: "valorant",
          titulo: "Top 5 jugadas del día 12 del SoloQ de Valorant",
          publishedOn: "2026-11-28",
        }),
      ],
      [
        candidate({
          externalId: "v11",
          handle: "axelsine.valo",
          caption: "Top 5 jugadas del día 11 del SoloQ de Valorant",
          publishedOn: "2026-11-27",
        }),
        candidate({
          externalId: "v13",
          handle: "axelsine.valo",
          caption: "Top 5 jugadas del día 13 del SoloQ de Valorant",
          publishedOn: "2026-11-29",
        }),
      ],
      { cuentaToHandle: { valorant: "axelsine.valo" } },
    );
    expect(report.matches).toHaveLength(0);
    expect(report.ambiguous).toHaveLength(1);
    expect(report.ambiguous[0].options).toHaveLength(2);
    expect(report.ambiguous[0].ficha.path).toBe("top5.md");
  });

  test("only candidates of the ficha's own account and date window compete", () => {
    const report = matchFichas(
      [ficha({ path: "a.md", cuenta: "secundaria", titulo: "Tu app de builds te dice lo mismo" })],
      [
        // Mismo título, pero es la cuenta principal: no debe ganar.
        candidate({ externalId: "mal", caption: "Tu app de builds te dice lo mismo" }),
        candidate({
          externalId: "bien",
          handle: "axelsine",
          caption: "Tu app de builds te dice lo mismo que la tienda de Riot",
        }),
        // Mismo título y cuenta, pero dos semanas después.
        candidate({
          externalId: "tarde",
          handle: "axelsine",
          caption: "Tu app de builds te dice lo mismo",
          publishedOn: "2026-12-11",
        }),
      ],
    );
    expect(report.matches).toHaveLength(1);
    expect(report.matches[0].externalId).toBe("bien");
  });

  test("when two fichas claim one video, the most confident keeps it", () => {
    const exacta = ficha({ path: "exacta.md", titulo: "Algo", tiktokId: "v1" });
    const parecida = ficha({ path: "parecida.md", titulo: "Algo" });
    const report = matchFichas(
      [parecida, exacta],
      [candidate({ externalId: "v1", caption: "Algo" })],
    );
    expect(report.matches).toHaveLength(1);
    expect(report.matches[0].ficha.path).toBe("exacta.md");
    expect(report.matches[0].matchedBy).toBe("stats_id");
    expect(report.unmatched.map((u) => u.ficha.path)).toEqual(["parecida.md"]);
    expect(report.unmatched[0].reason).toContain("exacta.md");
  });

  test("says why a ficha could not be matched", () => {
    const report = matchFichas(
      [
        ficha({ path: "sin-cuenta.md", cuenta: null, titulo: "x" }),
        ficha({ path: "sin-fecha.md", publishedOn: null, titulo: "x" }),
        ficha({ path: "sin-titulo.md", titulo: null }),
        ficha({ path: "sin-parecido.md", titulo: "Un titulo que no existe" }),
      ],
      [candidate({ externalId: "v1", caption: "Nada que ver con eso" })],
    );
    expect(report.matches).toHaveLength(0);
    const reasons = new Map(report.unmatched.map((u) => [u.ficha.path, u.reason]));
    expect(reasons.get("sin-cuenta.md")).toContain("cuenta");
    expect(reasons.get("sin-fecha.md")).toContain("fecha");
    expect(reasons.get("sin-titulo.md")).toContain("título");
    expect(reasons.get("sin-parecido.md")).toContain("parece");
  });

  test("reels_id written back by a previous run matches without a platform", () => {
    const report = matchFichas(
      [ficha({ path: "a.md", titulo: "x", reelsIds: ["18104963516535608"] })],
      [
        candidate({
          externalId: "18104963516535608",
          platform: "instagram",
          caption: "lo que sea",
        }),
      ],
    );
    expect(report.matches).toHaveLength(1);
    expect(report.matches[0].matchedBy).toBe("reels_id");
    expect(report.matches[0].platform).toBe("instagram");
  });
});


describe("matchFichas: candidatos solitarios y borradores (QA dic 2026)", () => {
  test("a lone candidate from another day is not accepted on a middling score", () => {
    // El video correcto no está capturado; el único vecino es la guía de ayer.
    const r = matchFichas(
      [ficha({ path: "jhin.md", titulo: "Mejor Jhin del mundo", publishedOn: "2026-11-27" })],
      [candidate({ externalId: "swain", caption: "Mejor Swain del mundo", publishedOn: "2026-11-26" })],
    );
    expect(r.matches).toHaveLength(0);
    expect(r.unmatched.map((u) => u.ficha.path)).toEqual(["jhin.md"]);
  });

  test("a lone candidate on the same day still matches", () => {
    const r = matchFichas(
      [ficha({ path: "lyon.md", titulo: "0 posibilidades, 100% fe: Lyon vs Gen.G", publishedOn: "2026-11-04" })],
      [
        candidate({
          externalId: "v1",
          caption: "Lyon contra Gen.G: 0 posibilidades y toda la fe #lol",
          publishedOn: "2026-11-04",
        }),
      ],
    );
    expect(r.matches.map((m) => m.externalId)).toEqual(["v1"]);
  });

  test("discarded fichas never match by similarity; stale states like 'programado' still do", () => {
    const fichas = [
      ficha({ path: "d.md", titulo: "Mejor Jhin del mundo", estado: "descartado" }),
      ficha({ path: "p.md", titulo: "Mejor Swain del mundo", estado: "programado" }),
    ];
    const r = matchFichas(fichas, [
      candidate({ externalId: "v1", caption: "Mejor Jhin del mundo" }),
      candidate({ externalId: "v2", caption: "Mejor Swain del mundo" }),
    ]);
    expect(r.matches.map((m) => m.ficha.path)).toEqual(["p.md"]);
  });

  test("an exact id still matches a discarded ficha (the id is proof)", () => {
    const r = matchFichas(
      [ficha({ path: "b.md", estado: "descartado", tiktokId: "v1" })],
      [candidate({ externalId: "v1" })],
    );
    expect(r.matches.map((m) => m.matchedBy)).toEqual(["stats_id"]);
  });
});
