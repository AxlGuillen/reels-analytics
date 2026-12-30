import "server-only";
import { createAdminClient } from "@/core/supabase/admin";
import { supabaseError } from "@/core/supabase/errors";
import { analyticsCache } from "./cached";
import { readSnapshotSeries, resolveAccounts } from "./history";
import { buildTimeline } from "./timeline";
import {
  buildWidgetFollowers,
  viewsPerDay,
  WIDGET_CHANNELS,
  WIDGET_READINGS,
  widgetViewDays,
  type WidgetPayload,
} from "./widget-shape";

const DAY_MS = 86_400_000;
/** Margen para que un hueco de ingesta al inicio tenga de dónde repetir. */
const MARGIN_DAYS = 7;

/**
 * Datos del widget, cacheados con la analítica: se recalculan al capturar, no
 * por petición (el endpoint es público).
 */
export const readWidgetPayload = analyticsCache("widget", async (): Promise<WidgetPayload> => {
  const accounts = await resolveAccounts({ platform: "tiktok", account: "all" });
  const since = new Date(Date.now() - (WIDGET_READINGS + MARGIN_DAYS) * DAY_MS).toISOString();
  const supabase = createAdminClient();

  const channels = WIDGET_CHANNELS.map(({ id, nombre, handle }) => {
    const account = accounts.find((a) => a.handle?.replace(/^@/, "") === handle);
    if (!account) throw new Error(`widget: no existe la cuenta del canal ${id}`);
    return { id, nombre, accountId: account.accountId };
  });

  const series = await Promise.all(
    channels.map(async ({ id, nombre, accountId }) => {
      const { data, error } = await supabase
        .from("ra_account_snapshots")
        .select("captured_at, followers")
        .eq("account_id", accountId)
        .gte("captured_at", since)
        .order("captured_at", { ascending: true });
      if (error) throw supabaseError("ra_account_snapshots", error);
      return {
        id,
        nombre,
        points: data.map((s) => ({ capturedAt: s.captured_at, followers: s.followers })),
      };
    }),
  );
  const { fecha, canales } = buildWidgetFollowers(series);

  // Solo hace falta lo capturado desde el primer día pedido: cada delta se
  // atribuye a donde INICIA su ventana (ver `readSnapshotSeries`). El día extra
  // cubre el desfase entre la medianoche UTC y la del creador.
  const viewsSince = new Date(Date.parse(widgetViewDays(fecha)[0]) - DAY_MS);
  const vistas = await Promise.all(
    channels.map(async ({ accountId }) => {
      const snapshots = await readSnapshotSeries({ account: { accountId } }, viewsSince);
      const daily = buildTimeline(
        { publishedAt: [], series: snapshots, followerDeltas: [] },
        "day",
      );
      return viewsPerDay(daily, fecha);
    }),
  );
  return { fecha, canales: canales.map((canal, i) => ({ ...canal, vistas: vistas[i] })) };
});
