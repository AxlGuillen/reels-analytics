import { createMcpHandler, withMcpAuth } from "mcp-handler";
import { z } from "zod";
import { CONTENT_TYPES, type ContentTypeKey } from "@/core/lib/content-type";
import { env } from "@/core/config/env";
import { PROTECTED_RESOURCE_PATH, SCOPE, appUrl } from "@/modules/oauth/config";
import { lookupAccessToken } from "@/modules/oauth/store";
import { TOOL_META } from "@/modules/mcp/catalog";
import { safeEqual } from "@/modules/oauth/tokens";
import {
  compareGroups,
  comparePlatforms,
  getActivityTimeline,
  getAudienceActivity,
  getBreakouts,
  getFollowerAttribution,
  getFollowerReport,
  getGrowthSummary,
  getHashtagStats,
  getScriptStatsBlock,
  getStudioDaily,
  getTopVideos,
  getVideoStats,
  GROUP_BY,
  searchComments,
  searchVideos,
} from "@/modules/mcp/tools";

export const runtime = "nodejs";
export const maxDuration = 60;

/**
 * Servidor MCP remoto (Streamable HTTP) en /api/mcp. Expone la analítica
 * persistida como tools de solo lectura para Claude (p. ej. cruzar guiones de
 * Obsidian con el rendimiento real de cada video).
 *
 * Auth: Bearer con `MCP_SECRET` (fail-closed). El middleware excluye `api/mcp`
 * de la sesión de usuario; esta capa es la única compuerta.
 */

const platformSchema = z.enum(["tiktok", "instagram"]);
const accountSchema = z
  .string()
  .min(1)
  .describe(
    "Cuenta por @handle (p. ej. @axelsine.valo). Sin indicar: todas las cuentas. Si el handle existe en dos plataformas, indica también platform.",
  );
// Derivado del diccionario: sumar un tipo en content-type.ts lo expone aquí
// solo (el enum a mano ya se había quedado atrás una vez).
const contentTypeSchema = z.enum(
  Object.keys(CONTENT_TYPES) as [ContentTypeKey, ...ContentTypeKey[]],
);
// Filtros que salen de la ficha del vault (ra_video_meta). Texto libre a
// propósito: los valores los decide el creador en su vault, no el código, y un
// enum aquí se quedaría atrás el día que invente un formato nuevo.
const metaFilterSchema = {
  formato: z
    .string()
    .min(1)
    .optional()
    .describe(
      "Formato de la ficha del vault (opinion, soloq-challenge, cumplelolero, relato-de-partida, highlights...). Excluye los videos sin ficha",
    ),
  voz: z
    .string()
    .min(1)
    .optional()
    .describe("Voz de la ficha: tts-dui (la voz de Dui) o axl (la del creador)"),
  experimento: z
    .string()
    .min(1)
    .optional()
    .describe("Nombre del experimento en la ficha, p. ej. 2026-11-voz-axl-vs-tts"),
};

function json(data: unknown) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }],
  };
}

