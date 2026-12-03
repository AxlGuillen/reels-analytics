import "server-only";
import { mapConcurrent } from "@/core/lib/concurrency";
import { createAdminClient } from "@/core/supabase/admin";
import { fetchByIds } from "@/core/supabase/batched";
import { supabaseError } from "@/core/supabase/errors";
import { getValidInstagramAccessToken } from "@/modules/accounts/tokens";
import { permissionLikelyMissing } from "@/modules/comments/text";
import { fetchMediaComments, InstagramApiError } from "@/modules/instagram/api";

/**
 * Captura de comentarios de los Reels recientes de Instagram (TikTok no da
 * comentarios por API oficial).
 *
 * Presupuesto: 1 llamada por Reel (50 comentarios top-level, los más recientes)
 * y solo los publicados en los últimos COMMENTS_DAYS (~25-30 Reels). Corre en la
 * captura de las 20:00 (GitHub Action, `?comments=instagram`), NO en el cron de
 * las 08:00: el rate limit de IG es por hora rodante, así que estas llamadas no
 * le quitan nada a las ~155 de la ingesta de la mañana.
 *
 * Los comentarios no son snapshots: upsert por id externo (el `like_count` se
 * refresca, el texto no cambia).
 */

export const COMMENTS_DAYS = 14;
const COMMENTS_CONCURRENCY = 5;
const UPSERT_CHUNK = 500;

export interface CommentsCapture {
  ok: boolean;
  reels: number;
  comments: number;
  /**
   * true si TODOS los Reels que dicen tener comentarios devolvieron cero: así
   * responde Meta cuando falta `instagram_business_manage_comments` (vacío, no
   * error). Ver `docs/permisos-instagram.md`.
   */
  permissionLikelyMissing: boolean;
  failedReels: number;
  error?: string;
}

export async function captureInstagramComments(): Promise<CommentsCapture> {
  const empty = { reels: 0, comments: 0, permissionLikelyMissing: false, failedReels: 0 };
  const token = await getValidInstagramAccessToken();
  if (!token) return { ok: false, ...empty, error: "Instagram sin token válido." };

  const supabase = createAdminClient();
  const { data: account, error: accErr } = await supabase
    .from("ra_social_accounts")
    .select("id")
    .eq("platform", "instagram")
    .eq("is_primary", true)
    .maybeSingle();
  if (accErr) throw supabaseError("ra_social_accounts", accErr, { fase: "comentarios" });
  if (!account) return { ok: false, ...empty, error: "Sin cuenta principal de Instagram." };

  const since = new Date(Date.now() - COMMENTS_DAYS * 86_400_000).toISOString();
  const { data: reels, error: reelsErr } = await supabase
    .from("ra_videos")
    .select("id, external_id")
    .eq("account_id", account.id)
    .gte("published_at", since);
  if (reelsErr) throw supabaseError("ra_videos", reelsErr, { fase: "comentarios" });
  if (!reels || reels.length === 0) return { ok: true, ...empty };

  // Cuántos comentarios DICE tener cada Reel (último snapshot): es lo único que
  // distingue "no hay comentarios" de "falta el permiso".
  const latest = await fetchByIds(
    "ra_video_latest_snapshot",
    reels.map((r) => r.id),
    (chunk, from, to) =>
      supabase
        .from("ra_video_latest_snapshot")
        .select("video_id, comments")
        .in("video_id", chunk)
        .order("video_id")
        .range(from, to),
  );
  const expected = new Map(latest.map((l) => [l.video_id, l.comments ?? 0]));

  const results = await mapConcurrent(reels, COMMENTS_CONCURRENCY, async (reel) => {
    try {
      const page = await fetchMediaComments(token, reel.external_id);
      return { reel, ok: true as const, comments: page.data, error: null };
    } catch (err) {
      // Reel borrado o error puntual: no tumba al resto.
      const error =
        err instanceof InstagramApiError
          ? err.message
          : err instanceof Error
            ? err.message
            : "error desconocido";
      return { reel, ok: false as const, comments: [], error };
    }
  });

  const rows = results.flatMap(({ reel, comments }) =>
    comments.map((c) => ({
      external_id: c.id,
      video_id: reel.id,
      text: c.text ?? "",
      username: c.username ?? null,
      like_count: c.like_count ?? null,
      reply_count: c.replies?.data.length ?? 0,
      commented_at: new Date(c.timestamp).toISOString(),
    })),
  );
  for (let i = 0; i < rows.length; i += UPSERT_CHUNK) {
    const { error } = await supabase
      .from("ra_video_comments")
      .upsert(rows.slice(i, i + UPSERT_CHUNK), { onConflict: "external_id" });
    if (error) throw supabaseError("ra_video_comments", error, { fase: "upsert" });
  }

  const fetched = results.filter((r) => r.ok);
  // Si fallaron TODOS (token muerto, o Meta respondiendo el permiso faltante
  // con un error en vez de vacío), no es "ok con 0 comentarios": es una falla,
  // y tiene que verse en la Action.
  const allFailed = results.length > 0 && fetched.length === 0;
  return {
    ok: !allFailed,
    ...(allFailed ? { error: results[0]?.error ?? "todas las llamadas fallaron" } : {}),
    reels: reels.length,
    comments: rows.length,
    permissionLikelyMissing: permissionLikelyMissing(
      fetched.map((r) => ({ expected: expected.get(r.reel.id) ?? 0, fetched: r.comments.length })),
    ),
    failedReels: results.length - fetched.length,
  };
}
