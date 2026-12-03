import type { Platform } from "@/core/domain";

/**
 * Empareja las fichas del vault con los videos ya ingeridos. **Puro**: recibe
 * fichas y candidatos ya leídos, no toca disco ni base de datos (así se puede
 * probar el caso difícil sin un vault de juguete).
 *
 * Por qué una cascada y no una sola regla: 206 de las 226 fichas publicadas
 * traen el id de TikTok en `stats.tiktok.id`, así que la mayoría se resuelve
 * exacta. La sincronización de ids se detuvo el 17/11, de modo que las fichas
 * nuevas solo tienen título, cuenta y fecha — y ahí hace falta similitud. Lo
 * flojo se reporta como ambiguo en vez de adivinar: una ficha mal pegada
 * contamina para siempre el análisis de un experimento.
 */

export type MatchedBy = "stats_id" | "url" | "reels_id" | "fuzzy";

export interface Ficha {
  /** ruta relativa dentro del vault; identifica la ficha. */
  path: string;
  titulo: string | null;
  /** `principal` | `secundaria` | `valorant`, tal como lo escribe la ficha. */
  cuenta: string | null;
  formato: string | null;
  voz: string | null;
  experimento: string | null;
  estado: string | null;
  /** YYYY-MM-DD de `publicado` (o `fecha` si no hay). */
  publishedOn: string | null;
  /** ids exactos cuando la ficha los trae. */
  tiktokId: string | null;
  instagramId: string | null;
  /** id escrito de vuelta por una corrida anterior (`reels_id`). */
  reelsIds: string[];
  frontmatter: Record<string, unknown>;
}

export interface Candidate {
  videoId: string;
  platform: Platform;
  externalId: string;
  accountId: string;
  /** @handle de la cuenta dueña (sin @). */
  handle: string | null;
  caption: string | null;
  /** YYYY-MM-DD de publicación en zona del creador. */
  publishedOn: string;
}

export interface Match {
  ficha: Ficha;
  videoId: string;
  platform: Platform;
  externalId: string;
  matchedBy: MatchedBy;
  /** 1 = exacto por id; por debajo, similitud del título contra el caption. */
  confidence: number;
}

export interface Unmatched {
  ficha: Ficha;
  reason: string;
}

export interface Ambiguous {
  ficha: Ficha;
  platform: Platform;
  /** los mejores candidatos, para revisarlos a mano. */
  options: { externalId: string; caption: string | null; score: number }[];
}

export interface MatchReport {
  matches: Match[];
  unmatched: Unmatched[];
  ambiguous: Ambiguous[];
}

/**
 * `cuenta` de la ficha → @handle real. Es la única traducción entre el
 * vocabulario del creador y el de la base de datos; si abre otra cuenta, se
 * agrega aquí. "principal" existe en TikTok y en Instagram con el mismo
 * handle: un guion cross-posteado produce DOS filas, una por plataforma.
 */
export const CUENTA_TO_HANDLE: Record<string, string> = {
  principal: "axelsine13",
  secundaria: "axelsine",
  valorant: "axelsine.valo",
};

/** Días de margen alrededor de la fecha de la ficha para el emparejado difuso. */
export const DATE_WINDOW_DAYS = 3;
/** Similitud mínima para aceptar un emparejado difuso. */
export const MIN_SCORE = 0.45;
/**
 * Ventaja mínima del mejor candidato sobre el segundo. Sin esto, dos "Top 5
 * jugadas del día N" consecutivos se emparejan al azar.
 */
export const MIN_MARGIN = 0.1;
/**
 * Un candidato SOLO en su ventana no tiene contra quién medir el margen: si el
 * video correcto no se capturó (o la ficha no se publicó en esa plataforma),
 * el único video vecino gana por descarte — "Mejor Jhin del mundo" contra el
 * "Mejor Swain del mundo" del día anterior da 0.53. Por eso un candidato
 * solitario solo se acepta si es del MISMO día o si se parece de verdad.
 */
export const LONE_MIN_SCORE = 0.6;
/**
 * Castigo por cada día de distancia entre la fecha de la ficha y la del video.
 *
 * La serie diaria del SoloQ es el caso que lo pide: sus captions reescriben el
 * título ("¿Cuál fue la mejor? El ace de Vlakynn…" en vez de "Top 5 jugadas del
 * día 16"), así que la similitud de texto entre días vecinos es casi igual y lo
 * único que de verdad los separa es la fecha. Multiplicativo y suave: mismo día
 * no cambia nada, tres días de distancia descuenta un 24 % — desempata sin
 * tumbar un emparejado bueno que se publicó un día tarde.
 */
