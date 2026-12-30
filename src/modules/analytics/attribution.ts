import { dayKey, hourOfDay } from "@/core/lib/datetime";
import { accountKey, CREATOR_TIMEZONE, type VideoWithMetrics } from "./insights";

/**
 * Atribución de seguidores: cruza los deltas diarios de seguidores de la cuenta
 * con las fechas de publicación. Es **correlación, no causalidad** — el delta de
 * la cuenta es global (lo mueve todo el catálogo, no solo el video nuevo); aun
 * así, los picos que coinciden con una publicación son la mejor pista disponible.
 */

const DAY_MS = 86_400_000;

/** Ventana de atribución: día de publicación + día siguiente. */
export const ATTRIBUTION_WINDOW_DAYS = 2;

export interface FollowerDelta {
  /** día `YYYY-MM-DD` (zona del creador) al que se atribuye el delta. */
  day: string;
  delta: number;
  /** días que abarca el delta (>1 si hubo huecos de ingesta). */
  spanDays: number;
}

/**
 * Hora local de la lectura que representa a cada día: la del cron de la mañana.
 * Las ventanas de vistas de `timeline.ts` van de 08:00 a 08:00 (se atribuyen al
 * día donde empiezan), así que los seguidores tienen que usar el mismo corte o
 * `followersPer1kViews` cruzaría ventanas desfasadas.
 */
export const FOLLOWER_ANCHOR_HOUR = 8;

/**
 * Una lectura de seguidores por día observado, en orden: la más cercana a las
 * `FOLLOWER_ANCHOR_HOUR` (puede haber varias: cron de la mañana, captura de las
 * 20:00, botón).
 *
 * Antes tomaba la ÚLTIMA lectura del día. Con un solo cron a las 08:00 daba lo
 * mismo, pero con la captura de las 20:00 (dic 2026) la ventana atribuida al
 * lunes pasaba a ser lunes 20:00 → martes 20:00: 20 de sus 24 horas eran del
 * martes, y quedaba 12 h corrida respecto de las vistas.
 */
export function dailyFollowerReadings(
  points: { capturedAt: Date; followers: number | null }[],
  timeZone = CREATOR_TIMEZONE,
): { day: string; followers: number }[] {
  const byDay = new Map<string, { distance: number; t: number; followers: number }>();
  for (const p of points) {
    if (p.followers === null) continue;
    const key = dayKey(p.capturedAt, timeZone);
    const local = hourOfDay(p.capturedAt, timeZone) + p.capturedAt.getUTCMinutes() / 60;
    const distance = Math.abs(local - FOLLOWER_ANCHOR_HOUR);
    const prev = byDay.get(key);
    // Empate (misma distancia): gana la más reciente, como antes.
    if (
      !prev ||
      distance < prev.distance ||
      (distance === prev.distance && p.capturedAt.getTime() > prev.t)
    ) {
      byDay.set(key, { distance, t: p.capturedAt.getTime(), followers: p.followers });
    }
  }

  return [...byDay.entries()]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([day, { followers }]) => ({ day, followers }));
}

/**
 * Deltas de seguidores entre días observados (`dailyFollowerReadings`): resta
 * cada lectura contra la del día observado anterior; si hubo hueco, `spanDays`
 * lo delata en vez de repartir a ciegas.
 *
 * Atribución: al día donde INICIA la ventana (la observación anterior), igual
 * que los deltas de vistas en `timeline.ts`.
 */
export function dailyFollowerDeltas(
  points: { capturedAt: Date; followers: number | null }[],
  timeZone = CREATOR_TIMEZONE,
): FollowerDelta[] {
  const days = dailyFollowerReadings(points, timeZone);
  const deltas: FollowerDelta[] = [];
  for (let i = 1; i < days.length; i++) {
    const current = days[i];
    const previous = days[i - 1];
    deltas.push({
      day: previous.day,
      delta: current.followers - previous.followers,
      // Las claves YYYY-MM-DD se parsean como UTC: la resta da días calendario.
      spanDays: Math.round((Date.parse(current.day) - Date.parse(previous.day)) / DAY_MS),
    });
  }
  return deltas;
}

/**
 * Deltas diarios de seguidores de VARIAS cuentas, sumados por día.
 *
 * Cada cuenta se calcula por separado y recién después se suma. Aplanar las
 * lecturas de todas las cuentas antes de calcular (lo que se hacía) rompe con
 * dos o más: `dailyFollowerDeltas` se queda con la última lectura del día, que
 * saltaría entre una cuenta de miles de seguidores y una de decenas, y el
 * delta resultante serían miles de seguidores inventados.
 */
export function followerDeltasByDay(
  series: { points: { capturedAt: string; followers: number | null }[] }[],
  timeZone = CREATOR_TIMEZONE,
): { day: string; delta: number }[] {
  const byDay = new Map<string, number>();
  for (const s of series) {
    const deltas = dailyFollowerDeltas(
      s.points.map((p) => ({ capturedAt: new Date(p.capturedAt), followers: p.followers })),
      timeZone,
    );
    for (const d of deltas) byDay.set(d.day, (byDay.get(d.day) ?? 0) + d.delta);
  }
  return [...byDay.entries()]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([day, delta]) => ({ day, delta }));
}

export interface AttributedVideo {
  row: VideoWithMetrics;
  /** seguidores ganados por la cuenta en la ventana del video. */
  gained: number;
  /** true si otro video de la misma cuenta comparte la ventana. */
  sharedWindow: boolean;
}

/**
 * Seguidores ganados en la ventana de cada video (publicación + día siguiente).
 * Los videos sin deltas observados en su ventana se omiten (no se inventa dato);
 * si varios videos comparten ventana, se marca — el crédito es de todos ellos.
 *
 * Los deltas van por CUENTA (llave `accountKey`): un video solo puede llevarse
 * crédito por los seguidores de la cuenta donde se publicó.
 */
export function attributeFollowers(
  videos: VideoWithMetrics[],
  deltasByAccount: ReadonlyMap<string, FollowerDelta[]>,
  timeZone = CREATOR_TIMEZONE,
  windowDays = ATTRIBUTION_WINDOW_DAYS,
): AttributedVideo[] {
  const windows = videos.map((row) => {
    const days = new Set<string>();
    for (let d = 0; d < windowDays; d++) {
      days.add(
        dayKey(new Date(row.video.publishedAt.getTime() + d * DAY_MS), timeZone),
      );
    }
    return { row, days };
  });

  const results: AttributedVideo[] = [];
  for (const w of windows) {
    const deltas = deltasByAccount.get(accountKey(w.row)) ?? [];
    const inWindow = deltas.filter((d) => w.days.has(d.day));
    if (inWindow.length === 0) continue;
    results.push({
      row: w.row,
      gained: inWindow.reduce((sum, d) => sum + d.delta, 0),
      sharedWindow: windows.some(
        (o) =>
          o !== w &&
          accountKey(o.row) === accountKey(w.row) &&
          [...o.days].some((d) => w.days.has(d)),
      ),
    });
  }
  return results.sort((a, b) => b.gained - a.gained);
}
