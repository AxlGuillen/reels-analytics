import { dailyFollowerReadings } from "./attribution";
import { CREATOR_TIMEZONE } from "./insights";

/**
 * Forma pública de los datos del widget de iPhone (`/api/public/widget`).
 *
 * El widget calcula todo en el teléfono (metas, porcentajes, barras) a partir
 * de una lectura diaria de seguidores y las vistas ganadas por día de cada
 * canal; aquí solo se arman esas series.
 */

/** 14 deltas (esta semana y la anterior) necesitan 15 lecturas. */
export const WIDGET_READINGS = 15;
/** Un día de vistas por cada delta de seguidores. */
export const WIDGET_VIEW_DAYS = WIDGET_READINGS - 1;

const DAY_MS = 86_400_000;

/**
 * Canales del widget, en orden de dibujo. Lista cerrada a propósito: el
 * endpoint es público, así que una cuenta nueva no aparece ahí por conectarse;
 * se agrega aquí. `id` es también el prefijo de sus fotos en `public/widget/`.
 */
export const WIDGET_CHANNELS = [
  { id: "lol", nombre: "LoL", handle: "axelsine13" },
  { id: "anime", nombre: "Anime", handle: "axelsinedits" },
  { id: "guias", nombre: "Guías", handle: "axelsine" },
  { id: "valo", nombre: "Valo", handle: "axelsine.valo" },
] as const;

export interface WidgetFollowers {
  /** día `YYYY-MM-DD` (zona del creador) de la última lectura. */
  fecha: string;
  canales: { id: string; nombre: string; seguidores: number[] }[];
}

export interface WidgetPayload extends WidgetFollowers {
  /** `vistas`: ganadas por día; la última es la del día anterior a `fecha`. */
  canales: (WidgetFollowers["canales"][number] & { vistas: number[] })[];
}

export interface WidgetSeries {
  id: string;
  nombre: string;
  points: { capturedAt: string; followers: number | null }[];
}

/** `count` días calendario seguidos (`YYYY-MM-DD`) que terminan en `last`. */
function daysEndingOn(last: string, count: number): string[] {
  return Array.from({ length: count }, (_, i) =>
    new Date(Date.parse(last) - (count - 1 - i) * DAY_MS).toISOString().slice(0, 10),
  );
}

/**
 * Días de `vistas`, del más viejo al más nuevo: los 14 anteriores a `fecha`. La
 * lectura de la mañana de `fecha` es la que cierra el día anterior, así que
 * `vistas[i]` y `seguidores[i + 1] - seguidores[i]` hablan del mismo día.
 */
export function widgetViewDays(fecha: string): string[] {
  return daysEndingOn(fecha, WIDGET_READINGS).slice(0, WIDGET_VIEW_DAYS);
}

/** Vistas ganadas en cada día de `widgetViewDays`; 0 si el día no tuvo. */
export function viewsPerDay(
  daily: { bucket: string; viewsGained: number }[],
  fecha: string,
): number[] {
  const byDay = new Map(daily.map((b) => [b.bucket, b.viewsGained]));
  return widgetViewDays(fecha).map((day) => byDay.get(day) ?? 0);
}

/**
 * Serie de `WIDGET_READINGS` días seguidos por canal, todos terminando el mismo
 * día (el más reciente de cualquiera). Un día sin lectura repite la anterior
 * (cuenta como 0 ganados y el siguiente trae el acumulado) y lo previo a la
 * primera lectura repite esa primera: nunca se inventan seguidores nuevos.
 */
export function buildWidgetFollowers(
  series: WidgetSeries[],
  timeZone = CREATOR_TIMEZONE,
): WidgetFollowers {
  const daily = series.map((s) => ({
    ...s,
    readings: dailyFollowerReadings(
      s.points.map((p) => ({ capturedAt: new Date(p.capturedAt), followers: p.followers })),
      timeZone,
    ),
  }));

  const empty = daily.filter((s) => s.readings.length === 0).map((s) => s.id);
  if (daily.length === 0 || empty.length > 0) {
    throw new Error(`widget: canales sin lecturas de seguidores (${empty.join(", ") || "ninguno"})`);
  }

  const fecha = daily.map((s) => s.readings[s.readings.length - 1].day).sort().at(-1)!;
  const days = daysEndingOn(fecha, WIDGET_READINGS);

  return {
    fecha,
    canales: daily.map(({ id, nombre, readings }) => ({
      id,
      nombre,
      seguidores: days.map(
        (day) => (readings.findLast((r) => r.day <= day) ?? readings[0]).followers,
      ),
    })),
  };
}
