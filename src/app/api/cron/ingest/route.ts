import { revalidateTag } from "next/cache";
import { NextResponse, type NextRequest } from "next/server";
import { env } from "@/core/config/env";
import { ANALYTICS_TAG } from "@/core/lib/cache-tags";
import { captureInstagram, captureTikTok } from "@/modules/ingestion/capture";
import { captureInstagramComments } from "@/modules/ingestion/comments";
import { summarizeCaptures } from "@/modules/ingestion/summary";
import { purgeExpiredOAuth } from "@/modules/oauth/store";

export const runtime = "nodejs";
// La ingesta de IG hace 1 llamada de insights por Reel; damos margen de tiempo.
export const maxDuration = 60;

const PLATFORMS = ["tiktok", "instagram"] as const;
type CronPlatform = (typeof PLATFORMS)[number];

/**
 * Cron de ingesta: captura un snapshot de CADA CUENTA de cada plataforma.
 *
 * Protegido por `CRON_SECRET`: Vercel envía `Authorization: Bearer $CRON_SECRET`
 * al invocar el cron. Fail-closed: si no hay secreto configurado, no corre.
 * Cada cuenta se captura de forma independiente (si una falla, las demás
 * siguen), y la respuesta lo reporta por cuenta.
 *
 * `?platform=tiktok` (o `instagram`, repetible / separado por comas) limita la
 * corrida a esas plataformas; sin el parámetro captura ambas, como siempre.
 * Existe para la **segunda captura del día**: el plan Hobby solo permite 2
 * crons en `vercel.json` (ya ocupados por la ingesta y el digest), pero el
 * límite es de crons declarados, no de peticiones entrantes — así que una
 * GitHub Action (`.github/workflows/capture-evening.yml`) llama a esta ruta a
 * las 20:00 CDMX pidiendo SOLO TikTok: ~10 llamadas por cuenta y ~10 s, sin
 * tocar el presupuesto de ~155 llamadas/hora de Instagram. Con fotos a 08:00 y
 * 20:00, las "vistas a 24 h" se interpolan con huecos de 12 h en vez de 24
 * (ver `viewsAtAgeHours` en `modules/analytics/timeseries.ts`).
 *
 * `?comments=instagram` añade la captura de comentarios de los Reels recientes
 * (`ingestion/comments.ts`, ~30 llamadas). La pide solo la Action de las 20:00:
 * el rate limit de IG es por hora rodante, así que lejos del cron de las 08:00
 * no le quita nada a su presupuesto.
 */
export async function GET(request: NextRequest) {
  const secret = env("CRON_SECRET");
  if (!secret) {
    return NextResponse.json(
      { error: "CRON_SECRET no configurado" },
      { status: 500 },
    );
  }
  if (request.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const requested = request.nextUrl.searchParams
    .getAll("platform")
    .flatMap((v) => v.split(","))
    .map((v) => v.trim().toLowerCase())
    .filter((v) => v.length > 0);
  const unknown = requested.filter(
    (v) => !PLATFORMS.includes(v as CronPlatform),
  );
  if (unknown.length > 0) {
    return NextResponse.json(
      { error: `platform desconocida: ${unknown.join(", ")}` },
      { status: 400 },
    );
  }
  const platforms: CronPlatform[] =
    requested.length > 0
      ? PLATFORMS.filter((p) => requested.includes(p))
      : [...PLATFORMS];

  const commentsParam = request.nextUrl.searchParams.get("comments");
  if (commentsParam !== null && commentsParam !== "instagram") {
    return NextResponse.json(
      { error: "comments solo acepta 'instagram' (TikTok no da comentarios por API)" },
      { status: 400 },
    );
  }
  const withComments = commentsParam === "instagram";
  // Comentarios + ingesta completa de IG en la MISMA llamada serían ~185
  // llamadas a Instagram en la misma hora (el rate limit es ~200): los
  // comentarios van en una corrida sin Instagram (la Action de las 20:00).
  if (withComments && platforms.includes("instagram")) {
    return NextResponse.json(
      {
        error:
          "comments=instagram va con ?platform=tiktok: junto con la ingesta de Instagram se pasaría del rate limit de IG",
      },
      { status: 400 },
    );
  }

  // La limpieza de OAuth es mantenimiento: va en el mismo lote y su fallo no
  // debe afectar a la ingesta (por eso `allSettled`).
  const captures = platforms.map((platform) =>
    platform === "tiktok" ? captureTikTok() : captureInstagram(),
  );
  const [purge, comments, ...results] = await Promise.allSettled([
    purgeExpiredOAuth(),
    withComments ? captureInstagramComments() : Promise.resolve(null),
    ...captures,
  ]);

  // Expira el caché de analítica al instante (no stale-while-revalidate): la
  // primera visita tras el cron debe ver la captura de hoy, no la de ayer.
  // Incondicional: con una sola plataforma guardada ya cambiaron los datos.
  revalidateTag(ANALYTICS_TAG, { expire: 0 });

  const summary = summarizeCaptures(
    platforms.map((platform, i) => ({ platform, result: results[i] })),
  );

  return NextResponse.json({
    capturedAt: new Date().toISOString(),
    platforms,
    accounts: summary.accounts,
    failures: summary.failures,
    oauthPurge: purge.status === "fulfilled" ? purge.value : { ok: false },
    ...(withComments
      ? {
          comments:
            comments.status === "fulfilled"
              ? comments.value
              : {
                  ok: false,
                  error: comments.reason instanceof Error ? comments.reason.message : "error",
                },
        }
      : {}),
  });
}
