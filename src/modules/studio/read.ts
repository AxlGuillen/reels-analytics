import "server-only";
import { createAdminClient } from "@/core/supabase/admin";
import { fetchAllPages } from "@/core/supabase/batched";
import type { ActivityRow } from "./activity";

/**
 * Lecturas de lo importado de TikTok Studio. Una cuenta a la vez: ni la
 * actividad por hora ni los conteos diarios de Studio se pueden sumar entre
 * cuentas sin perder qué audiencia es cuál.
 */

export async function readFollowerActivity(
  accountId: string,
  sinceDay: string,
): Promise<ActivityRow[]> {
  const supabase = createAdminClient();
  const rows = await fetchAllPages("ra_studio_follower_activity", (from, to) =>
    supabase
      .from("ra_studio_follower_activity")
      .select("day, hour, active_followers")
      .eq("account_id", accountId)
      .gte("day", sinceDay)
      .order("day")
      .order("hour")
      .range(from, to),
  );
  return rows.map((r) => ({ day: r.day, hour: r.hour, activeFollowers: r.active_followers }));
}

export interface StudioDay {
  day: string;
  views: number | null;
  profileViews: number | null;
  followersGained: number | null;
  newViewers: number | null;
  returningViewers: number | null;
}

export async function readStudioDaily(accountId: string, sinceDay: string): Promise<StudioDay[]> {
  const supabase = createAdminClient();
  const rows = await fetchAllPages("ra_studio_daily", (from, to) =>
    supabase
      .from("ra_studio_daily")
      .select("day, views, profile_views, followers_gained, new_viewers, returning_viewers")
      .eq("account_id", accountId)
      .gte("day", sinceDay)
      .order("day")
      .range(from, to),
  );
  return rows.map((r) => ({
    day: r.day,
    views: r.views,
    profileViews: r.profile_views,
    followersGained: r.followers_gained,
    newViewers: r.new_viewers,
    returningViewers: r.returning_viewers,
  }));
}
