import { beforeAll, describe, expect, mock, test } from "bun:test";

/**
 * Pruebas de integración de las tools del MCP contra la BD REAL.
 *
 * Por qué contra datos reales: el fallo que motivó este archivo no era de
 * lógica sino de FORMA de la consulta — un filtro `.in()` con el catálogo
 * completo generaba una URL que el gateway de Supabase rechazaba con 400. Con
 * datos de prueba (pocos ids) nunca se habría reproducido. Por eso cada tool
 * se ejecuta de verdad y se exige que (a) no lance y (b) no devuelva vacío
 * cuando sabemos que sí hay videos: un catálogo vacío fue justo la forma en
 * que `get_top_videos` ocultó el error durante semanas.
 *
 * Necesita credenciales (bun carga `.env` solo). Sin ellas se salta entera,
 * para que CI —que no tiene secretos— siga en verde.
 */

const hasCreds =
  !!process.env.NEXT_PUBLIC_SUPABASE_URL && !!process.env.SUPABASE_SECRET_KEY;

// `server-only` aborta fuera del runtime de React Server Components; aquí
// corremos los mismos módulos en bun, así que se neutraliza antes de importar.
mock.module("server-only", () => ({}));

/** Leen el catálogo completo contra la BD real: muy por encima de los 5 s de bun. */
const TIMEOUT = 120_000;

type Tools = typeof import("./tools");
let tools: Tools;

beforeAll(async () => {
  if (!hasCreds) return;
  tools = await import("./tools");
});

