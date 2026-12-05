import { dayKey, monthKey, monthLabel, weekKey } from "@/core/lib/datetime";
import { CREATOR_TIMEZONE } from "./insights";

/**
 * Línea de tiempo de actividad: agrupa por día/semana/mes lo publicado, las
 * métricas GANADAS (deltas entre snapshots consecutivos) y los seguidores
 * ganados. Pura y testeable.
 *
 * Atribución de los deltas: al periodo donde INICIA la ventana (la captura
 * anterior), no al de la captura que los observó. El cron corre ~08:35, así
 * que el delta observado el lunes es casi todo actividad del domingo — sobre
 * todo la noche, que es hora pico. Atribuirlo al día de captura corría todos
 * los días uno hacia adelante y hacía que la semana Lun–Dom incluyera el
 * domingo de la semana ANTERIOR y excluyera el propio.
 *
 * **El tramo 0 (publicación → primera captura) también cuenta.** Durante meses
 * los bucles de deltas arrancaban en el segundo snapshot, así que las vistas
 * que un video juntó antes de su primera foto solo se usaban como sustraendo y
 * no entraban en ningún periodo: la suma de vistas por día daba ~46 % de lo
 * real (dic 2026, cruzado contra TikTok Studio), y un video con una sola foto
 * aportaba cero. En video corto la mayor parte de la vida ocurre en las
 * primeras horas, así que ese tramo es justo el que más pesa. Ahora el tramo 0
 * se atribuye al periodo de la PUBLICACIÓN (misma regla de inicio de ventana) y
 * se reporta aparte en `viewsGainedEstimated`: su reparto interno no se observó
 * (la mediana del hueco es de 12-15 h con la ingesta corriendo, pero llega a
 * días en los videos anteriores a la ingesta), así que la UI puede decirlo en
 * vez de fingir precisión.
 */

export type Granularity = "day" | "week" | "month";

export interface SnapshotPoint {
  capturedAt: Date;
  views: number;
  likes: number;
  comments: number;
  shares: number;
}

/**
 * Serie de snapshots de UN video, pareada con su fecha de publicación. El pareo
 * es parte del contrato: sin `publishedAt` no se puede atribuir el tramo 0, y
 * antes esto viajaba como dos listas sueltas (fechas por un lado, series por
 * otro) que era imposible emparejar.
 *
 * No confundir con `VideoSeries` de `history.ts`: esa es por EDAD (días desde
 * la publicación, para benchmarks) y esta por CALENDARIO (para los periodos).
 */
export interface TimelineSeries {
  publishedAt: Date;
  points: SnapshotPoint[];
}

export interface TimelineInput {
  /** publicaciones del catálogo del alcance — solo para CONTAR `videosPublished`. */
  publishedAt: Date[];
  /** series por video (para los deltas), cada una con su fecha de publicación. */
  series: TimelineSeries[];
  /** deltas diarios de seguidores ya calculados (clave de día del creador). */
  followerDeltas: { day: string; delta: number }[];
}

export interface TimelineBucket {
  /** clave del periodo: YYYY-MM-DD (día / lunes de la semana) o YYYY-MM. */
  bucket: string;
  videosPublished: number;
  viewsGained: number;
  likesGained: number;
  commentsGained: number;
  sharesGained: number;
  /**
   * Parte de `viewsGained` que viene del tramo publicación → 1.ª captura (ver
   * cabecera). Son vistas reales, pero su reparto dentro de la ventana no se
   * observó; sirve para que la UI avise cuando pesan.
   */
  viewsGainedEstimated: number;
  /** null = sin observaciones de seguidores en el periodo (≠ 0). */
  followersGained: number | null;
}

export function bucketKeyFor(
  granularity: Granularity,
  timeZone = CREATOR_TIMEZONE,
): (date: Date) => string {
  if (granularity === "day") return (d) => dayKey(d, timeZone);
  if (granularity === "week") return (d) => weekKey(d, timeZone);
  return (d) => monthKey(d, timeZone);
}

/** Re-agrupa una clave de día (ya calendario del creador) a su bucket. */
function rebucketDay(day: string, granularity: Granularity): string {
  if (granularity === "day") return day;
  // El día ya es calendario local; se re-agrupa en UTC para no desplazarlo.
  const noon = new Date(`${day}T12:00:00Z`);
  return granularity === "week" ? weekKey(noon, "UTC") : monthKey(noon, "UTC");
}

