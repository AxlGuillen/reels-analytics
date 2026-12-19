import { dailyFollowerDeltas } from "./attribution";
import { CREATOR_TIMEZONE } from "./insights";
import { buildTimeline, type TimelineSeries } from "./timeline";

/**
 * Reporte de seguidores de UNA cuenta: ganados por semana, cuántos seguidores
 * trae cada 1.000 vistas, y una proyección a una meta (p. ej. 10.000) al ritmo
 * reciente. Puro y testeado.
 *
 * Siempre por cuenta: los seguidores de dos cuentas no se suman antes de
 * calcular deltas (ver `followerDeltasByDay`), y "seguidores por 1.000 vistas"
 * solo significa algo dentro de un mismo nicho y audiencia.
 */

const DAY_MS = 86_400_000;

/** Meta por defecto: la del canal principal (dic 2026). */
export const DEFAULT_FOLLOWER_GOAL = 10_000;
/** Ventanas de ritmo para la proyección, en semanas. */
export const PACE_WINDOWS_WEEKS = [2, 4] as const;

export interface FollowerWeek {
  /** lunes de la semana (YYYY-MM-DD, zona del creador). */
  week: string;
  /** null = sin observaciones de seguidores esa semana (≠ 0). */
  followersGained: number | null;
  viewsGained: number;
  /** seguidores ganados por cada 1.000 vistas ganadas; null sin base. */
  followersPer1kViews: number | null;
}

export interface FollowerProjection {
  windowWeeks: number;
  /** seguidores por semana en la ventana (puede ser ≤ 0). */
  weeklyPace: number;
  /** null si el ritmo es ≤ 0: no hay proyección honesta "al infinito". */
  weeksToGoal: number | null;
  /** fecha estimada (YYYY-MM-DD) en que se alcanza la meta; null igual que arriba. */
  eta: string | null;
  /** días reales entre las dos lecturas usadas (la ventana pedida, si hubo dato). */
  observedDays: number;
}

export interface FollowerReport {
  current: number | null;
  observedAt: string | null;
  goal: number;
  remaining: number | null;
  reached: boolean;
  weeks: FollowerWeek[];
  /** una por ventana de `PACE_WINDOWS_WEEKS`; null si no hay historia tan larga. */
  projections: { windowWeeks: number; projection: FollowerProjection | null }[];
}

export interface FollowerReportInput {
  points: { capturedAt: Date; followers: number | null }[];
  /** series de vistas de los videos de ESTA cuenta. */
  series: TimelineSeries[];
  goal?: number;
  /** semanas a devolver en `weeks` (las más recientes). */
  weeks?: number;
  /**
   * Descarta las semanas anteriores a esta clave (lunes YYYY-MM-DD). Necesario
   * cuando `series` viene recortada por fecha de captura: la semana de margen
   * tiene deltas parciales y no debe salir en el reporte.
   */
  sinceWeek?: string;
  timeZone?: string;
}

/** Ritmo a partir de la lectura más reciente y la última a ≥ `windowWeeks` atrás. */
export function projectFollowers(
  points: { capturedAt: Date; followers: number }[],
  goal: number,
  windowWeeks: number,
  timeZone = CREATOR_TIMEZONE,
): FollowerProjection | null {
  if (points.length < 2) return null;
  const sorted = [...points].sort((a, b) => a.capturedAt.getTime() - b.capturedAt.getTime());
  const last = sorted.at(-1)!;
  const target = last.capturedAt.getTime() - windowWeeks * 7 * DAY_MS;
  // La lectura más reciente que esté al menos a `windowWeeks` de la última.
  // Sin historia tan larga no se proyecta: un ritmo de 3 días extrapolado a
  // meses es ruido con decimales.
  const base = [...sorted].reverse().find((p) => p.capturedAt.getTime() <= target);
  if (!base) return null;

  const observedDays = (last.capturedAt.getTime() - base.capturedAt.getTime()) / DAY_MS;
  const perDay = (last.followers - base.followers) / observedDays;
  const weeklyPace = perDay * 7;
  const remaining = goal - last.followers;
  const reachable = perDay > 0 && remaining > 0;
  const days = reachable ? remaining / perDay : null;

  return {
    windowWeeks,
    weeklyPace: Math.round(weeklyPace * 10) / 10,
    weeksToGoal: days === null ? null : Math.round((days / 7) * 10) / 10,
    eta:
      days === null
        ? null
        : new Intl.DateTimeFormat("en-CA", { timeZone }).format(
            new Date(last.capturedAt.getTime() + days * DAY_MS),
          ),
    observedDays: Math.round(observedDays * 10) / 10,
  };
}

export function followerReport(input: FollowerReportInput): FollowerReport {
  const goal = input.goal ?? DEFAULT_FOLLOWER_GOAL;
  const timeZone = input.timeZone ?? CREATOR_TIMEZONE;
  const observed = input.points
    .filter((p): p is { capturedAt: Date; followers: number } => p.followers !== null)
    .sort((a, b) => a.capturedAt.getTime() - b.capturedAt.getTime());
  const last = observed.at(-1);

  const timeline = buildTimeline(
    {
      publishedAt: [],
      series: input.series,
      followerDeltas: dailyFollowerDeltas(observed, timeZone).map(({ day, delta }) => ({
        day,
        delta,
      })),
    },
    "week",
    timeZone,
  );

  // Solo semanas desde la primera lectura de seguidores: antes de eso las
  // vistas existen (tramo 0 de videos viejos) pero los seguidores no, y el
  // cociente saldría 0 por falta de dato, no por falta de seguidores.
  const firstWeek = timeline.find((b) => b.followersGained !== null)?.bucket;
  const weeks = timeline
    .filter((b) => firstWeek !== undefined && b.bucket >= firstWeek)
    .filter((b) => input.sinceWeek === undefined || b.bucket >= input.sinceWeek)
    .map((b) => ({
      week: b.bucket,
      followersGained: b.followersGained,
      viewsGained: b.viewsGained,
      followersPer1kViews:
        b.followersGained !== null && b.viewsGained > 0
          ? Math.round((b.followersGained / b.viewsGained) * 1000 * 100) / 100
          : null,
    }))
    .slice(-(input.weeks ?? 8));

  const current = last?.followers ?? null;
  return {
    current,
    observedAt: last?.capturedAt.toISOString() ?? null,
    goal,
    remaining: current === null ? null : Math.max(0, goal - current),
    reached: current !== null && current >= goal,
    weeks,
    projections: PACE_WINDOWS_WEEKS.map((w) => ({
      windowWeeks: w,
      projection: projectFollowers(observed, goal, w, timeZone),
    })),
  };
}
