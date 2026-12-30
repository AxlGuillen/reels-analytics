import { readWidgetPayload } from "@/modules/analytics/widget";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Datos del widget de iPhone. Sin credencial a propósito: solo expone nombre,
 * seguidores y vistas ganadas por día de cada canal (salen de contadores que
 * TikTok ya muestra a cualquiera), y un widget de Claude no debe llevar claves en
 * su código. No agregar aquí nada que no se pueda ver desde fuera.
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
