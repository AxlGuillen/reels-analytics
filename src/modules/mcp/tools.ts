import "server-only";
import type { Platform } from "@/core/domain";
import {
  classifyContentType,
  contentTypeLabel,
  type ContentTypeKey,
} from "@/core/lib/content-type";
import { dayKey, hourOfDay, monthKey, weekday, weekKey } from "@/core/lib/datetime";
import {
  attributeFollowers,
  dailyFollowerDeltas,
  followerDeltasByDay,
  type FollowerDelta,
} from "@/modules/analytics/attribution";
import {
  DEFAULT_FOLLOWER_GOAL,
  followerReport,
} from "@/modules/analytics/follower-report";
import {
  readBreakoutDetails,
  readVideoBenchmark,
} from "@/modules/analytics/breakouts";
import {
  readGrowth,
  readSnapshotSeries,
  readVideoHistory,
  readVideoSeries,
  resolveAccounts,
  type ReadGrowthOptions,
} from "@/modules/analytics/history";
import {
  bestBucket,
  CREATOR_TIMEZONE,
  engagementRate,
  summarize,
  viewsByHour,
  viewsByWeekday,
  type VideoWithMetrics,
} from "@/modules/analytics/insights";
import {
  buildTimeline,
  gainedByMonth,
  type Granularity,
} from "@/modules/analytics/timeline";
import {
  EARLY_HOURS,
  initialVelocity,
  median,
  medianViewsAtHours,
  MIN_COHORT,
  toAgePoints,
  viewsAtAge,
  viewsAtAgeHours,
  WEEK_HOURS,
  type AgePoint,
} from "@/modules/analytics/timeseries";
import { readComments } from "@/modules/comments/read";
import { countMentions, mentions, normalizeText } from "@/modules/comments/text";
import { audienceByHour } from "@/modules/studio/activity";
import { readFollowerActivity, readStudioDaily } from "@/modules/studio/read";
import { metaKey, readVideoMeta, type VideoMeta } from "@/modules/vault/read";

/**
 * Lógica de las tools del servidor MCP (/api/mcp). Otro consumidor más de
 * `modules/analytics`: expone la historia persistida para que Claude cruce
 * guiones (vault de Obsidian) con rendimiento real. Solo lectura.
 *
 * Alcance: sin `account`, TODAS las cuentas (como el panel); con `account`
 * (@handle), solo esa. Los benchmarks son siempre por cuenta.
 */

type Handles = ReadonlyMap<string, string | null>;

/** @handle de cada cuenta, para decir de cuál es cada video en las respuestas. */
async function accountHandles(): Promise<Handles> {
  const accounts = await resolveAccounts({ account: "all" });
  return new Map(accounts.map((a) => [a.accountId, a.handle]));
}

/**
 * Traduce los filtros de una tool al alcance de lectura. Un `account`
 * desconocido o ambiguo (p. ej. @axelsine13 existe en TikTok e Instagram)
 * falla con la lista de cuentas válidas en vez de devolver vacío: un vacío
 * silencioso ya ocultó un bug una vez.
 */
async function scopeFor(params: {
  platform?: Platform;
  account?: string;
}): Promise<ReadGrowthOptions> {
  if (!params.account) return { platform: params.platform, account: "all" };
  const wanted = params.account.replace(/^@/, "").trim().toLowerCase();
  const candidates = await resolveAccounts({ platform: params.platform, account: "all" });
  const matches = candidates.filter((a) => (a.handle ?? "").toLowerCase() === wanted);
  if (matches.length === 1) return { account: { accountId: matches[0].accountId } };
  const known = candidates.map((a) => `@${a.handle ?? "?"} (${a.platform})`).join(", ");
  throw new Error(
    matches.length === 0
      ? `Cuenta "${params.account}" no encontrada. Disponibles: ${known}.`
      : `"${params.account}" existe en varias plataformas: indica también platform. Disponibles: ${known}.`,
  );
}

function videoSummary(
  row: VideoWithMetrics,
  handles?: Handles,
  meta?: ReadonlyMap<string, VideoMeta>,
) {
  const type = classifyContentType(row.video.hashtags);
  // La ficha del vault: lo que la plataforma no sabe (voz, experimento,
  // formato). `null` = ese video no tiene ficha emparejada todavía.
  const ficha = meta?.get(metaKey(row.video.platform, row.video.externalId));
  return {
    platform: row.video.platform,
    account: row.video.accountId ? (handles?.get(row.video.accountId) ?? null) : null,
    externalId: row.video.externalId,
    caption: row.video.caption,
    hashtags: row.video.hashtags,
    contentType: type,
    contentTypeLabel: contentTypeLabel(type),
    publishedAt: row.video.publishedAt.toISOString(),
    url: row.video.url,
    metrics: {
      views: row.metrics.views,
      likes: row.metrics.likes,
      comments: row.metrics.comments,
      shares: row.metrics.shares,
      saved: row.metrics.saved,
      engagementRate: Number(engagementRate(row.metrics).toFixed(4)),
      capturedAt: row.metrics.capturedAt.toISOString(),
    },
    meta: ficha
      ? {
          formato: ficha.formato,
          voz: ficha.voz,
          experimento: ficha.experimento,
          cuentaFicha: ficha.cuenta,
          tituloFicha: ficha.titulo,
          fichaPath: ficha.fichaPath,
          // Un emparejado por similitud puede estar mal: se dice, no se esconde.
          matchedBy: ficha.matchedBy,
          confidence: ficha.confidence,
        }
      : null,
  };
}

/** Filtros que salen de la ficha del vault. */
export interface MetaFilters {
  formato?: string;
  voz?: string;
  experimento?: string;
}

/** ¿El video pasa los filtros del vault? Sin filtros, siempre sí. */
function matchesMeta(
  row: VideoWithMetrics,
  meta: ReadonlyMap<string, VideoMeta>,
  filters: MetaFilters,
): boolean {
  const { formato, voz, experimento } = filters;
  if (!formato && !voz && !experimento) return true;
  const ficha = meta.get(metaKey(row.video.platform, row.video.externalId));
  // Filtrar por un campo de la ficha excluye lo que no tiene ficha: no se
  // puede afirmar que un video sin ficha sea de la voz que se pidió.
  if (!ficha) return false;
  const eq = (a: string | null, b?: string) =>
    b === undefined || (a ?? "").toLowerCase() === b.trim().toLowerCase();
  return (
    eq(ficha.formato, formato) && eq(ficha.voz, voz) && eq(ficha.experimento, experimento)
  );
}

