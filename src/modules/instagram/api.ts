import type {
  IgComment,
  IgInsights,
  IgInsightsResponse,
  IgMedia,
  IgPage,
  IgUser,
} from "./types";

/**
 * Cliente HTTP de bajo nivel para la Instagram Graph API (Instagram Login).
 *
 * Docs: https://developers.facebook.com/docs/instagram-platform/instagram-api-with-instagram-login
 * El access token va como query param (`access_token`). Devuelve las formas
 * crudas de `types.ts`; el mapeo al dominio ocurre en `mappers.ts`.
 */

const API_BASE = "https://graph.instagram.com";
const API_VERSION = "v21.0";

const USER_FIELDS = [
  "user_id",
  "username",
  "account_type",
  "media_count",
  "followers_count",
  "follows_count",
  "profile_picture_url",
  "name",
  "biography",
];

const MEDIA_FIELDS = [
  "id",
  "caption",
  "media_type",
  "media_product_type",
  "timestamp",
  "permalink",
  "thumbnail_url",
  "like_count",
  "comments_count",
];

/** Insights por Reel que necesita el dominio (likes/comments también los da). */
const INSIGHT_METRICS = ["views", "likes", "comments", "shares", "saved"];

/**
 * Insights extra de Reels, gratis en la MISMA llamada (dic 2026, probados contra
 * la cuenta real). Ojo: si UNA métrica de la lista no aplica al media, la API
 * rechaza la llamada entera con #100 — `reposts` la tumbaba, y `follows` /
 * `profile_visits` no existen para REELS. Por eso `fetchMediaInsights` reintenta
 * con la lista base ante un #100: un extra que Meta retire no puede dejar a
 * todos los Reels sin vistas.
 *
 * El reintento es SOLO para el #100 que habla de métricas: Meta también da #100
 * a un media borrado ("Object … does not exist"), y reintentar eso gasta dos
 * llamadas por Reel muerto en cada corrida. Y si un extra deja de existir, el
 * fallback se recuerda el resto de la invocación: sin eso cada Reel costaría
 * dos llamadas (~300 por corrida, por encima del rate limit de ~200/hora).
 */
const EXTRA_INSIGHT_METRICS = [
  "reach",
  "ig_reels_avg_watch_time",
  "ig_reels_video_view_total_time",
];

/** Máximo de media por página que pedimos a la API. */
export const MAX_MEDIA_PER_PAGE = 50;

/** Error de la Graph API con el código que devuelve Instagram. */
export class InstagramApiError extends Error {
  constructor(
    readonly code: number | string,
    message: string,
  ) {
    super(`Instagram API [${code}]: ${message}`);
    this.name = "InstagramApiError";
  }
}

interface IgErrorEnvelope {
  error?: { code: number; message: string; type?: string };
}

async function request<T>(
  path: string,
  accessToken: string,
  params: Record<string, string> = {},
): Promise<T> {
  const url = new URL(`${API_BASE}/${API_VERSION}/${path}`);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  url.searchParams.set("access_token", accessToken);

  const res = await fetch(url, { cache: "no-store" });
  const json = (await res.json()) as T & IgErrorEnvelope;
  if (!res.ok || json.error) {
    throw new InstagramApiError(
      json.error?.code ?? res.status,
      json.error?.message ?? "solicitud fallida",
    );
  }
  return json;
}

/** Perfil y estadísticas de la cuenta autenticada. */
export function fetchUserInfo(accessToken: string): Promise<IgUser> {
  return request<IgUser>("me", accessToken, { fields: USER_FIELDS.join(",") });
}

/**
 * Extiende un token de larga duración otros ~60 días (`ig_refresh_token`).
 * El token debe tener >24 h de vida y no estar expirado. Sin versión en la ruta.
 */
export async function refreshLongLivedToken(
  accessToken: string,
): Promise<{ accessToken: string; expiresIn: number }> {
  const url = new URL(`${API_BASE}/refresh_access_token`);
  url.searchParams.set("grant_type", "ig_refresh_token");
  url.searchParams.set("access_token", accessToken);

  const res = await fetch(url, { cache: "no-store" });
  const json = (await res.json()) as {
    access_token?: string;
    expires_in?: number;
  } & IgErrorEnvelope;
  if (!res.ok || json.error || !json.access_token) {
    throw new InstagramApiError(
      json.error?.code ?? res.status,
      json.error?.message ?? "refresh de token fallido",
    );
  }
  return {
    accessToken: json.access_token,
    expiresIn: json.expires_in ?? 60 * 24 * 60 * 60,
  };
}

/** Un Reel concreto por su id (mismos campos que la lista). */
export function fetchMediaById(
  accessToken: string,
  mediaId: string,
): Promise<IgMedia> {
  return request<IgMedia>(mediaId, accessToken, { fields: MEDIA_FIELDS.join(",") });
}

/** Una página de media de la cuenta. `after` = cursor de la página previa. */
export function fetchMediaPage(
  accessToken: string,
  after?: string,
): Promise<IgPage<IgMedia>> {
  return request<IgPage<IgMedia>>("me/media", accessToken, {
    fields: MEDIA_FIELDS.join(","),
    limit: String(MAX_MEDIA_PER_PAGE),
    ...(after ? { after } : {}),
  });
}

const COMMENT_FIELDS = ["id", "text", "timestamp", "like_count", "username", "replies{id}"];

/** Tope de la API por página de comentarios. */
export const MAX_COMMENTS_PER_PAGE = 50;

/**
 * Una página de comentarios top-level de un Reel (los más recientes). Exige el
 * permiso `instagram_business_manage_comments` en el token; SIN él, Meta no da
 * error: responde `data: []` (con `paging`), así que el vacío no prueba nada —
 * quien llama lo contrasta con el `comments_count` del Reel.
 */
export function fetchMediaComments(
  accessToken: string,
  mediaId: string,
): Promise<IgPage<IgComment>> {
  return request<IgPage<IgComment>>(`${mediaId}/comments`, accessToken, {
    fields: COMMENT_FIELDS.join(","),
    limit: String(MAX_COMMENTS_PER_PAGE),
  });
}

/** Insights de un Reel, aplanados a `{ metric: value }`. */
/** true tras el primer rechazo de los extras (vive lo que dura la invocación). */
let extrasUnsupported = false;

/** Solo para tests: olvida el fallback recordado. */
export function resetInsightsFallback(): void {
  extrasUnsupported = false;
}

/** #100 que se queja de una MÉTRICA (no de un media borrado o inaccesible). */
function isUnsupportedMetricError(err: unknown): boolean {
  return (
    err instanceof InstagramApiError &&
    String(err.code) === "100" &&
    /metric/i.test(err.message)
  );
}

export async function fetchMediaInsights(
  accessToken: string,
  mediaId: string,
): Promise<IgInsights> {
  const ask = (metrics: string[]) =>
    request<IgInsightsResponse>(`${mediaId}/insights`, accessToken, {
      metric: metrics.join(","),
    });
  let res: IgInsightsResponse;
  if (extrasUnsupported) {
    res = await ask(INSIGHT_METRICS);
  } else {
    try {
      res = await ask([...INSIGHT_METRICS, ...EXTRA_INSIGHT_METRICS]);
    } catch (err) {
      if (!isUnsupportedMetricError(err)) throw err;
      res = await ask(INSIGHT_METRICS);
      extrasUnsupported = true;
    }
  }
  const out: IgInsights = {};
  for (const entry of res.data) {
    out[entry.name] = entry.values[0]?.value ?? 0;
  }
  return out;
}
