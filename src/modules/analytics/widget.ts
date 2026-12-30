import "server-only";
import { createAdminClient } from "@/core/supabase/admin";
import { supabaseError } from "@/core/supabase/errors";
import { analyticsCache } from "./cached";
import { resolveAccounts } from "./history";
import {
  buildWidgetPayload,
  WIDGET_CHANNELS,
  WIDGET_READINGS,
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

  const series = await Promise.all(
    WIDGET_CHANNELS.map(async ({ id, nombre, handle }) => {
      const account = accounts.find((a) => a.handle?.replace(/^@/, "") === handle);
      if (!account) throw new Error(`widget: no existe la cuenta del canal ${id}`);
      const { data, error } = await supabase
        .from("ra_account_snapshots")
        .select("captured_at, followers")
        .eq("account_id", account.accountId)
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
  return buildWidgetPayload(series);
});