export const DATE_PENALTY = 0.08;

/** Minúsculas, sin acentos, sin puntuación: para comparar título y caption. */
export function normalize(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9áéíóúñ\s]/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Texto útil de un caption: lo que va antes del primer hashtag. */
export function captionText(caption: string | null): string {
  if (!caption) return "";
  const hash = caption.indexOf("#");
  return hash >= 0 ? caption.slice(0, hash) : caption;
}

function bigrams(words: string[]): Set<string> {
  const set = new Set<string>();
  for (const w of words) set.add(w);
  for (let i = 0; i < words.length - 1; i++) set.add(`${words[i]} ${words[i + 1]}`);
  return set;
}

/**
 * Similitud 0..1 entre dos textos (Dice sobre palabras y bigramas). Los
 * bigramas pesan el ORDEN: "mejor Jhin del mundo" y "mejor Swain del mundo"
 * comparten casi todas las palabras, y es el bigrama el que los separa.
 */
export function similarity(a: string, b: string): number {
  const wa = normalize(a).split(" ").filter(Boolean);
  const wb = normalize(b).split(" ").filter(Boolean);
  if (wa.length === 0 || wb.length === 0) return 0;
  const sa = bigrams(wa);
  const sb = bigrams(wb);
  let shared = 0;
  for (const token of sa) if (sb.has(token)) shared += 1;
  return (2 * shared) / (sa.size + sb.size);
}

