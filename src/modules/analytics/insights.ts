import type { Video, VideoMetrics } from "@/core/domain";
import {
  hourOfDay,
  monthKey,
  monthLabel,
  weekday,
  weekdayIndex,
} from "@/core/lib/datetime";
import { median } from "./timeseries";
import {
  classifyContentType,
  contentTypeLabel,
  type ContentTypeKey,
} from "@/core/lib/content-type";

/**
 * Analítica derivada del modelo de dominio. Es cross-platform: opera sobre
 * `Video` + `VideoMetrics`, sin conocer TikTok ni Instagram.
 */

export interface VideoWithMetrics {
  video: Video;
  metrics: VideoMetrics;
}

/**
 * Zona horaria del creador para agrupar por día/hora de publicación.
 * El servidor corre en UTC, así que sin esto "mejor hora" saldría desfasada.
 * Ajústala a la de tu público principal.
 */
export const CREATOR_TIMEZONE = "America/Mexico_City";

/** Tasa de interacción de un video: (likes + comentarios + compartidos) / vistas. */
export function engagementRate(metrics: VideoMetrics): number {
  if (metrics.views <= 0) return 0;
  return (metrics.likes + metrics.comments + metrics.shares) / metrics.views;
}

export interface Bucket {
  label: string;
  /** promedio de vistas de los videos publicados en este bucket. */
  avgViews: number;
  /** mediana de vistas del bucket: es la que manda para elegir el "mejor". */
  medianViews: number;
  count: number;
}

/** Resume un grupo de vistas como bucket (promedio + mediana + n). */
function bucketOf(label: string, views: number[]): Bucket {
  return {
    label,
    avgViews: views.length > 0 ? views.reduce((a, b) => a + b, 0) / views.length : 0,
    medianViews: median(views) ?? 0,
    count: views.length,
  };
}

function averageBuckets(
  size: number,
  labelFor: (index: number) => string,
  indexFor: (row: VideoWithMetrics) => number,
  rows: VideoWithMetrics[],
): Bucket[] {
  const groups = Array.from({ length: size }, (): number[] => []);
  for (const row of rows) {
    groups[indexFor(row)].push(row.metrics.views);
  }
  return groups.map((views, i) => bucketOf(labelFor(i), views));
}

/**
 * Mínimo de videos para que un bucket pueda ganar el "mejor día / mejor hora".
 * Un solo video publicado a una hora rara no decide la estrategia del canal.
 */
export const BEST_BUCKET_MIN = 3;

/** Promedio de vistas por día de la semana (0 = domingo). */
export function viewsByWeekday(
  rows: VideoWithMetrics[],
  timeZone = CREATOR_TIMEZONE,
): Bucket[] {
  return averageBuckets(
    7,
    (i) => weekday(new Date(Date.UTC(2024, 0, 7 + i)), "UTC"),
    (row) => weekdayIndex(row.video.publishedAt, timeZone),
    rows,
  );
}

/** Promedio de vistas por hora de publicación (0-23). */
export function viewsByHour(
  rows: VideoWithMetrics[],
  timeZone = CREATOR_TIMEZONE,
): Bucket[] {
  return averageBuckets(
    24,
    (i) => `${i}:00`,
    (row) => hourOfDay(row.video.publishedAt, timeZone),
    rows,
  );
}

/**
 * Bucket con mayor MEDIANA de vistas, entre los que tienen al menos
 * `minCount` videos.
 *
 * Mediana y no promedio: con promedio, un solo viral se llevaba el bucket
 * entero y "mejor hora" decía domingo 1:00 por un video suelto. El mínimo de
 * videos cierra el otro agujero: una hora con un único video no compite.
 *
 * **Lo que esto mide y lo que no**: es rendimiento histórico de lo PUBLICADO en
 * ese día/hora (vistas de por vida), no cuándo está conectada la audiencia.
 * Para eso hace falta el FollowerActivity de TikTok Studio, que la API oficial
 * no expone. Las etiquetas de la UI dicen "histórico" por esto mismo. Si no hay
 * ningún bucket con `minCount`, baja el mínimo antes de devolver nada: mejor un
 * dato flojo y etiquetado que un guion vacío.
 */
export function bestBucket(
  buckets: Bucket[],
  minCount = BEST_BUCKET_MIN,
): Bucket | undefined {
  const pick = (floor: number) =>
    buckets
      .filter((b) => b.count >= floor)
      .reduce<Bucket | undefined>(
        (best, b) => (!best || b.medianViews > best.medianViews ? b : best),
        undefined,
      );
  return pick(minCount) ?? pick(1);
}

export interface HashtagStat {
  tag: string;
  count: number;
  totalViews: number;
  avgViews: number;
}

/**
 * Hashtags ordenados por vistas totales acumuladas. `exclude` permite omitir tags
 * (p. ej. los identificadores de tipo) para que el ranking sea de hashtags temáticos.
 */