interface Gain {
  views: number;
  likes: number;
  comments: number;
  shares: number;
  estimated: number;
}

export function buildTimeline(
  input: TimelineInput,
  granularity: Granularity,
  timeZone = CREATOR_TIMEZONE,
): TimelineBucket[] {
  const keyFor = bucketKeyFor(granularity, timeZone);

  const published = new Map<string, number>();
  for (const date of input.publishedAt) {
    const key = keyFor(date);
    published.set(key, (published.get(key) ?? 0) + 1);
  }

  const gains = new Map<string, Gain>();
  const gainAt = (key: string): Gain => {
    const g = gains.get(key) ?? {
      views: 0,
      likes: 0,
      comments: 0,
      shares: 0,
      estimated: 0,
    };
    gains.set(key, g);
    return g;
  };

  for (const { publishedAt, points } of input.series) {
    if (points.length === 0) continue;
    const sorted = [...points].sort(
      (a, b) => a.capturedAt.getTime() - b.capturedAt.getTime(),
    );

    // Tramo 0: publicación → primera captura. Guarda por si el reloj de la
    // plataforma deja la publicación DESPUÉS de la foto (datos raros): en ese
    // caso el tramo va al periodo de la foto, nunca al futuro.
    const first = sorted[0];
    const originAt =
      publishedAt.getTime() <= first.capturedAt.getTime()
        ? publishedAt
        : first.capturedAt;
    const o = gainAt(keyFor(originAt));
    o.views += first.views;
    o.likes += first.likes;
    o.comments += first.comments;
    o.shares += first.shares;
    o.estimated += first.views;

    for (let i = 1; i < sorted.length; i++) {
      // Ventana sorted[i-1] → sorted[i]: las vistas ocurrieron a partir de la
      // captura ANTERIOR (ver nota de atribución en la cabecera del módulo).
      const g = gainAt(keyFor(sorted[i - 1].capturedAt));
      g.views += sorted[i].views - sorted[i - 1].views;
      g.likes += sorted[i].likes - sorted[i - 1].likes;
      g.comments += sorted[i].comments - sorted[i - 1].comments;
      g.shares += sorted[i].shares - sorted[i - 1].shares;
    }
  }

  const followers = new Map<string, number>();
  for (const d of input.followerDeltas) {
    const key = rebucketDay(d.day, granularity);
    followers.set(key, (followers.get(key) ?? 0) + d.delta);
  }

  const keys = new Set([
    ...published.keys(),
    ...gains.keys(),
    ...followers.keys(),
  ]);
  return [...keys].sort().map((bucket) => {
    const g = gains.get(bucket);
    return {
      bucket,
      videosPublished: published.get(bucket) ?? 0,
      viewsGained: g?.views ?? 0,
      likesGained: g?.likes ?? 0,
      commentsGained: g?.comments ?? 0,
      sharesGained: g?.shares ?? 0,
      viewsGainedEstimated: g?.estimated ?? 0,
      followersGained: followers.get(bucket) ?? null,
    };
  });
}

export interface MonthGained {
  month: string;
  label: string;
  /** vistas ganadas en el mes según los deltas entre snapshots consecutivos. */
  gained: number;
  /** parte de `gained` que viene del tramo publicación → 1.ª captura. */
  estimated: number;
}

/**
 * Momentum del catálogo: vistas GANADAS por mes calendario. Responde "¿cuánto
 * creció todo mi contenido este mes?" — distinto de `videosByPublishMonth`
 * ("¿cómo rindió lo publicado este mes?"). Los deltas negativos (correcciones
 * de la plataforma) se suman tal cual.
 *
 * Vive aquí, sobre `buildTimeline`, y no en `insights.ts`: era un segundo bucle
 * de deltas en paralelo —con su propia regla de atribución, al mes donde
 * TERMINA la ventana— y por eso el Overview y `/growth` salían corridos una
 * ventana entre sí y los dos arrastraban el mismo bug del tramo 0. Un solo
 * primitivo de deltas en todo el proyecto.
 */
export function gainedByMonth(
  series: TimelineSeries[],
  timeZone = CREATOR_TIMEZONE,
): MonthGained[] {
  return buildTimeline(
    { publishedAt: [], series, followerDeltas: [] },
    "month",
    timeZone,
  ).map((b) => ({
    month: b.bucket,
    label: monthLabel(b.bucket),
    gained: Math.round(b.viewsGained),
    estimated: Math.round(b.viewsGainedEstimated),
  }));
}