/** Busca videos por texto del caption (case-insensitive). */
export async function searchVideos(
  params: {
    query: string;
    platform?: Platform;
    account?: string;
    limit?: number;
  } & MetaFilters,
) {
  const [{ videos }, handles, meta] = await Promise.all([
    readGrowth(await scopeFor(params)),
    accountHandles(),
    readVideoMeta(),
  ]);
  const needle = params.query.toLowerCase();
  const matches = videos
    .filter(
      (r) =>
        (r.video.caption ?? "").toLowerCase().includes(needle) &&
        matchesMeta(r, meta, params),
    )
    .sort((a, b) => b.video.publishedAt.getTime() - a.video.publishedAt.getTime())
    .slice(0, params.limit ?? 10);
  return {
    total: matches.length,
    videos: matches.map((r) => videoSummary(r, handles, meta)),
  };
}

/** Métricas completas de un video: actuales + normalizadas por edad + benchmark. */
export async function getVideoStats(params: {
  platform: Platform;
  externalId: string;
  ageDays?: number;
}) {
  const ageDays = params.ageDays ?? 30;
  const [{ videos }, handles, meta] = await Promise.all([
    readGrowth({ platform: params.platform, account: "all" }),
    accountHandles(),
    readVideoMeta(),
  ]);
  const row = videos.find((r) => r.video.externalId === params.externalId);
  if (!row) {
    return {
      error: `Video ${params.platform}/${params.externalId} no encontrado en la historia persistida.`,
    };
  }

  const [history, benchmark] = await Promise.all([
    readVideoHistory(params.platform, params.externalId),
    readVideoBenchmark(params.platform, params.externalId).catch(() => null),
  ]);
  const agePoints = toAgePoints(
    row.video.publishedAt,
    history.map((p) => ({ capturedAt: new Date(p.capturedAt), views: p.views })),
  );

  return {
    ...videoSummary(row, handles, meta),
    ageAnalysis: {
      requestedAgeDays: ageDays,
      viewsAtAge: viewsAtAge(agePoints, ageDays),
      initialVelocityPerDay: initialVelocity(agePoints),
      snapshotCount: history.length,
      // En HORAS y con el hueco a la vista: el cron captura 1-2 veces al día,
      // así que la primera foto de un video de las 12:00 llega ~20 h después y
      // la de uno de las 19:00 ~13 h. "Vistas al día 1" no es la misma edad
      // para los dos, y sin `spanHours` no se sabe cuánto se interpoló.
      viewsAt24h: viewsAtAgeHours(agePoints, EARLY_HOURS),
      viewsAt7d: viewsAtAgeHours(agePoints, WEEK_HOURS),
      note: "viewsAtAge es null si el video es más joven que ageDays o si no se capturó su ventana temprana. viewsAt24h / viewsAt7d: views = estimado interpolado; spanHours = horas reales entre los dos snapshots usados (más chico, más confiable); basis = exact | interpolated | origin. null = esa edad no está acotada por snapshots.",
    },
    retention: retentionOf(history),
    benchmark: benchmark
      ? {
          multiple: Number(benchmark.result.multiple.toFixed(2)),
          atAgeDays: benchmark.result.atAgeDays,
          medianViews: benchmark.result.medianViews,
          cohortScope: benchmark.scope,
          note:
            benchmark.scope === "week"
              ? "múltiplo vs. la mediana de los videos de SU CUENTA publicados esa MISMA SEMANA a la misma edad (neutraliza el crecimiento de audiencia: comparable entre meses)."
              : "múltiplo vs. la mediana de TODO el catálogo reciente de SU CUENTA a la misma edad (su semana no juntó cohorte suficiente); ojo: la audiencia crece con el tiempo, así que no es comparable entre meses.",
        }
      : null,
    history: history.map((p) => ({
      capturedAt: p.capturedAt,
      views: p.views,
      likes: p.likes,
      comments: p.comments,
      shares: p.shares,
      saved: p.saved,
      reach: p.reach,
      avgWatchMs: p.avgWatchMs,
    })),
  };
}

/**
 * Alcance y retención del último snapshot que los trae (solo Instagram, desde
 * dic 2026). `viewsPerReach` > 1 = la misma persona lo vio más de una vez; el
 * tiempo medio de reproducción es la única señal de retención que da una API
 * oficial (TikTok Display API no la expone).
 */
function retentionOf(history: { views: number; reach: number | null; avgWatchMs: number | null }[]) {
  const last = [...history].reverse().find((p) => p.reach !== null || p.avgWatchMs !== null);
  if (!last) return null;
  return {
    reach: last.reach,
    viewsPerReach:
      last.reach && last.reach > 0 ? Number((last.views / last.reach).toFixed(2)) : null,
    avgWatchSeconds: last.avgWatchMs === null ? null : Number((last.avgWatchMs / 1000).toFixed(1)),
  };
}

/** Ranking de videos, filtrable por tipo de contenido y ventana de publicación. */
export async function getTopVideos(
  params: {
    contentType?: ContentTypeKey;
    platform?: Platform;
    account?: string;
    publishedWithinDays?: number;
    orderBy?: "views" | "engagement";
    limit?: number;
  } & MetaFilters,
) {
  const [{ videos }, handles, meta] = await Promise.all([
    readGrowth(await scopeFor(params)),
    accountHandles(),
    readVideoMeta(),
  ]);
  const cutoff = params.publishedWithinDays
    ? Date.now() - params.publishedWithinDays * 86_400_000
    : null;

  const filtered = videos.filter((r) => {
    if (cutoff && r.video.publishedAt.getTime() < cutoff) return false;
    if (
      params.contentType &&
      classifyContentType(r.video.hashtags) !== params.contentType
    ) {
      return false;
    }
    return matchesMeta(r, meta, params);
  });

  const sorted = [...filtered].sort((a, b) =>
    params.orderBy === "engagement"
      ? engagementRate(b.metrics) - engagementRate(a.metrics)
      : b.metrics.views - a.metrics.views,
  );

  return {
    total: filtered.length,
    videos: sorted
      .slice(0, params.limit ?? 10)
      .map((r) => videoSummary(r, handles, meta)),
  };
}

const TIMELINE_DEFAULT_DAYS: Record<Granularity, number> = {
  day: 30,
  week: 84,
  month: 365,
};