export function topHashtags(
  rows: VideoWithMetrics[],
  limit = 10,
  exclude: ReadonlySet<string> = new Set(),
): HashtagStat[] {
  const byTag = new Map<string, { count: number; totalViews: number }>();
  for (const { video, metrics } of rows) {
    for (const tag of video.hashtags) {
      if (exclude.has(tag)) continue;
      const entry = byTag.get(tag) ?? { count: 0, totalViews: 0 };
      entry.count += 1;
      entry.totalViews += metrics.views;
      byTag.set(tag, entry);
    }
  }
  return [...byTag.entries()]
    .map(([tag, e]) => ({
      tag,
      count: e.count,
      totalViews: e.totalViews,
      avgViews: e.totalViews / e.count,
    }))
    .sort((a, b) => b.totalViews - a.totalViews)
    .slice(0, limit);
}

export interface Summary {
  totalVideos: number;
  totalViews: number;
  avgViews: number;
  /** promedio simple de tasas: cada video pesa igual (100 vistas = 100k vistas). */
  avgEngagement: number;
  /** interacciones totales / vistas totales: pesa por audiencia real. */
  weightedEngagement: number;
  bestVideo?: VideoWithMetrics;
}

/** Totales y promedios del conjunto de videos. */
export function summarize(rows: VideoWithMetrics[]): Summary {
  if (rows.length === 0) {
    return {
      totalVideos: 0,
      totalViews: 0,
      avgViews: 0,
      avgEngagement: 0,
      weightedEngagement: 0,
    };
  }
  const totalViews = rows.reduce((sum, r) => sum + r.metrics.views, 0);
  const totalEngagement = rows.reduce((sum, r) => sum + engagementRate(r.metrics), 0);
  const totalInteractions = rows.reduce(
    (sum, r) => sum + r.metrics.likes + r.metrics.comments + r.metrics.shares,
    0,
  );
  const bestVideo = rows.reduce((best, r) =>
    r.metrics.views > best.metrics.views ? r : best,
  );
  return {
    totalVideos: rows.length,
    totalViews,
    avgViews: totalViews / rows.length,
    avgEngagement: totalEngagement / rows.length,
    weightedEngagement: totalViews > 0 ? totalInteractions / totalViews : 0,
    bestVideo,
  };
}

/**
 * Vistas promedio por duración del video. Solo TikTok expone la duración
 * (IG no la da), así que los videos sin dato se omiten y se reporta cuántos.
 */
export function viewsByDuration(rows: VideoWithMetrics[]): Bucket[] {
  const buckets = [
    { label: "< 20 s", min: 0, max: 20 },
    { label: "20–40 s", min: 20, max: 40 },
    { label: "40–60 s", min: 40, max: 60 },
    { label: "60 s +", min: 60, max: Infinity },
  ];
  const groups = buckets.map((): number[] => []);
  for (const row of rows) {
    const d = row.video.durationSeconds;
    if (d == null) continue;
    const i = buckets.findIndex((b) => d >= b.min && d < b.max);
    if (i >= 0) groups[i].push(row.metrics.views);
  }
  return buckets.map((b, i) => bucketOf(b.label, groups[i]));
}

/** Texto "real" del caption: lo que va antes del primer hashtag. */
function captionText(caption: string | null): string {
  if (!caption) return "";
  const hashIndex = caption.indexOf("#");
  return (hashIndex >= 0 ? caption.slice(0, hashIndex) : caption).trim();
}

const EMOJI_RE = /\p{Extended_Pictographic}/u;

/**
 * Rendimiento por características del caption (longitud del texto antes de los
 * hashtags, si pregunta, si lleva emoji). Señales baratas y a veces reveladoras;
 * correlación, no causalidad.
 */
export function captionStats(rows: VideoWithMetrics[]): Bucket[] {
  const groups: { label: string; match: (text: string) => boolean }[] = [
    { label: "Sin texto (solo hashtags)", match: (t) => t.length === 0 },
    { label: "Corto (≤ 50)", match: (t) => t.length > 0 && t.length <= 50 },
    { label: "Medio (51–150)", match: (t) => t.length > 50 && t.length <= 150 },
    { label: "Largo (150 +)", match: (t) => t.length > 150 },
    { label: "Con pregunta", match: (t) => t.includes("?") || t.includes("¿") },
    { label: "Con emoji", match: (t) => EMOJI_RE.test(t) },
  ];
  return groups.map((g) =>
    bucketOf(
      g.label,
      rows
        .filter((r) => g.match(captionText(r.video.caption)))
        .map((r) => r.metrics.views),
    ),
  );
}

// `gainedByMonth` / `MonthGained` viven en `./timeline`: eran un segundo bucle
// de deltas en paralelo a `buildTimeline` y hoy se derivan de él.

export interface ContentTypeStat {
  key: ContentTypeKey | null;
  label: string;
  count: number;
  totalViews: number;
  avgViews: number;
  totalComments: number;
  avgEngagement: number;
}

/**
 * Agrupa por tipo de contenido (derivado de los hashtags, no persistido) y resume
 * cada grupo. Incluye "sin clasificar". Ordena por vistas promedio desc para ver
 * de un vistazo qué formato rinde más. Reusa `summarize`/`engagementRate`.
 */
