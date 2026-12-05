import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { dayKey } from "@/core/lib/datetime";
import { formatCount } from "@/core/lib/format";
import { resolveAccounts, type ReadGrowthOptions } from "@/modules/analytics/history";
import { CREATOR_TIMEZONE } from "@/modules/analytics/insights";
import { audienceByHour, type AudienceActivity } from "@/modules/studio/activity";
import { readFollowerActivity } from "@/modules/studio/read";

/** Ventana de FollowerActivity que se promedia (8 descargas semanales). */
const WINDOW_DAYS = 56;

const hourLabel = (h: number) => `${String(h).padStart(2, "0")}:00`;

/**
 * "Cuándo está conectada tu audiencia": seguidores activos por hora, desde el
 * FollowerActivity importado de TikTok Studio. Es la otra mitad de "Mejor hora
 * (histórico)": aquella dice cuándo rindió lo publicado, esta cuándo hay
 * seguidores en línea. Sin descargas importadas no se pinta (no hay nada que
 * decir y una card vacía en cada visita es ruido); ver docs/importar-studio.md.
 */
export async function AudienceActivityCard({ scope }: { scope: ReadGrowthOptions }) {
  const withData = await loadActivity(scope);
  if (withData.length === 0) return null;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-sm">Cuándo está conectada tu audiencia</CardTitle>
        <p className="text-xs text-muted-foreground">
          Seguidores activos por hora según TikTok Studio, promedio de los días importados. Es
          actividad real, no el rendimiento de lo publicado.
        </p>
      </CardHeader>
      <CardContent className="space-y-6">
        {withData.map(({ handle, activity }) => (
          <HourBars key={handle ?? "?"} handle={handle} activity={activity} />
        ))}
      </CardContent>
    </Card>
  );
}

/** Cuentas de TikTok del alcance que tienen FollowerActivity importado. */
async function loadActivity(scope: ReadGrowthOptions) {
  if (scope.platform === "instagram") return [];
  const accounts = (await resolveAccounts(scope)).filter((a) => a.platform === "tiktok");
  const sinceDay = dayKey(new Date(Date.now() - WINDOW_DAYS * 86_400_000), CREATOR_TIMEZONE);
  const all = await Promise.all(
    accounts.map(async (a) => ({
      handle: a.handle,
      activity: audienceByHour(await readFollowerActivity(a.accountId, sinceDay)),
    })),
  );
  return all.filter((a) => a.activity.days > 0);
}

function HourBars({ handle, activity }: { handle: string | null; activity: AudienceActivity }) {
  const { peak } = activity;
  const peakValue = peak.all !== null ? activity.hours[peak.all]!.all : null;
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-baseline justify-between gap-2 text-xs">
        <span className="font-medium">@{handle ?? "?"}</span>
        <span className="font-mono text-muted-foreground">
          pico {peak.all !== null ? hourLabel(peak.all) : "—"}
          {peakValue !== null ? ` · ${formatCount(peakValue)}` : ""}
          {peak.weekend !== null && peak.weekend !== peak.weekday
            ? ` · fin de semana ${hourLabel(peak.weekend)}`
            : ""}
          {` · ${activity.days} días`}
        </span>
      </div>
      <div className="flex h-24 items-end gap-[3px]" role="img" aria-label={`Seguidores activos por hora de @${handle ?? "?"}; pico a las ${peak.all !== null ? hourLabel(peak.all) : "—"}`}>
        {activity.hours.map((h) => (
          <div
            key={h.hour}
            title={h.all !== null ? `${hourLabel(h.hour)} · ${formatCount(h.all)}` : hourLabel(h.hour)}
            className={
              h.hour === peak.all
                ? "flex-1 rounded-full bg-primary"
                : "flex-1 rounded-full bg-foreground/15"
            }
            style={{ height: `${Math.max(4, Math.round((h.relativeToPeak ?? 0) * 100))}%` }}
          />
        ))}
      </div>
      <div className="flex justify-between font-mono text-[10px] text-muted-foreground">
        <span>00</span>
        <span>06</span>
        <span>12</span>
        <span>18</span>
        <span>23</span>
      </div>
    </div>
  );
}
