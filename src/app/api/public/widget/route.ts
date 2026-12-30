import { readWidgetPayload } from "@/modules/analytics/widget";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Datos del widget de iPhone. Sin credencial a propósito: solo expone nombre y
 * seguidores de cada canal, que ya son públicos en TikTok, y un widget de Claude
 * no debe llevar claves en su código. No agregar aquí nada que no sea público.
 */
export async function GET() {
  try {
    return Response.json(await readWidgetPayload(), {
      headers: { "Cache-Control": "public, max-age=0, s-maxage=300" },
    });
  } catch (error) {
    console.error("[widget]", error);
    return Response.json(
      { error: "unavailable" },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }
}