export function groupByContentType(rows: VideoWithMetrics[]): ContentTypeStat[] {
  const groups = new Map<ContentTypeKey | null, VideoWithMetrics[]>();
  for (const row of rows) {
    const key = classifyContentType(row.video.hashtags);
    const list = groups.get(key) ?? [];
    list.push(row);
    groups.set(key, list);
  }

  return [...groups.entries()]
    .map(([key, groupRows]) => {
      const s = summarize(groupRows);
      const totalComments = groupRows.reduce((sum, r) => sum + r.metrics.comments, 0);
      return {
        key,
        label: contentTypeLabel(key),
        count: s.totalVideos,
        totalViews: s.totalViews,
        avgViews: s.avgViews,
        totalComments,
        avgEngagement: s.avgEngagement,
      };
    })
    .sort((a, b) => b.avgViews - a.avgViews);
}

export interface MonthStat {
  month: string;
  label: string;
  count: number;
  totalViews: number;
  avgViews: number;
  totalComments: number;
  avgEngagement: number;
}

/**
 * Cohorte por **mes de publicación**: cómo rindió lo publicado cada mes. Usa las
 * métricas actuales del video (no deltas). Ordena del mes más reciente al más viejo.
 */
export function videosByPublishMonth(
  rows: VideoWithMetrics[],
  timeZone = CREATOR_TIMEZONE,
): MonthStat[] {
  const byMonth = new Map<string, VideoWithMetrics[]>();
  for (const row of rows) {
    const key = monthKey(row.video.publishedAt, timeZone);
    const list = byMonth.get(key) ?? [];
    list.push(row);
    byMonth.set(key, list);
  }

  return [...byMonth.entries()]
    .map(([month, monthRows]) => {
      const s = summarize(monthRows);
      const totalComments = monthRows.reduce((sum, r) => sum + r.metrics.comments, 0);
      return {
        month,
        label: monthLabel(month),
        count: s.totalVideos,
        totalViews: s.totalViews,
        avgViews: s.avgViews,
        totalComments,
        avgEngagement: s.avgEngagement,
      };
    })
    .sort((a, b) => (a.month < b.month ? 1 : -1));
}

export interface CadenceBucket {
  label: string;
  /** videos cuyo gap desde la publicación anterior cae en este bucket. */
  count: number;
  avgViews: number;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Llave de la cuenta dueña de un video: su `accountId` si lo trae (lecturas
 * persistidas) o, si no, su plataforma (lecturas en vivo, una cuenta por
 * plataforma). Todo lo que agrupa "por cuenta" usa esta llave: con varias
 * cuentas por plataforma, agrupar por plataforma mezclaría sus videos.
 */
export function accountKey(row: VideoWithMetrics): string {
  return row.video.accountId ?? row.video.platform;
}

/**
 * Impacto del **espaciado** entre publicaciones. Para cada CUENTA ordena por
 * `publishedAt`, calcula el gap (días) desde el post anterior y agrupa en buckets
 * (mismo día / 1 día / 2–3 / 4+), promediando vistas. Responde si publicar más
 * seguido o más espaciado se asocia con mejor rendimiento. El primer video de cada
 * cuenta no tiene gap previo y se omite. Por cuenta y no por plataforma: dos
 * cuentas de TikTok intercaladas inventarían gaps de horas entre sí.
 */
export function postingCadence(rows: VideoWithMetrics[]): CadenceBucket[] {
  const buckets = [
    { label: "Mismo día", min: 0, max: 0 },
    { label: "1 día", min: 1, max: 1 },
    { label: "2–3 días", min: 2, max: 3 },
    { label: "4+ días", min: 4, max: Infinity },
  ];
  const sums = buckets.map(() => ({ views: 0, count: 0 }));

  const byAccount = new Map<string, VideoWithMetrics[]>();
  for (const row of rows) {
    const key = accountKey(row);
    const list = byAccount.get(key) ?? [];
    list.push(row);
    byAccount.set(key, list);
  }

  for (const list of byAccount.values()) {
    const sorted = [...list].sort(
      (a, b) => a.video.publishedAt.getTime() - b.video.publishedAt.getTime(),
    );
    for (let i = 1; i < sorted.length; i++) {
      const gapDays = Math.floor(
        (sorted[i].video.publishedAt.getTime() -
          sorted[i - 1].video.publishedAt.getTime()) /
          DAY_MS,
      );
      const bucketIndex = buckets.findIndex(
        (b) => gapDays >= b.min && gapDays <= b.max,
      );
      if (bucketIndex >= 0) {
        sums[bucketIndex].views += sorted[i].metrics.views;
        sums[bucketIndex].count += 1;
      }
    }
  }

  return buckets.map((b, i) => ({
    label: b.label,
    count: sums[i].count,
    avgViews: sums[i].count > 0 ? sums[i].views / sums[i].count : 0,
  }));
}
