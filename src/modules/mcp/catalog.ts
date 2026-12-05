/**
 * Catálogo de las tools del servidor MCP: nombre, título y descripción.
 *
 * Fuente única de verdad para los dos consumidores: el `registerTool` del route
 * handler y la página `/settings/mcp` que las lista. Los esquemas de entrada
 * (zod) siguen viviendo junto a cada `registerTool` — aquí solo el texto, que es
 * lo que se duplicaría y acabaría desincronizado.
 */

export interface McpToolInfo {
  name: string;
  title: string;
  description: string;
}

export const MCP_TOOLS = [
  {
    name: "search_videos",
    title: "Buscar videos",
    description:
      "Busca videos por texto del caption (útil para encontrar el video de un guion) en todas las cuentas o en una (account), con filtros opcionales por formato, voz o experimento de la ficha del vault. Devuelve metadatos, cuenta, métricas actuales y la ficha emparejada.",
  },
  {
    name: "get_video_stats",
    title: "Estadísticas de un video",
    description:
      "Métricas completas de un video: actuales, vistas a N días (corte por edad, default 30), vistas a 24 h y 7 días con las horas reales que se interpolaron, velocidad inicial, benchmark vs. lo típico de SU CUENTA e historial de snapshots.",
  },
  {
    name: "get_top_videos",
    title: "Top de videos",
    description:
      "Ranking de videos por vistas o engagement, filtrable por tipo de contenido (todas las claves de content-type.ts), plataforma, cuenta, ventana de publicación y por formato / voz / experimento de la ficha del vault.",
  },
  {
    name: "get_activity_timeline",
    title: "Actividad por periodo",
    description:
      "Serie por día/semana/mes: videos publicados, vistas/likes/comentarios/compartidos GANADOS en el periodo (deltas de snapshots) y seguidores ganados. Filtrable por plataforma y cuenta. Solo cubre desde el inicio de la ingesta.",
  },
  {
    name: "get_hashtag_stats",
    title: "Estadísticas de un hashtag",
    description:
      "Rendimiento agregado de CUALQUIER hashtag (#news, #humor, ...): cuántos videos lo llevan (por plataforma y por cuenta), vistas totales/promedio, engagement ponderado, totales de interacción y su top de videos.",
  },
  {
    name: "compare_platforms",
    title: "Comparar plataformas",
    description:
      "TikTok vs Instagram lado a lado en la misma ventana, cada uno con todas sus cuentas sumadas: seguidores y su delta, videos publicados, vistas ganadas por el catálogo y engagement de lo publicado.",
  },
  {
    name: "get_breakouts",
    title: "Videos despegando ahora",
    description:
      "Videos que van a ≥2× la mediana de SU CUENTA a su misma edad, con su múltiplo. Cada cuenta contra su propio cohorte. Vacío si el cohorte con historia temprana aún es chico.",
  },
  {
    name: "get_script_stats_block",
    title: "Bloque de stats para un guion",
    description:
      "Busca el video de un guion en las cuentas PRINCIPALES de ambas plataformas por el texto/código del caption y devuelve un bloque YAML listo para pegar en el frontmatter de la nota de Obsidian (con corte por edad, default 30 días).",
  },
  {
    name: "get_growth_summary",
    title: "Resumen de crecimiento",
    description:
      "Estado de las cuentas (seguidores), totales del catálogo, vistas ganadas por mes (momentum) y la mejor franja histórica para publicar (mediana, con su n), de todas las cuentas o de una (account).",
  },
  {
    name: "compare_groups",
    title: "Comparar grupos de videos",
    description:
      "Compara grupos de videos con MEDIANAS y vistas normalizadas por edad: vistas a 24 h y a 7 días (interpoladas entre snapshots, diciendo cuántos videos aportaron), guardados por 1.000 vistas y engagement. Agrupa por hora de publicación (hora del creador), día de la semana, tipo de contenido, cuenta, o por lo que dice la ficha del vault: formato, voz (tts-dui vs axl) o experimento. Es LA tool para medir un experimento: los totales de por vida premian al video más viejo.",
  },
  {
    name: "get_follower_report",
    title: "Reporte de seguidores",
    description:
      "Por cuenta: seguidores actuales, ganados por semana, seguidores por cada 1.000 vistas ganadas y proyección a una meta (default 10.000) al ritmo de las últimas 2 y 4 semanas, con fecha estimada. Sin proyección si el ritmo es ≤ 0 o falta historia.",
  },
  {
    name: "get_follower_attribution",
    title: "Seguidores por video",
    description:
      "Qué videos coincidieron con los picos de seguidores: lo que ganó su cuenta el día de publicación y el siguiente, marcando cuando dos videos comparten ventana. Correlación, no causalidad.",
  },
  {
    name: "search_comments",
    title: "Buscar en comentarios",
    description:
      "Busca en los comentarios de los Reels de Instagram (TikTok no los da por API): filtro por texto (query), cuenta, video o ventana, y conteo de menciones por término (terms) — p. ej. la lista de campeones para ver cuáles pide la audiencia. Ignora mayúsculas, acentos y apóstrofes.",
  },
  {
    name: "get_audience_activity",
    title: "Cuándo está conectada tu audiencia",
    description:
      "Seguidores activos por hora (entre semana, fin de semana y en general) y la hora pico de cada cuenta, desde el FollowerActivity importado de TikTok Studio. Es la actividad real de la audiencia, no el rendimiento histórico de lo publicado.",
  },
  {
    name: "get_studio_daily",
    title: "Datos diarios de TikTok Studio",
    description:
      "Por cuenta y día, lo que solo da TikTok Studio (vistas oficiales, visitas al perfil, público nuevo vs. que regresa, seguidores ganados) junto a las vistas que estima Reels Analytics, con la proporción entre ambos y seguidores por 1.000 vistas.",
  },
] as const satisfies readonly McpToolInfo[];

export type McpToolName = (typeof MCP_TOOLS)[number]["name"];

/** Metadata por nombre, para pasarla a `registerTool` sin repetir los textos. */
export const TOOL_META = Object.fromEntries(
  MCP_TOOLS.map((tool) => [
    tool.name,
    { title: tool.title, description: tool.description },
  ]),
) as Record<McpToolName, { title: string; description: string }>;