describe.skipIf(!hasCreds)("MCP tools contra datos reales", () => {
  test(
    "compare_platforms devuelve ambas plataformas con videos",
    async () => {
      const res = await tools.comparePlatforms({ sinceDays: 30 });
      expect(res.platforms).toHaveLength(2);
      // Referencia del resto: si esto da 0, el problema son los datos.
      const published = res.platforms.reduce((n, p) => n + p.videosPublished, 0);
      expect(published).toBeGreaterThan(0);
    },
    TIMEOUT,
  );

  test(
    "get_top_videos NO devuelve vacío sin filtro de plataforma",
    async () => {
      // El caso exacto de la regresión: sin plataforma entran los ~822 ids del
      // catálogo y la consulta se pasaba del largo de URL.
      const res = await tools.getTopVideos({ publishedWithinDays: 30 });
      expect(res.total).toBeGreaterThan(0);
      expect(res.videos.length).toBeGreaterThan(0);
    },
    TIMEOUT,
  );

  test(
    "get_top_videos responde igual filtrado por plataforma",
    async () => {
      for (const platform of ["tiktok", "instagram"] as const) {
        const res = await tools.getTopVideos({
          platform,
          publishedWithinDays: 30,
        });
        expect(res.total).toBeGreaterThan(0);
      }
    },
    TIMEOUT,
  );

  test(
    "get_growth_summary trae catálogo y cuentas, con y sin plataforma",
    async () => {
      const all = await tools.getGrowthSummary();
      expect(all.accounts.length).toBeGreaterThan(0);
      expect(all.catalog.totalVideos).toBeGreaterThan(0);

      const tiktok = await tools.getGrowthSummary({ platform: "tiktok" });
      expect(tiktok.catalog.totalVideos).toBeGreaterThan(0);
    },
    TIMEOUT,
  );

  test(
    "account acota a una cuenta; sin account suma todas",
    async () => {
      const all = await tools.getGrowthSummary({ platform: "tiktok" });
      const one = await tools.getGrowthSummary({
        platform: "tiktok",
        account: "@axelsine13",
      });
      expect(one.accounts).toHaveLength(1);
      expect(one.catalog.totalVideos).toBeGreaterThan(0);
      expect(all.catalog.totalVideos).toBeGreaterThanOrEqual(one.catalog.totalVideos);

      const top = await tools.getTopVideos({ platform: "tiktok", account: "axelsine13" });
      expect(top.videos.every((v) => v.account === "axelsine13")).toBe(true);

      // @axelsine13 existe en TikTok e Instagram: sin plataforma es ambiguo.
      await expect(tools.getGrowthSummary({ account: "@axelsine13" })).rejects.toThrow(
        /varias plataformas/,
      );
      await expect(tools.getGrowthSummary({ account: "@nadie" })).rejects.toThrow(
        /no encontrada/,
      );
    },
    TIMEOUT,
  );

  test(
    "get_activity_timeline devuelve buckets con y sin plataforma",
    async () => {
      const day = await tools.getActivityTimeline({
        granularity: "day",
        sinceDays: 14,
      });
      expect(day.buckets.length).toBeGreaterThan(0);

      const month = await tools.getActivityTimeline({
        granularity: "month",
        platform: "instagram",
      });
      expect(month.buckets.length).toBeGreaterThan(0);
    },
    TIMEOUT,
  );

  test(
    "get_hashtag_stats resume un hashtag del catálogo",
    async () => {
      const res = await tools.getHashtagStats({ hashtag: "leagueoflegends" });
      // `videoCount` es el único campo de ambas ramas del return (la rama
      // "ningún video" no trae totales ni topVideos).
      expect(res.videoCount).toBeGreaterThan(0);
    },
    TIMEOUT,
  );

  test(
    "search_videos encuentra por caption",
    async () => {
      // "lol" aparece en el caption de prácticamente todo el catálogo.
      const res = await tools.searchVideos({ query: "lol", limit: 5 });
      expect(res.total).toBeGreaterThan(0);
      expect(res.videos.length).toBeGreaterThan(0);
    },
    TIMEOUT,
  );

  test(
    "get_video_stats resuelve un video real del catálogo",
    async () => {
      const top = await tools.getTopVideos({ limit: 1 });
      const first = top.videos[0];
      expect(first).toBeDefined();

      const stats = await tools.getVideoStats({
        platform: first!.platform,
        externalId: first!.externalId,
      });
      expect(stats.metrics.views).toBeGreaterThan(0);
      expect(stats.history.length).toBeGreaterThan(0);
    },
    TIMEOUT,
  );

  test(
    "get_breakouts corre sin error (puede venir vacío por diseño)",
    async () => {
      // Vacío es un resultado LEGÍTIMO aquí: si el cohorte con historia
      // temprana es chico, la tool no devuelve nada a propósito. Solo
      // exigimos que no truene.
      const res = await tools.getBreakouts({});
      expect(Array.isArray(res.breakouts)).toBe(true);
    },
    TIMEOUT,
  );

  test(
    "get_script_stats_block devuelve el bloque del guion",
    async () => {
      // El bloque busca solo en las cuentas principales: el video de prueba
      // tiene que salir de una de ellas.
      const top = await tools.getTopVideos({
        limit: 1,
        platform: "tiktok",
        account: "@axelsine13",
      });
      const caption = top.videos[0]?.caption ?? "";
      // Primeras palabras del caption: suficiente para que haga match.
      const needle = caption.split(" ").slice(0, 3).join(" ");
      const block = await tools.getScriptStatsBlock({ query: needle });
      expect(block).not.toContain("No encontré");
      expect(block.length).toBeGreaterThan(0);
    },
    TIMEOUT,
  );

  test(
    "compare_groups agrupa por hora y no se inventa medianas",
    async () => {
      const res = await tools.compareGroups({
        groupBy: "publishHour",
        platform: "tiktok",
        sinceDays: 60,
      });
      expect(res.groups.length).toBeGreaterThan(0);
      // TikTok tiene varias cuentas: sin `account`, cada franja va por cuenta
      // (mezclarlas mediría qué cuenta publicó a esa hora, no la hora).
      expect(res.perAccount).toBe(true);
      for (const g of res.groups) expect(g.account).toMatch(/^@/);
      for (const g of res.groups) {
        // El reparto tiene que cuadrar: cada video del grupo o aportó dato a
        // las 24 h o está contado como faltante.
        expect(g.viewsAt24h.counted + g.viewsAt24h.missing).toBe(g.videos);
        // Una mediana solo existe si junta el mínimo de videos con dato.
        if (g.viewsAt24h.median !== null) {
          expect(g.viewsAt24h.counted).toBeGreaterThanOrEqual(res.minGroup);
        }
      }
      // Ordenado por vistas a 24 h desc, con los grupos sin mediana al final.
      // Dentro de cada cuenta (las cuentas no se comparan entre sí).
      for (const account of new Set(res.groups.map((g) => g.account))) {
        const medians = res.groups
          .filter((g) => g.account === account)
          .map((g) => g.viewsAt24h.median);
        const withValue = medians.filter((m): m is number => m !== null);
        expect(withValue).toEqual([...withValue].sort((a, b) => b - a));
        expect(
          medians.indexOf(null) === -1 || medians.indexOf(null) >= withValue.length,
        ).toBe(true);
      }
    },
    TIMEOUT,
  );

  test(
    "compare_groups por cuenta cubre todas las cuentas con videos recientes",
    async () => {
      const res = await tools.compareGroups({ groupBy: "account", sinceDays: 90 });
      expect(res.groups.length).toBeGreaterThan(0);
      const total = res.groups.reduce((sum, g) => sum + g.videos, 0);
      expect(total).toBe(res.videosConsidered);
    },
    TIMEOUT,
  );

  test(
    "compare_groups por voz usa la ficha del vault y no pierde videos",
    async () => {
      const res = await tools.compareGroups({ groupBy: "voz", sinceDays: 120 });
      expect(res.groups.length).toBeGreaterThan(0);
      // Los videos sin ficha caen en su propio grupo, no desaparecen.
      expect(res.groups.reduce((sum, g) => sum + g.videos, 0)).toBe(
        res.videosConsidered,
      );
      // La voz del vault es una de estas dos (o el grupo de los sin ficha).
      // Con varias cuentas, el grupo es "@cuenta · voz".
      for (const g of res.groups) {
        const voz = g.account ? g.group.slice(`${g.account} · `.length) : g.group;
        expect(["tts-dui", "axl", "(sin ficha)"]).toContain(voz);
      }
    },
    TIMEOUT,
  );

  test(
    "los filtros del vault acotan de verdad y traen la ficha",
    async () => {
      const all = await tools.getTopVideos({ limit: 50, publishedWithinDays: 120 });
      const soloVoz = await tools.getTopVideos({
        limit: 50,
        publishedWithinDays: 120,
        voz: "tts-dui",
      });
      expect(soloVoz.total).toBeGreaterThan(0);
      expect(soloVoz.total).toBeLessThan(all.total);
      // Filtrar por un campo de la ficha implica tener ficha.
      for (const v of soloVoz.videos) {
        expect(v.meta?.voz).toBe("tts-dui");
      }

      // Un valor que no existe devuelve vacío, no todo el catálogo.
      const inventado = await tools.getTopVideos({
        limit: 10,
        voz: "no-existe-esta-voz",
      });
      expect(inventado.total).toBe(0);
    },
    TIMEOUT,
  );

  test(
    "get_video_stats trae la ficha del video cuando está emparejada",
    async () => {
      const top = await tools.getTopVideos({
        limit: 1,
        platform: "tiktok",
        account: "@axelsine13",
        voz: "tts-dui",
      });
      const first = top.videos[0];
      expect(first).toBeDefined();
      const stats = await tools.getVideoStats({
        platform: "tiktok",
        externalId: first!.externalId,
      });
      expect("meta" in stats && stats.meta?.voz).toBe("tts-dui");
      expect("meta" in stats && stats.meta?.fichaPath).toContain("videos/");
    },
    TIMEOUT,
  );

  test(
    "get_follower_report: una fila por cuenta, semanas con dato y proyección honesta",
    async () => {
      const res = await tools.getFollowerReport({ platform: "tiktok", account: "@axelsine13" });
      expect(res.accounts).toHaveLength(1);
      const acc = res.accounts[0]!;
      expect(acc.current).toBeGreaterThan(0);
      expect(acc.weeks.length).toBeGreaterThan(0);
      // Una semana completa con lecturas tiene dato de seguidores y de vistas.
      const full = acc.weeks.at(-2)!;
      expect(full.followersGained).not.toBeNull();
      expect(full.viewsGained).toBeGreaterThan(0);
      for (const p of acc.projections) {
        if (p.projection && p.projection.weeklyPace <= 0) expect(p.projection.eta).toBeNull();
      }
      const all = await tools.getFollowerReport();
      expect(all.accounts.length).toBeGreaterThan(1);
    },
    TIMEOUT,
  );

  test(
    "get_follower_attribution: videos recientes con su cuenta y su ventana",
    async () => {
      const res = await tools.getFollowerAttribution({ sinceDays: 30 });
      expect(res.videosInWindow).toBeGreaterThan(0);
      expect(res.videos.length).toBeGreaterThan(0);
      expect(res.videos[0]!.account).not.toBeNull();
      expect(typeof res.videos[0]!.followersGained).toBe("number");
    },
    TIMEOUT,
  );

  test(
    "search_comments responde aunque aún no haya comentarios (y dice por qué)",
    async () => {
      const res = await tools.searchComments({ terms: ["Jhin", "Kai'Sa"], sinceDays: 30 });
      expect(res.mentions).toHaveLength(2);
      if (res.totals.comments === 0) {
        expect(res.note).toContain("instagram_business_manage_comments");
      } else {
        expect(res.comments[0]!.video.account).not.toBeNull();
      }
      await expect(tools.searchComments({ account: "@nadie" })).rejects.toThrow("no encontrada");
    },
    TIMEOUT,
  );

  test(
    "get_audience_activity y get_studio_daily responden por cuenta aunque no haya importaciones",
    async () => {
      const activity = await tools.getAudienceActivity({ account: "@axelsine13", platform: "tiktok" });
      expect(activity.accounts).toHaveLength(1);
      expect(activity.accounts[0]!.hours).toHaveLength(24);
      const daily = await tools.getStudioDaily({ account: "@axelsine13", platform: "tiktok", sinceDays: 14 });
      expect(daily.accounts).toHaveLength(1);
      const acc = daily.accounts[0]!;
      expect(acc.studioDays).toBe(acc.days.length);
      if (acc.studioDays === 0) expect(acc.totals).toBeNull();
    },
    TIMEOUT,
  );
});
