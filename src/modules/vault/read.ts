import "server-only";

import { createAdminClient } from "@/core/supabase/admin";
import type { Platform } from "@/core/domain";

/**
 * Lectura de los metadatos editoriales importados del vault (`ra_video_meta`).
 *
 * La escribe solo `scripts/import-vault.ts` — la ingesta nunca la toca — así
 * que aquí es de solo lectura. Es chica (una fila por video emparejado, cientos
 * no miles) y no cambia entre capturas, por eso se lee entera de una vez en vez
 * de filtrar en SQL: quien la consume ya tiene el catálogo en memoria.
 */

export interface VideoMeta {
  titulo: string | null;
  /** `principal` | `secundaria` | `valorant`, como lo escribe la ficha. */
  cuenta: string | null;
  formato: string | null;
  voz: string | null;
  experimento: string | null;
  estado: string | null;
  fichaPath: string;
  /** `stats_id` | `url` | `reels_id` | `fuzzy`: cómo se pegó la ficha al video. */
  matchedBy: string;
  /** 1 = emparejado exacto por id; por debajo, similitud de título. */
  confidence: number;
}

/** Llave estable de un video entre capas (el id interno no sale del servidor). */
export function metaKey(platform: Platform, externalId: string): string {
  return `${platform}:${externalId}`;
}

/** Todos los metadatos, por `platform:externalId`. Vacío si nadie ha importado. */
export async function readVideoMeta(): Promise<Map<string, VideoMeta>> {
  const supabase = createAdminClient();
  const { data, error } = await supabase
    .from("ra_video_meta")
    .select(
      "titulo, cuenta_ficha, formato, voz, experimento, estado, ficha_path, matched_by, confidence, ra_videos!inner(platform, external_id)",
    );
  if (error) {
    throw new Error(`No pude leer ra_video_meta: ${error.message}`);
  }

  const map = new Map<string, VideoMeta>();
  for (const row of data ?? []) {
    const video = row.ra_videos as unknown as {
      platform: Platform;
      external_id: string;
    };
    map.set(metaKey(video.platform, video.external_id), {
      titulo: row.titulo,
      cuenta: row.cuenta_ficha,
      formato: row.formato,
      voz: row.voz,
      experimento: row.experimento,
      estado: row.estado,
      fichaPath: row.ficha_path,
      matchedBy: row.matched_by,
      confidence: Number(row.confidence),
    });
  }
  return map;
}