/**
 * Actividad por día/semana/mes: videos publicados, métricas GANADAS (deltas de
 * snapshots) y seguidores ganados. Solo cubre desde que arrancó la ingesta.
 */
export async function getActivityTimeline(params: {
  granularity?: Granularity;
  platform?: Platform;
  account?: string;
  sinceDays?: number;
}) {
  const granularity = params.granularity ?? "day";
  const sinceDays = params.sinceDays ?? TIMELINE_DEFAULT_DAYS[granularity];

  const scope = await scopeFor(params);
  const [{ videos, accountSeries }, snapshotSeries] = await Promise.all([
    readGrowth(scope),
    readSnapshotSeries(scope),
  ]);

  const timeline = buildTimeline(
    {
      publishedAt: videos.map((r) => r.video.publishedAt),
      series: snapshotSeries,
      followerDeltas: followerDeltasByDay(accountSeries),
    },
    granularity,
  );

  // Las claves (YYYY-MM-DD / YYYY-MM) son lexicográficamente ordenables. El
  // cutoff se llavea en la MISMA zona que los buckets (evita desfase de bordes).
  const cutoffDate = new Date(Date.now() - sinceDays * 86_400_000);
  // Con semanas, la clave del bucket es el LUNES: comparar contra la clave de
  // un día a mitad de semana tiraba en silencio la semana que contiene el corte.
  const cutoffKey =
    granularity === "month"
      ? monthKey(cutoffDate, CREATOR_TIMEZONE)
      : granularity === "week"
        ? weekKey(cutoffDate, CREATOR_TIMEZONE)
        : dayKey(cutoffDate, CREATOR_TIMEZONE);
  const firstCapture = accountSeries
    .flatMap((s) => s.points.map((p) => p.capturedAt))
    .sort()[0];

  return {
    granularity,
    dataObservedSince: firstCapture ?? null,
    note: "Las métricas 'gained' salen de deltas entre snapshots diarios, más el tramo publicación → 1.ª captura de cada video (atribuido al día de publicación y reportado aparte en viewsGainedEstimated). Por eso hay vistas ganadas ANTES de dataObservedSince (la primera captura de seguidores): son reales pero estimadas. followersGained null = sin observación ese periodo.",
    buckets: timeline.filter((b) => b.bucket >= cutoffKey),
  };
}

