/**
 * Búsqueda en texto de comentarios: pura y testeada. Pensada para menciones de
 * campeones ("¿haces guía de Kai'Sa?"), así que ignora mayúsculas, acentos y
 * signos — "kaisa", "Kai'Sa" y "KAI SA" no deberían ser tres campeones.
 */

/** minúsculas, sin acentos, sin apóstrofes; el resto de signos → espacio. */
export function normalizeText(text: string): string {
  return text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/['’`´]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

/**
 * ¿El texto menciona el término como palabra(s) completa(s)? "jhin" no cuenta
 * dentro de "jhinx", y un término de varias palabras ("lee sin") se busca como
 * frase. Además acepta la forma pegada ("leesin" para "lee sin").
 */
export function mentions(normalizedText: string, term: string): boolean {
  const t = normalizeText(term);
  if (!t) return false;
  const haystack = ` ${normalizedText} `;
  if (haystack.includes(` ${t} `)) return true;
  const glued = t.replace(/ /g, "");
  return glued !== t && haystack.includes(` ${glued} `);
}

export interface TermCount {
  term: string;
  /** comentarios que lo mencionan (un comentario cuenta una vez por término). */
  comments: number;
  /** likes sumados de esos comentarios: pesa lo que la audiencia apoyó. */
  likes: number;
  /** videos distintos donde aparece. */
  videos: number;
}

/** Conteo de menciones por término, de más a menos mencionado. */
export function countMentions(
  comments: { text: string; likeCount: number | null; videoId: string }[],
  terms: string[],
): TermCount[] {
  const normalized = comments.map((c) => ({ ...c, norm: normalizeText(c.text) }));
  const unique = [...new Map(terms.map((t) => [normalizeText(t), t])).values()];
  return unique
    .map((term) => {
      const hits = normalized.filter((c) => mentions(c.norm, term));
      return {
        term,
        comments: hits.length,
        likes: hits.reduce((sum, c) => sum + (c.likeCount ?? 0), 0),
        videos: new Set(hits.map((c) => c.videoId)).size,
      };
    })
    .sort((a, b) => b.comments - a.comments || b.likes - a.likes);
}

/**
 * Heurística del permiso faltante. Sin `instagram_business_manage_comments`
 * Meta responde vacío en vez de error, así que la única pista es que un Reel
 * que DICE tener comentarios devuelva cero. Si eso pasa en todos los Reels con
 * comentarios (y hay al menos uno), casi seguro es el permiso.
 */
export function permissionLikelyMissing(
  results: { expected: number; fetched: number }[],
): boolean {
  const withComments = results.filter((r) => r.expected > 0);
  return withComments.length > 0 && withComments.every((r) => r.fetched === 0);
}