/** Distancia en días entre dos claves YYYY-MM-DD. */
function daysApart(a: string, b: string): number {
  const ms = Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`);
  return Math.abs(ms) / 86_400_000;
}

const PLATFORMS: Platform[] = ["tiktok", "instagram"];

export function matchFichas(
  fichas: Ficha[],
  candidates: Candidate[],
  options: {
    cuentaToHandle?: Record<string, string>;
    minScore?: number;
    minMargin?: number;
    dateWindowDays?: number;
    datePenalty?: number;
  } = {},
): MatchReport {
  const cuentaToHandle = options.cuentaToHandle ?? CUENTA_TO_HANDLE;
  const minScore = options.minScore ?? MIN_SCORE;
  const minMargin = options.minMargin ?? MIN_MARGIN;
  const window = options.dateWindowDays ?? DATE_WINDOW_DAYS;
  const datePenalty = options.datePenalty ?? DATE_PENALTY;

  const byExternalId = new Map<string, Candidate>(
    candidates.map((c) => [`${c.platform}:${c.externalId}`, c]),
  );
  const byId = new Map<string, Candidate>(candidates.map((c) => [c.externalId, c]));

  const matches: Match[] = [];
  const unmatched: Unmatched[] = [];
  const ambiguous: Ambiguous[] = [];
  /** video ya reclamado → el match que lo tiene (gana el más fuerte). */
  const claimed = new Map<string, Match>();

  /**
   * Fuerza de un emparejado: primero si es EXACTO, luego la confianza. Un id
   * de la propia ficha siempre gana a una similitud de título, aunque la
   * similitud sea 1: dos videos pueden tener el mismo caption, un id no.
   */
  const strength = (m: Match): [number, number] => [
    m.matchedBy === "fuzzy" ? 0 : 1,
    m.confidence,
  ];
  const stronger = (a: Match, b: Match): boolean => {
    const [ea, ca] = strength(a);
    const [eb, cb] = strength(b);
    return ea !== eb ? ea > eb : ca > cb;
  };

  const claim = (match: Match): void => {
    const previous = claimed.get(match.videoId);
    if (!previous) {
      claimed.set(match.videoId, match);
      matches.push(match);
      return;
    }
    if (!stronger(match, previous)) {
      unmatched.push({
        ficha: match.ficha,
        reason: `el video ${match.platform}/${match.externalId} ya lo reclamó ${previous.ficha.path} con más confianza`,
      });
      return;
    }
    // El nuevo gana: el anterior vuelve a la lista de no emparejados.
    matches.splice(matches.indexOf(previous), 1);
    unmatched.push({
      ficha: previous.ficha,
      reason: `el video ${match.platform}/${match.externalId} lo reclamó ${match.ficha.path} con más confianza`,
    });
    claimed.set(match.videoId, match);
    matches.push(match);
  };

  for (const ficha of fichas) {
    /** plataformas ya resueltas de forma exacta: no se intenta difuso en ellas. */
    const exact = new Set<Platform>();

    const tryExact = (
      externalId: string | null,
      platform: Platform,
      matchedBy: MatchedBy,
    ): void => {
      if (!externalId) return;
      const candidate = byExternalId.get(`${platform}:${externalId}`);
      if (!candidate) return;
      exact.add(platform);
      claim({
        ficha,
        videoId: candidate.videoId,
        platform,
        externalId: candidate.externalId,
        matchedBy,
        confidence: 1,
      });
    };

    tryExact(ficha.tiktokId, "tiktok", "stats_id");
    tryExact(ficha.instagramId, "instagram", "stats_id");
    // `reels_id` no dice de qué plataforma es: se busca por id a secas.
    for (const id of ficha.reelsIds) {
      const candidate = byId.get(id);
      if (candidate && !exact.has(candidate.platform)) {
        tryExact(id, candidate.platform, "reels_id");
      }
    }

    const handle = ficha.cuenta ? cuentaToHandle[ficha.cuenta] : undefined;
    const date = ficha.publishedOn;
    // Una ficha DESCARTADA no tiene video: emparejarla por parecido solo puede
    // dar uno equivocado. Los demás estados no sirven de filtro: el `estado`
    // de las fichas no se actualiza al publicar (dic 2026: fichas en
    // "programado" o "aprobado" emparejan con su video con similitud 1.0).
    const published = ficha.estado !== "descartado";
    for (const platform of PLATFORMS) {
      if (exact.has(platform)) continue;
      if (!published || !handle || !date || !ficha.titulo) continue;

      const pool = candidates.filter(
        (c) =>
          c.platform === platform &&
          (c.handle ?? "").toLowerCase() === handle.toLowerCase() &&
          daysApart(c.publishedOn, date) <= window,
      );
      if (pool.length === 0) continue;

      const scored = pool
        .map((c) => {
          const text = similarity(ficha.titulo as string, captionText(c.caption));
          const days = daysApart(c.publishedOn, date);
          return {
            candidate: c,
            // `score` es lo que decide y lo que se guarda como confianza: una
            // ficha pegada a un video de otro día TIENE menos confianza.
            score: text * (1 - datePenalty * days),
            text,
            days,
          };
        })
        .sort((a, b) => b.score - a.score);

      const best = scored[0];
      const runnerUp = scored[1];
      if (best.score < minScore) continue;
      if (!runnerUp && best.days > 0 && best.score < LONE_MIN_SCORE) continue;
      if (runnerUp && best.score - runnerUp.score < minMargin) {
        ambiguous.push({
          ficha,
          platform,
          options: scored.slice(0, 3).map((s) => ({
            externalId: s.candidate.externalId,
            caption: s.candidate.caption,
            score: Number(s.score.toFixed(3)),
          })),
        });
        continue;
      }
      claim({
        ficha,
        videoId: best.candidate.videoId,
        platform,
        externalId: best.candidate.externalId,
        matchedBy: "fuzzy",
        confidence: Number(best.score.toFixed(3)),
      });
    }
  }

  // Fichas que no consiguieron NINGÚN video (ni exacto ni difuso ni ambiguo).
  const withMatch = new Set(matches.map((m) => m.ficha.path));
  const withAmbiguity = new Set(ambiguous.map((a) => a.ficha.path));
  const reported = new Set(unmatched.map((u) => u.ficha.path));
  for (const ficha of fichas) {
    if (withMatch.has(ficha.path) || withAmbiguity.has(ficha.path)) continue;
    if (reported.has(ficha.path)) continue;
    unmatched.push({
      ficha,
      reason: !ficha.cuenta
        ? "la ficha no dice cuenta"
        : !ficha.publishedOn
          ? "la ficha no tiene fecha de publicación"
          : !ficha.titulo
            ? "la ficha no tiene título"
            : "ningún video de esa cuenta en la ventana de fechas se parece lo suficiente",
    });
  }

  return { matches, unmatched, ambiguous };
}