/** Rendimiento agregado de un hashtag arbitrario (no solo tipos de contenido). */
export async function getHashtagStats(params: {
  hashtag: string;
  platform?: Platform;
  account?: string;
  publishedWithinDays?: number;
  topN?: number;
}) {
  const tag = params.hashtag.replace(/^#/, "").trim().toLowerCase();
  const [{ videos }, handles] = await Promise.all([
    readGrowth(await scopeFor(params)),
    accountHandles(),
  ]);
  const cutoff = params.publishedWithinDays
    ? Date.now() - params.publishedWithinDays * 86_400_000
    : null;

  const tagged = videos.filter(
    (r) =>
      r.video.hashtags.includes(tag) &&
      (!cutoff || r.video.publishedAt.getTime() >= cutoff),
  );
  if (tagged.length === 0) {
    return { hashtag: tag, videoCount: 0, note: "Ningún video lleva ese hashtag en el alcance pedido." };
  }

  const s = summarize(tagged);
  const totals = tagged.reduce(
    (acc, r) => ({
      likes: acc.likes + r.metrics.likes,
      comments: acc.comments + r.metrics.comments,
      shares: acc.shares + r.metrics.shares,
      saved: acc.saved + (r.metrics.saved ?? 0),
    }),
    { likes: 0, comments: 0, shares: 0, saved: 0 },
  );
  const byPlatform = new Map<Platform, number>();
  const byAccount = new Map<string, number>();
  for (const r of tagged) {
    byPlatform.set(r.video.platform, (byPlatform.get(r.video.platform) ?? 0) + 1);
    const handle = (r.video.accountId && handles.get(r.video.accountId)) || "?";
    const key = `@${handle} (${r.video.platform})`;
    byAccount.set(key, (byAccount.get(key) ?? 0) + 1);
  }

  return {
    hashtag: tag,
    videoCount: tagged.length,
    byPlatform: Object.fromEntries(byPlatform),
    byAccount: Object.fromEntries(byAccount),
    totalViews: s.totalViews,
    avgViews: Math.round(s.avgViews),
    weightedEngagement: Number(s.weightedEngagement.toFixed(4)),
    totals,
    topVideos: [...tagged]
      .sort((a, b) => b.metrics.views - a.metrics.views)
      .slice(0, params.topN ?? 5)
      .map((r) => videoSummary(r, handles)),
  };
}

/**
 * TikTok vs Instagram lado a lado en la misma ventana de tiempo, cada uno con
 * TODAS sus cuentas sumadas (y su lista de cuentas).
 */
export async function comparePlatforms(params: { sinceDays?: number } = {}) {
  const sinceDays = params.sinceDays ?? 30;
  const cutoff = Date.now() - sinceDays * 86_400_000;
  // Mismo día calendario que los deltas de seguidores (que usan CREATOR_TIMEZONE).
  const cutoffDay = dayKey(new Date(cutoff), CREATOR_TIMEZONE);

  const platforms: Platform[] = ["tiktok", "instagram"];
  const results = await Promise.all(
    platforms.map(async (platform) => {
      const [{ videos, accountSeries }, snapshotSeries] = await Promise.all([
        readGrowth({ platform, account: "all" }),
        readSnapshotSeries({ platform, account: "all" }),
      ]);

      const published = videos.filter(
        (r) => r.video.publishedAt.getTime() >= cutoff,
      );
      // Mismo primitivo que el Overview y el timeline: buckets diarios y se
      // suman los que caen en la ventana. Antes esto era un tercer bucle de
      // deltas inline, con su propia regla (ventana que TERMINA en la ventana)
      // y el mismo bug del tramo 0 que el resto.
      const daily = buildTimeline(
        {
          publishedAt: [],
          series: snapshotSeries,
          followerDeltas: [],
        },
        "day",
      );
      const inWindow = daily.filter((b) => b.bucket >= cutoffDay);
      const viewsGained = inWindow.reduce((sum, b) => sum + b.viewsGained, 0);
      const viewsGainedEstimated = inWindow.reduce(
        (sum, b) => sum + b.viewsGainedEstimated,
        0,
      );
      const followersGained = followerDeltasByDay(accountSeries)
        .filter((d) => d.day >= cutoffDay)
        .reduce((sum, d) => sum + d.delta, 0);
      const s = summarize(published);

      // Seguidores actuales = la última lectura de CADA cuenta, sumadas. Antes
      // se tomaba `accountSeries[0]`: con varias cuentas, solo una.
      const lastPerAccount = accountSeries
        .map((s) => s.points.filter((p) => p.followers !== null).at(-1)?.followers)
        .filter((f): f is number => f != null);

      return {
        platform,
        accounts: accountSeries.map((s) => (s.handle ? `@${s.handle}` : s.accountId)),
        followers: lastPerAccount.length
          ? lastPerAccount.reduce((a, b) => a + b, 0)
          : null,
        followersGained,
        videosPublished: published.length,
        viewsGainedByCatalog: viewsGained,
        viewsGainedEstimated,
        publishedInWindow: {
          totalViews: s.totalViews,
          avgViews: Math.round(s.avgViews),
          weightedEngagement: Number(s.weightedEngagement.toFixed(4)),
        },
      };
    }),
  );

  return {
    windowDays: sinceDays,
    note: "viewsGainedByCatalog = deltas de snapshots de TODO el catálogo en la ventana, incluido el tramo publicación → 1.ª captura de cada video; publishedInWindow = solo lo publicado en la ventana (métricas acumuladas). viewsGainedEstimated = parte de viewsGainedByCatalog cuyo reparto dentro de la ventana no se observó.",
    platforms: results,
  };
}

/** Videos que están despegando AHORA (≥2× la mediana de SU cuenta a su edad). */
export async function getBreakouts(
  params: { platform?: Platform; account?: string } = {},
) {
  // Cada cuenta contra su propio cohorte: nunca se mezclan cuentas.
  const [accounts, handles] = await Promise.all([
    scopeFor(params).then(resolveAccounts),
    accountHandles(),
  ]);

  const results = await Promise.all(
    accounts.map(async ({ accountId }) => {
      const [details, { videos }] = await Promise.all([
        readBreakoutDetails(accountId).catch(() => []),
        readGrowth({ account: { accountId } }),
      ]);
      const byId = new Map(videos.map((r) => [r.video.externalId, r]));
      return details.flatMap((d) => {
        const row = byId.get(d.externalId);
        return row
          ? [
              {
                ...videoSummary(row, handles),
                breakout: {
                  multiple: Number(d.result.multiple.toFixed(2)),
                  atAgeDays: d.result.atAgeDays,
                  medianViews: d.result.medianViews,
                  cohortScope: d.scope,
                },
              },
            ]
          : [];
      });
    }),
  );

  const breakouts = results.flat();
  return {
    total: breakouts.length,
    note:
      breakouts.length === 0
        ? "Sin breakouts ahora: nada supera 2× la mediana a su edad, o el cohorte con historia temprana aún es chico (crece solo con los días)."
        : "multiple = cuántas veces la mediana de videos recientes de SU CUENTA lleva el video a su misma edad.",
    breakouts,
  };
}

function yamlNumber(value: number | null): string {
  return value === null ? "null" : String(value);
}

/** Sección YAML de una plataforma para el bloque de stats de un guion. */
async function scriptPlatformSection(
  row: VideoWithMetrics,
  ageDays: number,
): Promise<string> {
  const history = await readVideoHistory(
    row.video.platform,
    row.video.externalId,
  );
  const agePoints = toAgePoints(
    row.video.publishedAt,
    history.map((p) => ({ capturedAt: new Date(p.capturedAt), views: p.views })),
  );
  const m = row.metrics;
  return [
    `  ${row.video.platform}:`,
    `    id: "${row.video.externalId}"`,
    `    publicado: "${dayKey(row.video.publishedAt, CREATOR_TIMEZONE)}"`,
    `    vistas: ${m.views}`,
    `    likes: ${m.likes}`,
    `    comentarios: ${m.comments}`,
    `    compartidos: ${m.shares}`,
    `    guardados: ${yamlNumber(m.saved)}`,
    `    engagement: ${engagementRate(m).toFixed(4)}`,
    `    vistas_a_${ageDays}_dias: ${yamlNumber(viewsAtAge(agePoints, ageDays))}`,
    `    velocidad_inicial_dia: ${yamlNumber(initialVelocity(agePoints))}`,
    `    url: "${row.video.url ?? ""}"`,
  ].join("\n");
}

/**
 * Bloque YAML listo para pegar en el frontmatter de un guion (Obsidian).
 * Busca el video en AMBAS plataformas por el texto del caption (el "código"
 * del guion) y arma las stats con el corte por edad pedido.
 *
 * Solo las cuentas PRINCIPALES, a propósito: el YAML tiene una clave por
 * plataforma (`tiktok:`, `instagram:`) que ya usan las notas existentes, y el
 * mismo guion suele estar cross-posteado en una secundaria — mezclarlas haría
 * que "la coincidencia más reciente" a veces fuera la de otra cuenta.
 */
export async function getScriptStatsBlock(params: {
  query: string;
  ageDays?: number;
}): Promise<string> {
  const ageDays = params.ageDays ?? 30;
  const { videos } = await readGrowth({ account: "primary" });
  const needle = params.query.toLowerCase().trim();
  const matches = videos.filter((r) =>
    (r.video.caption ?? "").toLowerCase().includes(needle),
  );
  if (matches.length === 0) {
    return `No encontré ningún video cuyo caption contenga “${params.query}”. Prueba con el código exacto del guion (el texto antes de los hashtags).`;
  }

  const notes: string[] = [];
  const sections: string[] = [];
  let totalViews = 0;
  let totalInteractions = 0;

  for (const platform of ["tiktok", "instagram"] as const) {
    const candidates = matches
      .filter((r) => r.video.platform === platform)
      .sort(
        (a, b) => b.video.publishedAt.getTime() - a.video.publishedAt.getTime(),
      );
    const best = candidates[0];
    if (!best) {
      notes.push(`- ${platform}: sin coincidencias.`);
      continue;
    }
    if (candidates.length > 1) {
      notes.push(
        `- ${platform}: ${candidates.length} coincidencias; usé la más reciente (${dayKey(best.video.publishedAt)}). Afina el código si no es la correcta.`,
      );
    }
    sections.push(await scriptPlatformSection(best, ageDays));
    totalViews += best.metrics.views;
    totalInteractions +=
      best.metrics.likes + best.metrics.comments + best.metrics.shares;
  }

  const yaml = [
    "stats:",
    `  actualizado: "${dayKey(new Date(), CREATOR_TIMEZONE)}"`,
    `  corte_dias: ${ageDays}`,
    ...sections,
    "  total:",
    `    vistas: ${totalViews}`,
    `    engagement_ponderado: ${totalViews > 0 ? (totalInteractions / totalViews).toFixed(4) : 0}`,
  ].join("\n");

  return [
    "```yaml",
    yaml,
    "```",
    "",
    `vistas_a_${ageDays}_dias null = el video aún no cumple ${ageDays} días o no se capturó su ventana temprana.`,
    ...notes,
  ].join("\n");
}

/** Resumen de la cuenta: seguidores, momentum mensual y mejores franjas. */
export async function getGrowthSummary(
  params: { platform?: Platform; account?: string } = {},
) {
  const scope = await scopeFor(params);
  const [{ videos, accountSeries }, snapshotSeries] = await Promise.all([
    readGrowth(scope),
    readSnapshotSeries(scope),
  ]);

  const summary = summarize(videos);

  return {
    accounts: accountSeries.map((s) => {
      const points = s.points.filter((p) => p.followers !== null);
      // La franja se mide POR CUENTA: con todas juntas, la mediana de una hora
      // dependía de qué cuenta publicó en ella (miles de vistas vs. decenas).
      const own = videos.filter((r) => r.video.accountId === s.accountId);
      const bestDay = bestBucket(viewsByWeekday(own));
      const bestHour = bestBucket(viewsByHour(own));
      return {
        platform: s.platform,
        handle: s.handle,
        isPrimary: s.isPrimary,
        followers: points.at(-1)?.followers ?? null,
        firstCapturedAt: points[0]?.capturedAt ?? null,
        lastCapturedAt: points.at(-1)?.capturedAt ?? null,
        // Antes esto se llamaba `bestSlot` y se leía como "cuándo publicar
        // porque tu audiencia está conectada". No es eso: es el rendimiento
        // histórico de lo que YA se publicó en esa franja, y con promedio un
        // solo viral se llevaba la franja (de ahí el célebre "domingo 1:00").
        bestPublishSlotByHistory:
          bestDay && bestHour
            ? {
                day: bestDay.label,
                dayMedianViews: Math.round(bestDay.medianViews),
                dayVideos: bestDay.count,
                hour: bestHour.label,
                hourMedianViews: Math.round(bestHour.medianViews),
                hourVideos: bestHour.count,
                timeZone: CREATOR_TIMEZONE,
                basis: "median lifetime views of this account's videos published in that slot",
              }
            : null,
      };
    }),
    catalog: {
      totalVideos: summary.totalVideos,
      totalViews: summary.totalViews,
      avgViews: Math.round(summary.avgViews),
      weightedEngagement: Number(summary.weightedEngagement.toFixed(4)),
    },
    gainedByMonth: gainedByMonth(snapshotSeries),
    gainedByMonthNote:
      "estimated = parte de gained del tramo publicación → 1.ª captura (vistas reales, reparto no observado). Pesa en los meses anteriores al inicio de la ingesta.",
    bestPublishSlotNote:
      "accounts[].bestPublishSlotByHistory, por cuenta. Rendimiento histórico de lo PUBLICADO en esa franja (mediana de vistas de por vida, en hora del creador), NO cuándo está conectada la audiencia: ninguna API oficial expone actividad de seguidores por hora. Para comparar horarios de forma limpia usa compare_groups con groupBy=publishHour, que normaliza por edad (vistas a 24 h).",
  };
}

// ------------------------------------------------------ compare_groups

/**
 * Dimensiones por las que se pueden comparar grupos de videos.
 *
 * Las tres últimas salen de la **ficha del vault** (`ra_video_meta`), no de la
 * plataforma: son lo que el creador decidió antes de publicar y la API no
 * conoce. Un video sin ficha emparejada cae en el grupo "(sin ficha)" en vez de
 * desaparecer, para que se vea cuánto catálogo queda fuera del análisis.
 */
export const GROUP_BY = [
  "publishHour",
  "weekday",
  "contentType",
  "account",
  "formato",
  "voz",
  "experimento",
] as const;
export type GroupBy = (typeof GROUP_BY)[number];

/** Etiqueta de los videos que aún no tienen ficha del vault emparejada. */
const NO_FICHA = "(sin ficha)";

/** Ventana de publicación por defecto (días) para comparar grupos. */
const GROUPS_DEFAULT_DAYS = 60;

interface MedianStat {
  median: number | null;
  /** videos que aportaron dato. */
  counted: number;
  /** videos del grupo sin dato (sin corchete de snapshots, o sin la métrica). */
  missing: number;
}

function medianStat(values: number[], total: number, minGroup: number): MedianStat {
  return {
    median: values.length >= minGroup ? median(values) : null,
    counted: values.length,
    missing: total - values.length,
  };
}

const round4 = (n: number | null) => (n === null ? null : Number(n.toFixed(4)));

/**
 * Compara grupos de videos con MEDIANAS y vistas normalizadas por edad.
 *
 * Por qué medianas: los grupos son chicos (un experimento de horarios son 4
 * videos por franja) y un solo viral arrastra cualquier promedio. Por qué
 * normalizadas por edad: las vistas de por vida premian al video más viejo, así
 * que comparar "12:00 vs 19:00" con totales mide qué franja se probó primero.
 *
 * `viewsAt24h` / `viewsAt7d` salen de `viewsAtAgeHours`, que interpola entre
 * snapshots reales y **dice cuánto interpoló**: con una sola captura diaria el
 * hueco entre fotos es de ~24 h, así que los 24 h de un video de las 12:00 y
 * los de uno de las 19:00 se estiman desde puntos distintos de su curva. Con la
 * segunda captura de las 20:00 (`capture-evening.yml`) el hueco baja a 12 h.
 * `useOrigin` permite estimar también los videos cuya primera foto llegó
 * después de la edad pedida, tomando la publicación como cero: queda marcado
 * porque subestima (la curva real es cóncava).
 *
 * Cada grupo reporta `counted` y `missing` en vez de rellenar los huecos, y
 * `median: null` cuando no junta `minGroup` videos con dato.
 */
export async function compareGroups(
  params: {
    groupBy: GroupBy;
    platform?: Platform;
    account?: string;
    sinceDays?: number;
    minGroup?: number;
    useOrigin?: boolean;
  } & MetaFilters,
) {
  const sinceDays = params.sinceDays ?? GROUPS_DEFAULT_DAYS;
  const minGroup = params.minGroup ?? MIN_COHORT;
  const useOrigin = params.useOrigin ?? false;

  const scope = await scopeFor(params);
  const [{ videos }, series, handles, meta] = await Promise.all([
    readGrowth(scope),
    readVideoSeries(scope),
    accountHandles(),
    readVideoMeta(),
  ]);

  const cutoff = Date.now() - sinceDays * 86_400_000;
  const rows = videos.filter(
    (r) => r.video.publishedAt.getTime() >= cutoff && matchesMeta(r, meta, params),
  );
  const pointsOf = new Map<string, AgePoint[]>(
    series.map((s) => [`${s.platform}:${s.externalId}`, s.points]),
  );

  const labelFor = (row: VideoWithMetrics): string => {
    const at = row.video.publishedAt;
    const ficha = meta.get(metaKey(row.video.platform, row.video.externalId));
    switch (params.groupBy) {
      case "publishHour":
        return `${String(hourOfDay(at, CREATOR_TIMEZONE)).padStart(2, "0")}:00`;
      case "weekday":
        return weekday(at, CREATOR_TIMEZONE);
      case "contentType":
        return contentTypeLabel(classifyContentType(row.video.hashtags));
      case "account":
        return row.video.accountId
          ? `@${handles.get(row.video.accountId) ?? row.video.accountId}`
          : row.video.platform;
      case "formato":
        return ficha?.formato ?? NO_FICHA;
      case "voz":
        return ficha?.voz ?? NO_FICHA;
      case "experimento":
        return ficha?.experimento ?? NO_FICHA;
    }
  };

  // Una franja o un tipo de contenido no se comparan MEZCLANDO cuentas: si la
  // principal publica a las 12:00 y una secundaria de decenas de vistas a las
  // 19:00, "12:00 gana" solo por la mezcla. Con varias cuentas en el alcance,
  // cada grupo es (cuenta, valor) — mismo principio que los benchmarks.
  const handleOf = (row: VideoWithMetrics): string =>
    row.video.accountId
      ? `@${handles.get(row.video.accountId) ?? row.video.accountId}`
      : row.video.platform;
  const accountsInRows = new Set(rows.map(handleOf));
  const perAccount = params.groupBy !== "account" && accountsInRows.size > 1;

  const grouped = new Map<string, { account: string | null; members: VideoWithMetrics[] }>();
  for (const row of rows) {
    const account = perAccount ? handleOf(row) : null;
    const key = account ? `${account} · ${labelFor(row)}` : labelFor(row);
    const entry = grouped.get(key) ?? { account, members: [] };
    entry.members.push(row);
    grouped.set(key, entry);
  }

  const groups = [...grouped.entries()].map(([group, { account, members }]) => {
    const points = members.map(
      (r) => pointsOf.get(`${r.video.platform}:${r.video.externalId}`) ?? [],
    );
    const opts = { useOrigin, minGroup };
    const at24 = medianViewsAtHours(points, EARLY_HOURS, opts);
    const at7d = medianViewsAtHours(points, WEEK_HOURS, opts);

    const savedPer1k = members
      .filter((r) => r.metrics.saved != null && r.metrics.views > 0)
      .map((r) => ((r.metrics.saved as number) / r.metrics.views) * 1000);

    return {
      group,
      account,
      videos: members.length,
      /** videos del grupo que no tienen serie temprana (fuera de la ventana de series). */
      withoutSeries: points.filter((p) => p.length === 0).length,
      viewsAt24h: {
        median: at24.median === null ? null : Math.round(at24.median),
        counted: at24.counted,
        missing: at24.missing,
      },
      viewsAt7d: {
        median: at7d.median === null ? null : Math.round(at7d.median),
        counted: at7d.counted,
        missing: at7d.missing,
      },
      savedPer1kViews: (() => {
        const stat = medianStat(savedPer1k, members.length, minGroup);
        return { ...stat, median: round4(stat.median) };
      })(),
      engagement: (() => {
        const stat = medianStat(
          members.map((r) => engagementRate(r.metrics)),
          members.length,
          minGroup,
        );
        return { ...stat, median: round4(stat.median) };
      })(),
      lifetimeViewsMedian: Math.round(
        median(members.map((r) => r.metrics.views)) ?? 0,
      ),
    };
  });

  // Mejor primero por vistas a 24 h; los grupos sin mediana honesta, al final.
  groups.sort((a, b) => {
    if (a.account !== b.account) return (a.account ?? "") < (b.account ?? "") ? -1 : 1;
    const av = a.viewsAt24h.median;
    const bv = b.viewsAt24h.median;
    if (av === null && bv === null) return a.group < b.group ? -1 : 1;
    if (av === null) return 1;
    if (bv === null) return -1;
    return bv - av;
  });

  return {
    groupBy: params.groupBy,
    windowDays: sinceDays,
    minGroup,
    useOrigin,
    timeZone: CREATOR_TIMEZONE,
    videosConsidered: rows.length,
    perAccount,
    note: "Con varias cuentas en el alcance (sin account), cada grupo es cuenta · valor: comparar franjas o formatos mezclando una cuenta de miles de vistas con una de decenas mide la mezcla, no la franja. Las dimensiones formato / voz / experimento salen de la ficha del vault (ra_video_meta), no de la plataforma; los videos sin ficha caen en \"(sin ficha)\". Medianas, no promedios (un viral arrastra cualquier promedio en grupos chicos). viewsAt24h / viewsAt7d se interpolan entre snapshots reales: el cron captura 1-2 veces al día, así que son estimados — counted/missing dicen cuántos videos aportaron. median: null = el grupo no junta minGroup videos con dato. savedPer1kViews solo existe donde la plataforma expone guardados (TikTok a veces no). Ordenado por cuenta y luego por viewsAt24h desc.",
    groups,
  };
}


// ------------------------------------------------------ seguidores

/**
 * Reporte de seguidores POR CUENTA: ganados por semana, seguidores por cada
 * 1.000 vistas ganadas y proyección a una meta al ritmo de las últimas 2 y 4
 * semanas. Cada cuenta se calcula sola (nunca se suman seguidores de varias
 * cuentas antes de sacar deltas) y la meta se aplica a cada una.
 */
const FOLLOWER_REPORT_WEEKS = 8;

export async function getFollowerReport(
  params: { platform?: Platform; account?: string; goal?: number; weeks?: number } = {},
) {
  const scope = await scopeFor(params);
  const { accountSeries } = await readGrowth(scope);
  const goal = params.goal ?? DEFAULT_FOLLOWER_GOAL;
  const weeks = params.weeks ?? FOLLOWER_REPORT_WEEKS;

  // Solo se leen los snapshots de las semanas reportadas (+1 de margen para el
  // delta de borde): leer la historia completa de todas las cuentas pasaba de
  // los 60 s del MCP. La semana de margen sale inflada y se descarta con
  // `sinceWeek` (ver `readSnapshotSeries`).
  const sinceWeek = weekKey(new Date(Date.now() - (weeks - 1) * 7 * 86_400_000), CREATOR_TIMEZONE);
  const capturedSince = new Date(Date.parse(`${sinceWeek}T00:00:00Z`) - 7 * 86_400_000);

  const accounts = await Promise.all(
    accountSeries.map(async (s) => {
      const series = await readSnapshotSeries({ account: { accountId: s.accountId } }, capturedSince);
      const report = followerReport({
        points: s.points.map((p) => ({
          capturedAt: new Date(p.capturedAt),
          followers: p.followers,
        })),
        series,
        goal,
        weeks,
        sinceWeek,
      });
      return { platform: s.platform, handle: s.handle, isPrimary: s.isPrimary, ...report };
    }),
  );

  return {
    goal,
    timeZone: CREATOR_TIMEZONE,
    accounts,
    note:
      "Semanas lunes-domingo en hora del creador. followersGained null = sin lecturas esa semana (≠ 0); la primera y la semana en curso suelen ser parciales. followersPer1kViews = seguidores ganados / vistas ganadas × 1.000 (vistas de TODO el catálogo de la cuenta esa semana, no solo de lo publicado). La proyección extrapola el ritmo lineal de la ventana: es null si el ritmo es ≤ 0 o si aún no hay historia tan larga.",
  };
}

const ATTRIBUTION_DEFAULT_DAYS = 30;

/**
 * Seguidores ganados por la cuenta en la ventana de cada video (día de
 * publicación + el siguiente). Correlación, no causalidad: el delta de la
 * cuenta lo mueve todo el catálogo. Por eso cada video dice si comparte
 * ventana con otro de su misma cuenta.
 */
export async function getFollowerAttribution(
  params: { platform?: Platform; account?: string; sinceDays?: number; limit?: number } = {},
) {
  const sinceDays = params.sinceDays ?? ATTRIBUTION_DEFAULT_DAYS;
  const scope = await scopeFor(params);
  const [{ videos, accountSeries }, handles] = await Promise.all([
    readGrowth(scope),
    accountHandles(),
  ]);

  const deltasByAccount = new Map<string, FollowerDelta[]>(
    accountSeries.map((s) => [
      s.accountId,
      dailyFollowerDeltas(
        s.points.map((p) => ({ capturedAt: new Date(p.capturedAt), followers: p.followers })),
      ),
    ]),
  );
  const cutoff = Date.now() - sinceDays * 86_400_000;
  const recent = videos.filter((r) => r.video.publishedAt.getTime() >= cutoff);
  const attributed = attributeFollowers(recent, deltasByAccount);

  return {
    sinceDays,
    videosInWindow: recent.length,
    withObservedWindow: attributed.length,
    note:
      "gained = seguidores que ganó la CUENTA en el día de publicación y el siguiente (hora del creador). Correlación, no causalidad: el delta lo mueve todo el catálogo. sharedWindow = otro video de la misma cuenta cae en la misma ventana, así que el crédito es compartido. Los videos sin lecturas de seguidores en su ventana se omiten.",
    videos: attributed.slice(0, params.limit ?? 20).map((a) => ({
      ...videoSummary(a.row, handles),
      followersGained: a.gained,
      followersPer1kViews:
        a.row.metrics.views > 0
          ? Math.round((a.gained / a.row.metrics.views) * 1000 * 100) / 100
          : null,
      sharedWindow: a.sharedWindow,
    })),
  };
}


// ------------------------------------------------------ comentarios

const COMMENTS_DEFAULT_DAYS = 30;

/**
 * Busca en los comentarios guardados (solo Instagram: TikTok no los da por API
 * oficial). `query` filtra por texto; `terms` cuenta menciones por término —
 * pensado para pasarle la lista de campeones y ver cuáles pide la audiencia.
 * Ignora mayúsculas, acentos y apóstrofes ("Kai'Sa" = "kaisa").
 */
export async function searchComments(params: {
  query?: string;
  terms?: string[];
  account?: string;
  externalId?: string;
  sinceDays?: number;
  limit?: number;
}) {
  const sinceDays = params.sinceDays ?? COMMENTS_DEFAULT_DAYS;
  const since = new Date(Date.now() - sinceDays * 86_400_000);
  const [all, handles, scoped] = await Promise.all([
    readComments(since),
    accountHandles(),
    params.account
      ? scopeFor({ platform: "instagram", account: params.account })
      : Promise.resolve(null),
  ]);

  const accountId =
    scoped && typeof scoped.account === "object" ? scoped.account.accountId : null;
  const inScope = all.filter(
    (c) =>
      (!accountId || c.video.accountId === accountId) &&
      (!params.externalId || c.video.externalId === params.externalId),
  );
  const query = params.query;
  const matches = query
    ? inScope.filter((c) => mentions(normalizeText(c.text), query))
    : inScope;

  return {
    sinceDays,
    platform: "instagram",
    totals: {
      comments: inScope.length,
      videos: new Set(inScope.map((c) => c.videoId)).size,
      matching: matches.length,
    },
    mentions: params.terms?.length ? countMentions(inScope, params.terms) : undefined,
    note:
      inScope.length === 0
        ? "Sin comentarios guardados en la ventana. Se capturan cada noche (20:00) de los Reels de los últimos 14 días, y solo si el token de Instagram tiene el permiso instagram_business_manage_comments: sin él Meta responde vacío (ver docs/permisos-instagram.md)."
        : "Solo comentarios top-level (los 50 más recientes de cada Reel por captura). mentions cuenta comentarios que nombran el término como palabra completa; likes = likes de esos comentarios.",
    comments: matches.slice(0, params.limit ?? 50).map((c) => ({
      text: c.text,
      username: c.username,
      likeCount: c.likeCount,
      replyCount: c.replyCount,
      commentedAt: c.commentedAt,
      video: {
        account: handles.get(c.video.accountId) ?? null,
        externalId: c.video.externalId,
        caption: c.video.caption,
        url: c.video.url,
        publishedAt: c.video.publishedAt,
      },
    })),
  };
}


// ------------------------------------------------------ TikTok Studio

const STUDIO_DEFAULT_DAYS = 56;

const daysAgoKey = (days: number) =>
  dayKey(new Date(Date.now() - days * 86_400_000), CREATOR_TIMEZONE);

/**
 * Cuándo está conectada la audiencia (FollowerActivity importado de TikTok
 * Studio), por cuenta. Distinto de `bestPublishSlotByHistory`, que mide cuándo
 * rindió lo publicado.
 */
export async function getAudienceActivity(
  params: { platform?: Platform; account?: string; sinceDays?: number } = {},
) {
  const sinceDays = params.sinceDays ?? STUDIO_DEFAULT_DAYS;
  const scope = await scopeFor({ platform: params.platform ?? "tiktok", account: params.account });
  const accounts = await resolveAccounts(scope);
  const sinceDay = daysAgoKey(sinceDays);

  const results = await Promise.all(
    accounts.map(async (a) => ({
      platform: a.platform,
      handle: a.handle,
      ...audienceByHour(await readFollowerActivity(a.accountId, sinceDay)),
    })),
  );
  return {
    sinceDays,
    note: "Seguidores activos por hora según TikTok Studio (FollowerActivity), promediados por hora entre los días importados; horas en la hora local con que Studio hizo la descarga. days = 0 → esa cuenta no tiene descargas importadas en la ventana: ver docs/importar-studio.md (Studio solo guarda 7 días, hay que importar cada semana).",
    accounts: results,
  };
}

/**
 * Lo que solo da TikTok Studio, día por día y por cuenta (vistas oficiales,
 * visitas al perfil, público nuevo vs. que regresa, seguidores) junto a las
 * vistas que estima Reels Analytics con deltas de snapshots — para ver qué tanto
 * cuadra el estimado, y para usar el dato oficial donde existe.
 */
export async function getStudioDaily(
  params: { platform?: Platform; account?: string; sinceDays?: number } = {},
) {
  const sinceDays = params.sinceDays ?? 28;
  const scope = await scopeFor({ platform: params.platform ?? "tiktok", account: params.account });
  const accounts = await resolveAccounts(scope);
  const sinceDay = daysAgoKey(sinceDays);
  // Snapshots desde una semana antes de la ventana: el margen absorbe el
  // "tramo 0" inflado de las series recortadas (ver `readSnapshotSeries`).
  const capturedSince = new Date(Date.parse(`${sinceDay}T00:00:00Z`) - 7 * 86_400_000);

  const results = await Promise.all(
    accounts.map(async (a) => {
      const [studio, series] = await Promise.all([
        readStudioDaily(a.accountId, sinceDay),
        readSnapshotSeries({ account: { accountId: a.accountId } }, capturedSince),
      ]);
      const buckets = new Map(
        buildTimeline({ publishedAt: [], series, followerDeltas: [] }, "day").map((b) => [
          b.bucket,
          b,
        ]),
      );
      // Días antes de la primera captura de la cuenta: sin estimado (null),
      // no "0 vistas" — un 0 se leería como que el estimado se quedó corto.
      const firstCapture = series
        .flatMap((v) => v.points.map((p) => p.capturedAt.getTime()))
        .reduce((min, t) => Math.min(min, t), Infinity);
      const firstDay = Number.isFinite(firstCapture)
        ? dayKey(new Date(firstCapture), CREATOR_TIMEZONE)
        : null;
      const days = studio.map((d) => {
        const covered = firstDay !== null && d.day >= firstDay;
        const bucket = buckets.get(d.day);
        const snapshotViews = covered ? (bucket?.viewsGained ?? 0) : null;
        // La parte del tramo publicación → 1.ª captura: vistas reales cuyo día
        // no se observó. Si pesa, el cociente de ese día no es comparable.
        const snapshotViewsEstimated = covered ? (bucket?.viewsGainedEstimated ?? 0) : null;
        const viewers =
          d.newViewers !== null && d.returningViewers !== null
            ? d.newViewers + d.returningViewers
            : null;
        return {
          ...d,
          snapshotViews,
          snapshotViewsEstimated,
          snapshotVsStudio:
            snapshotViews !== null && d.views && d.views > 0
              ? Number((snapshotViews / d.views).toFixed(3))
              : null,
          returningShare:
            viewers && viewers > 0 ? Number((d.returningViewers! / viewers).toFixed(3)) : null,
          followersPer1kViews:
            d.followersGained !== null && d.views && d.views > 0
              ? Number(((d.followersGained / d.views) * 1000).toFixed(2))
              : null,
        };
      });
      const sum = (pick: (x: (typeof days)[number]) => number | null) =>
        days.reduce((acc, x) => acc + (pick(x) ?? 0), 0);
      const studioViews = sum((x) => (x.views !== null ? x.views : null));
      return {
        platform: a.platform,
        handle: a.handle,
        studioDays: days.length,
        totals: days.length
          ? {
              studioViews,
              // Solo días con las DOS cifras, para que el total sea comparable.
              snapshotViews: sum((x) => (x.views !== null ? x.snapshotViews : null)),
              studioViewsComparable: sum((x) =>
                x.views !== null && x.snapshotViews !== null ? x.views : null,
              ),
              profileViews: sum((x) => x.profileViews),
              followersGained: sum((x) => x.followersGained),
            }
          : null,
        days,
      };
    }),
  );
  return {
    sinceDays,
    note: "views/profileViews/newViewers/returningViewers/followersGained son los de TikTok Studio (importados de sus descargas: verdad oficial). snapshotViews = lo que estima Reels Analytics con deltas de snapshots para ese día (hora del creador); null = día anterior a la primera captura de la cuenta (sin estimado, no 0). snapshotViewsEstimated = parte de snapshotViews que viene del tramo publicación → 1.ª captura (reparto no observado: si pesa, ese día no es comparable). snapshotVsStudio < 1 = el estimado se queda corto. totals.snapshotViews se compara contra totals.studioViewsComparable (mismos días). Sin filas (studioDays = 0) → no hay descargas importadas en la ventana (docs/importar-studio.md).",
    accounts: results,
  };
}
