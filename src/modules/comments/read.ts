import "server-only";
import { createAdminClient } from "@/core/supabase/admin";
import { fetchAllPages } from "@/core/supabase/batched";

/** Un comentario con el video al que pertenece (solo Instagram hoy). */
export interface CommentRow {
  externalId: string;
  text: string;
  username: string | null;
  likeCount: number | null;
  replyCount: number | null;
  commentedAt: string;
  videoId: string;
  video: {
    accountId: string;
    platform: string;
    externalId: string;
    caption: string | null;
    url: string | null;
    publishedAt: string;
  };
}

/** Comentarios desde `since`, los más recientes primero. */
export async function readComments(since: Date): Promise<CommentRow[]> {
  const supabase = createAdminClient();
  const rows = await fetchAllPages("ra_video_comments", (from, to) =>
    supabase
      .from("ra_video_comments")
      .select(
        "external_id, text, username, like_count, reply_count, commented_at, video_id, ra_videos!inner(account_id, platform, external_id, caption, url, published_at)",
      )
      .gte("commented_at", since.toISOString())
      .order("commented_at", { ascending: false })
      .order("external_id")
      .range(from, to),
  );
  return rows.map((r) => ({
    externalId: r.external_id,
    text: r.text,
    username: r.username,
    likeCount: r.like_count,
    replyCount: r.reply_count,
    commentedAt: r.commented_at,
    videoId: r.video_id,
    video: {
      accountId: r.ra_videos.account_id,
      platform: r.ra_videos.platform,
      externalId: r.ra_videos.external_id,
      caption: r.ra_videos.caption,
      url: r.ra_videos.url,
      publishedAt: r.ra_videos.published_at,
    },
  }));
}