const mcpHandler = createMcpHandler(
  (server) => {
    server.registerTool(
      "search_videos",
      {
        ...TOOL_META.search_videos,
        inputSchema: {
          query: z.string().min(1).describe("Texto a buscar dentro del caption"),
          platform: platformSchema.optional(),
          account: accountSchema.optional(),
          limit: z.number().int().min(1).max(50).optional(),
          ...metaFilterSchema,
        },
      },
      async (args) => json(await searchVideos(args)),
    );

    server.registerTool(
      "get_video_stats",
      {
        ...TOOL_META.get_video_stats,
        inputSchema: {
          platform: platformSchema,
          externalId: z.string().min(1).describe("Id del video en la plataforma"),
          ageDays: z.number().int().min(1).max(180).optional(),
        },
      },
      async (args) => json(await getVideoStats(args)),
    );

    server.registerTool(
      "get_top_videos",
      {
        ...TOOL_META.get_top_videos,
        inputSchema: {
          contentType: contentTypeSchema.optional(),
          platform: platformSchema.optional(),
          account: accountSchema.optional(),
          publishedWithinDays: z.number().int().min(1).optional(),
          orderBy: z.enum(["views", "engagement"]).optional(),
          limit: z.number().int().min(1).max(50).optional(),
          ...metaFilterSchema,
        },
      },
      async (args) => json(await getTopVideos(args)),
    );

    server.registerTool(
      "get_activity_timeline",
      {
        ...TOOL_META.get_activity_timeline,
        inputSchema: {
          granularity: z.enum(["day", "week", "month"]).optional(),
          platform: platformSchema.optional(),
          account: accountSchema.optional(),
          sinceDays: z.number().int().min(1).max(730).optional(),
        },
      },
      async (args) => json(await getActivityTimeline(args)),
    );

    server.registerTool(
      "get_hashtag_stats",
      {
        ...TOOL_META.get_hashtag_stats,
        inputSchema: {
          hashtag: z.string().min(1).describe("El hashtag, con o sin #"),
          platform: platformSchema.optional(),
          account: accountSchema.optional(),
          publishedWithinDays: z.number().int().min(1).optional(),
          topN: z.number().int().min(1).max(20).optional(),
        },
      },
      async (args) => json(await getHashtagStats(args)),
    );

    server.registerTool(
      "compare_platforms",
      {
        ...TOOL_META.compare_platforms,
        inputSchema: {
          sinceDays: z.number().int().min(1).max(365).optional(),
        },
      },
      async (args) => json(await comparePlatforms(args)),
    );

    server.registerTool(
      "get_breakouts",
      {
        ...TOOL_META.get_breakouts,
        inputSchema: {
          platform: platformSchema.optional(),
          account: accountSchema.optional(),
        },
      },
      async (args) => json(await getBreakouts(args)),
    );

    server.registerTool(
      "get_script_stats_block",
      {
        ...TOOL_META.get_script_stats_block,
        inputSchema: {
          query: z
            .string()
            .min(1)
            .describe("El código/texto del caption que identifica al guion"),
          ageDays: z.number().int().min(1).max(180).optional(),
        },
      },
      async (args) => ({
        content: [{ type: "text" as const, text: await getScriptStatsBlock(args) }],
      }),
    );

    server.registerTool(
      "get_growth_summary",
      {
        ...TOOL_META.get_growth_summary,
        inputSchema: {
          platform: platformSchema.optional(),
          account: accountSchema.optional(),
        },
      },
      async (args) => json(await getGrowthSummary(args)),
    );

    server.registerTool(
      "compare_groups",
      {
        ...TOOL_META.compare_groups,
        inputSchema: {
          groupBy: z
            .enum(GROUP_BY)
            .describe(
              "Dimensión: publishHour (hora de publicación en hora del creador), weekday, contentType, account, o las de la ficha del vault — formato, voz, experimento",
            ),
          platform: platformSchema.optional(),
          account: accountSchema.optional(),
          sinceDays: z
            .number()
            .int()
            .min(1)
            .max(120)
            .optional()
            .describe("Ventana de publicación; default 60"),
          minGroup: z
            .number()
            .int()
            .min(1)
            .max(50)
            .optional()
            .describe(
              "Mínimo de videos con dato para dar mediana; default 4. Bájalo para experimentos chicos, sabiendo que la mediana será frágil",
            ),
          useOrigin: z
            .boolean()
            .optional()
            .describe(
              "Permite estimar la edad pedida desde el cero de la publicación cuando la primera captura llegó después. Suma videos al conteo pero subestima sus vistas",
            ),
          ...metaFilterSchema,
        },
      },
      async (args) => json(await compareGroups(args)),
    );

    server.registerTool(
      "get_follower_report",
      {
        ...TOOL_META.get_follower_report,
        inputSchema: {
          platform: platformSchema.optional(),
          account: accountSchema.optional(),
          goal: z
            .number()
            .int()
            .min(1)
            .max(100_000_000)
            .optional()
            .describe("Meta de seguidores para la proyección; default 10000"),
          weeks: z
            .number()
            .int()
            .min(1)
            .max(52)
            .optional()
            .describe("Semanas recientes a devolver; default 8"),
        },
      },
      async (args) => json(await getFollowerReport(args)),
    );

    server.registerTool(
      "get_follower_attribution",
      {
        ...TOOL_META.get_follower_attribution,
        inputSchema: {
          platform: platformSchema.optional(),
          account: accountSchema.optional(),
          sinceDays: z
            .number()
            .int()
            .min(1)
            .max(365)
            .optional()
            .describe("Ventana de publicación; default 30"),
          limit: z.number().int().min(1).max(100).optional().describe("Default 20"),
        },
      },
      async (args) => json(await getFollowerAttribution(args)),
    );

    server.registerTool(
      "search_comments",
      {
        ...TOOL_META.search_comments,
        inputSchema: {
          query: z.string().min(1).max(200).optional().describe("Texto a buscar (palabra o frase)"),
          terms: z
            .array(z.string().min(1).max(60))
            .max(300)
            .optional()
            .describe("Términos a contar (p. ej. nombres de campeones); devuelve menciones por término"),
          account: accountSchema.optional(),
          externalId: z.string().min(1).optional().describe("Solo los comentarios de este Reel"),
          sinceDays: z
            .number()
            .int()
            .min(1)
            .max(365)
            .optional()
            .describe("Ventana por fecha del comentario; default 30"),
          limit: z.number().int().min(1).max(200).optional().describe("Comentarios a devolver; default 50"),
        },
      },
      async (args) => json(await searchComments(args)),
    );

    const studioWindow = z.number().int().min(1).max(365).optional();
    server.registerTool(
      "get_audience_activity",
      {
        ...TOOL_META.get_audience_activity,
        inputSchema: {
          platform: platformSchema.optional(),
          account: accountSchema.optional(),
          sinceDays: studioWindow.describe("Ventana de días importados; default 56"),
        },
      },
      async (args) => json(await getAudienceActivity(args)),
    );

    server.registerTool(
      "get_studio_daily",
      {
        ...TOOL_META.get_studio_daily,
        inputSchema: {
          platform: platformSchema.optional(),
          account: accountSchema.optional(),
          sinceDays: studioWindow.describe("Ventana en días; default 28"),
        },
      },
      async (args) => json(await getStudioDaily(args)),
    );
  },
  {},
  { basePath: "/api", maxDuration: 60 },
);

