/**
 * Instala un token NUEVO de Instagram en `ra_connections` (la fuente de verdad
 * de los tokens). Hace falta tras regenerar el token con un permiso nuevo —
 * p. ej. `instagram_business_manage_comments` —, porque la env var
 * `INSTAGRAM_ACCESS_TOKEN` solo siembra la conexión la PRIMERA vez: después la
 * app lee y refresca el de la tabla, y cambiar la env var no tiene efecto.
 *
 *   Get-Clipboard | bun run scripts/set-instagram-token.ts
 *
 * El token entra por stdin (nunca como argumento ni variable de entorno: no
 * queda en el historial de la terminal) y nunca se imprime. Antes de guardar
 * comprueba que el token es de la cuenta principal de Instagram ya registrada
 * y si puede leer comentarios.
 *
 * Herramienta local: crea su propio cliente de Supabase en vez de importar
 * `core/supabase/admin`, que es `server-only`.
 */
import { text } from "node:stream/consumers";
import { createClient } from "@supabase/supabase-js";
import { fetchByIds } from "@/core/supabase/batched";
import type { Database } from "@/core/supabase/database.types";
import {
  fetchMediaComments,
  fetchUserInfo,
  refreshLongLivedToken,
} from "@/modules/instagram/api";

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const supabaseKey = process.env.SUPABASE_SECRET_KEY;
if (!supabaseUrl || !supabaseKey) {
  console.error("Faltan NEXT_PUBLIC_SUPABASE_URL / SUPABASE_SECRET_KEY en .env");
  process.exit(1);
}

const token = (await text(process.stdin)).trim();
if (!token || /\s/.test(token)) {
  console.error("Pasa el token por stdin, p. ej.: Get-Clipboard | bun run scripts/set-instagram-token.ts");
  process.exit(1);
}

const supabase = createClient<Database>(supabaseUrl, supabaseKey, {
  auth: { persistSession: false },
});

const { data: account, error: accErr } = await supabase
  .from("ra_social_accounts")
  .select("id, external_id, handle")
  .eq("platform", "instagram")
  .eq("is_primary", true)
  .maybeSingle();
if (accErr) throw accErr;
if (!account) {
  console.error("No hay cuenta principal de Instagram en ra_social_accounts.");
  process.exit(1);
}

// 1. ¿Es de la misma cuenta? Un token de otra cuenta mezclaría datos.
const user = await fetchUserInfo(token);
if (user.user_id !== account.external_id) {
  console.error(
    `El token es de @${user.username}, no de la cuenta principal registrada (@${account.handle ?? "?"}). No se guardó nada.`,
  );
  process.exit(1);
}

// 2. ¿Lee comentarios? Sin el permiso Meta responde vacío, no error: se
// contrasta contra el Reel reciente con más comentarios.
const { data: reels, error: reelsErr } = await supabase
  .from("ra_videos")
  .select("id, external_id")
  .eq("account_id", account.id)
  .order("published_at", { ascending: false })
  .limit(30);
if (reelsErr) throw reelsErr;
const counts = await fetchByIds(
  "ra_video_latest_snapshot",
  (reels ?? []).map((r) => r.id),
  (chunk, from, to) =>
    supabase
      .from("ra_video_latest_snapshot")
      .select("video_id, comments")
      .in("video_id", chunk)
      .order("video_id")
      .range(from, to),
);
const busiest = [...counts].sort((a, b) => (b.comments ?? 0) - (a.comments ?? 0))[0];
const busiestReel = reels?.find((r) => r.id === busiest?.video_id);
let commentsCheck = "sin Reel con comentarios para probar";
if (busiestReel && (busiest?.comments ?? 0) > 0) {
  // Es un diagnóstico: si truena (Meta a veces responde el permiso faltante
  // con un error en vez de vacío), se reporta y el token se guarda igual.
  try {
    const page = await fetchMediaComments(token, busiestReel.external_id);
    commentsCheck =
      page.data.length > 0
        ? `OK (${page.data.length} comentarios leídos de un Reel con ${busiest!.comments})`
        : `NO: el Reel dice tener ${busiest!.comments} comentarios y la API devolvió 0 — al token le falta instagram_business_manage_comments`;
  } catch (err) {
    commentsCheck = `NO: la API rechazó la lectura de comentarios (${err instanceof Error ? err.message : "error"}) — revisa el permiso instagram_business_manage_comments`;
  }
}

// 3. Refrescar para conocer la expiración (un token de <24 h no se puede: se
// guarda tal cual con la vida estándar de 60 días).
let accessToken = token;
let expiresIn = 60 * 24 * 60 * 60;
try {
  const refreshed = await refreshLongLivedToken(token);
  accessToken = refreshed.accessToken;
  expiresIn = refreshed.expiresIn;
} catch {
  // token recién emitido: se usa como está
}
const expiresAt = new Date(Date.now() + expiresIn * 1000).toISOString();

const { error: connErr } = await supabase
  .from("ra_connections")
  .upsert(
    { account_id: account.id, access_token: accessToken, expires_at: expiresAt },
    { onConflict: "account_id" },
  );
if (connErr) throw connErr;

console.log(`Token guardado para @${user.username}. Expira: ${expiresAt.slice(0, 10)}.`);
console.log(`Comentarios: ${commentsCheck}`);
console.log(
  "Actualiza también INSTAGRAM_ACCESS_TOKEN en Vercel con el mismo token: es el respaldo si la conexión se borra.",
);
