/**
 * "Cuándo está conectada tu audiencia", desde el FollowerActivity de TikTok
 * Studio (seguidores activos por hora). Puro y testeado.
 *
 * Es lo que la etiqueta "Mejor hora" prometía y no medía: `bestBucket` dice
 * cuándo rindió lo publicado; esto dice cuándo hay seguidores en línea. Studio
 * solo guarda 7 días, así que el valor está en acumular las descargas de cada
 * lunes.
 *
 * Las horas son las de la descarga, que Studio muestra en la hora local de
 * quien la baja (la del creador): no se convierten.
 */

export interface ActivityRow {
  day: string; // YYYY-MM-DD
  hour: number; // 0-23
  activeFollowers: number;
}

export interface HourActivity {
  hour: number;
  /** promedio de seguidores activos a esa hora, entre los días con dato. */
  weekday: number | null;
  weekend: number | null;
  all: number | null;
  /** `all` como fracción del pico (1 = la hora pico). */
  relativeToPeak: number | null;
}

export interface AudienceActivity {
  days: number;
  firstDay: string | null;
  lastDay: string | null;
  hours: HourActivity[];
  peak: { weekday: number | null; weekend: number | null; all: number | null };
}

const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

/** Lunes-viernes vs. sábado-domingo, por la fecha calendario de la clave. */
function isWeekend(day: string): boolean {
  const dow = new Date(`${day}T12:00:00Z`).getUTCDay();
  return dow === 0 || dow === 6;
}

function peakOf(hours: HourActivity[], key: "weekday" | "weekend" | "all"): number | null {
  let best: HourActivity | null = null;
  for (const h of hours) {
    const v = h[key];
    if (v !== null && (best === null || v > (best[key] ?? -Infinity))) best = h;
  }
  return best?.hour ?? null;
}

export function audienceByHour(rows: ActivityRow[]): AudienceActivity {
  const days = [...new Set(rows.map((r) => r.day))].sort();
  const hours: HourActivity[] = Array.from({ length: 24 }, (_, hour) => {
    const at = rows.filter((r) => r.hour === hour);
    return {
      hour,
      weekday: avg(at.filter((r) => !isWeekend(r.day)).map((r) => r.activeFollowers)),
      weekend: avg(at.filter((r) => isWeekend(r.day)).map((r) => r.activeFollowers)),
      all: avg(at.map((r) => r.activeFollowers)),
      relativeToPeak: null,
    };
  });
  const top = Math.max(...hours.map((h) => h.all ?? 0));
  for (const h of hours) {
    if (h.all !== null && top > 0) h.relativeToPeak = Math.round((h.all / top) * 1000) / 1000;
    for (const k of ["weekday", "weekend", "all"] as const) {
      if (h[k] !== null) h[k] = Math.round(h[k]!);
    }
  }
  return {
    days: days.length,
    firstDay: days[0] ?? null,
    lastDay: days.at(-1) ?? null,
    hours,
    peak: { weekday: peakOf(hours, "weekday"), weekend: peakOf(hours, "weekend"), all: peakOf(hours, "all") },
  };
}