/**
 * Compuerta del resource server. Acepta dos credenciales:
 *  1. Un access token OAuth 2.1 emitido por nosotros (ver `modules/oauth`), con
 *     audience ligada a este MCP — es el camino de los conectores remotos.
 *  2. El `MCP_SECRET` estático (legacy) que ya usa el cliente de Claude Code.
 *
 * Devolver `undefined` hace que `withMcpAuth` responda 401 **con el header
 * `WWW-Authenticate`** apuntando al Protected Resource Metadata: sin eso, un
 * cliente MCP no puede descubrir el authorization server.
 */
async function verifyToken(_req: Request, bearerToken?: string) {
  if (!bearerToken) return undefined;

  const secret = env("MCP_SECRET");
  if (secret && safeEqual(bearerToken, secret)) {
    return {
      token: bearerToken,
      clientId: "claude-code-legacy",
      scopes: [SCOPE],
    };
  }

  const context = await lookupAccessToken(bearerToken);
  if (!context) return undefined;

  return {
    token: bearerToken,
    clientId: context.clientId,
    scopes: context.scope.split(" ").filter(Boolean),
    expiresAt: Math.floor(context.expiresAt.getTime() / 1000),
    resource: new URL(context.resource),
    extra: { userId: context.userId },
  };
}

const handler = withMcpAuth(mcpHandler, verifyToken, {
  required: true,
  requiredScopes: [SCOPE],
  resourceMetadataPath: PROTECTED_RESOURCE_PATH,
  // `resourceUrl` aquí es solo el ORIGEN con el que se arma la URL del metadata
  // (no el identificador del recurso): con la URI canónica saldría
  // `/api/mcp/.well-known/...`, que no existe. La audiencia se valida abajo.
  resourceUrl: appUrl(),
});

export { handler as GET, handler as POST, handler as DELETE };
