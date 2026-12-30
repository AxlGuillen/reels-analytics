# CLAUDE.md

Guía para trabajar en este repositorio. Léela antes de hacer cambios.

## Qué es esto

**reels-analytics** es una app propia para un creador de contenido que publica videos
verticales en **TikTok** e **Instagram (Reels)**. El objetivo es **centralizar** las
métricas de ambas plataformas en una sola base de datos, guardar **snapshots históricos**
para medir crecimiento en el tiempo, y analizar el rendimiento por video (vistas, likes,
comentarios, compartidos, hashtags, horario/día de publicación, etc.).

> Facebook queda **fuera de alcance por ahora** (se descartó explícitamente). El diseño
> debe permitir sumarlo después sin reescribir el core.

Idea central del producto: las APIs oficiales devuelven el **estado actual** de una
métrica, no su historia. Por eso el valor de la app está en **ingerir snapshots
periódicos y persistirlos**; el crecimiento se calcula comparando snapshots.

## Estado actual

**Base del proyecto:** Next 16 + Tailwind 4 + shadcn, estructura modular
(`core/` + `modules/*`), modelo de dominio normalizado, contrato `PlatformProvider`
(implementado por ambas plataformas — ya no quedan stubs), registry, utilidades
(hashtags, fechas) y config de env validada. `build`, `lint`, `tsc` y `bun test`
(144 tests) pasan limpios. El detalle de cada pieza va en las secciones siguientes.

**TikTok (integración funcional):** OAuth Login Kit con PKCE + state
(`modules/tiktok/oauth.ts`). **Los tokens viven SOLO en `ra_connections`**: de ahí leen
el cron, "Capturar ahora" y también la UI en vivo (`/tiktok`, detalle de video, punto del
rail, Conexiones) vía `resolveTikTokAuth` / `getPrimaryConnectionState` en
`accounts/tokens.ts`. Hasta nov 2026 la UI leía de una cookie `tiktok_session` interina
que tenía dos defectos: solo existía en el navegador donde se conectó (en otro, todo
decía "sin conectar" con la ingesta funcionando) y nunca se refrescaba, así que caducaba a
las 24 h con el access token. `modules/tiktok/session.ts` quedó solo con las cookies
efímeras del handshake OAuth, y el callback borra la cookie vieja si aún existe. Rutas
`app/api/auth/tiktok/{login,callback}`. **Lectura de datos ya implementada:**
`api.ts` (cliente Display API: user/info, video/list, video/query), `mappers.ts`
(raw → dominio), `provider.ts` (contrato completo), `read.ts` (overview para la UI con
estados disconnected/expired/error/ok). Se paginan TODOS los videos (`read.ts`, tope 10 páginas).
El dashboard muestra header de perfil (avatar, @usuario, verificado, bio, seguidores/
siguiendo/likes/videos), **analítica derivada** (`modules/analytics/insights.ts`:
mejor día/hora, engagement rate, top hashtags, promedios) y tabla enriquecida (miniatura
clicable, duración, hashtags, vistas/likes/comentarios/compartidos/engagement). Cada video
tiene vista de detalle (`/video/{tiktok,instagram}/[id]`) con su curva de crecimiento.
Desplegado en Vercel (auto-deploy desde GitHub); se desarrolla contra el deploy porque
TikTok no acepta localhost como redirect URI.

> `insights.ts` agrega por día/hora usando `CREATOR_TIMEZONE` (default
> `America/Mexico_City`) porque el server corre en UTC; ajustar a la zona del público.

**Ingesta (funcional):** cron diario de Vercel (`/api/cron/ingest`, protegido con
`CRON_SECRET`, `maxDuration=60`) captura snapshots de ambas plataformas. Los tokens viven
en `ra_connections` y se **auto-refrescan antes de usar** (`modules/accounts/tokens.ts`).
Instagram usa **rotación**: franja reciente (30 días) + lote de ~50 Reels viejos con el
snapshot más antiguo por corrida — así todo el catálogo recibe snapshot al menos semanal
sin exceder el rate limit de IG (~200 llamadas/usuario/hora) ni los 60 s del plan Hobby
(máx. 2 crons, 1 disparo/día). El 2.º cron (`/api/cron/digest`, lunes) manda un **digest
semanal por Telegram** (`modules/digest`, `core/lib/telegram.ts`) que además hace de
watchdog de la ingesta. `ROADMAP.md` guarda el diseño de cada fase (ya implementadas) y
los experimentos de contenido abiertos.

**Servidor MCP** (`/api/mcp`, route en `app/api/[transport]/route.ts` con `mcp-handler`):
expone la analítica persistida como tools de solo lectura (`modules/mcp/tools.ts`:
search_videos, get_video_stats con corte por edad, get_top_videos, get_growth_summary,
get_activity_timeline día/semana/mes, get_hashtag_stats, compare_platforms,
get_breakouts, get_script_stats_block → YAML para el frontmatter de guiones,
compare_groups, get_follower_report, get_follower_attribution, search_comments,
get_audience_activity, get_studio_daily)
para consumirla desde Claude — p. ej. cruzar los guiones del vault de Obsidian con el
rendimiento real. **Alcance**: sin `account` las tools leen TODAS las cuentas (como el panel);
con `account` (@handle, con o sin @) solo esa — `scopeFor` en `tools.ts` falla con la lista de
cuentas válidas si el handle no existe o es ambiguo (@axelsine13 está en TikTok e Instagram:
hay que pasar también `platform`), nunca devuelve vacío. Cada video de las respuestas dice su
`account`; `compare_platforms` suma todas las cuentas de cada plataforma; los benchmarks y
breakouts son siempre contra el cohorte de SU cuenta. Excepción deliberada:
`get_script_stats_block` busca solo en las cuentas **principales** (su YAML tiene una clave
por plataforma y un guion cross-posteado en una secundaria daría coincidencias ajenas).

> Los textos de las tools (nombre/título/descripción) viven en `modules/mcp/catalog.ts`
> (`MCP_TOOLS` + `TOOL_META`): los consumen el `registerTool` del route handler y la página
> `/settings/mcp`, para que no se desincronicen. Los esquemas zod siguen junto a cada tool.

**Benchmark por cohorte semanal (neutraliza el crecimiento de audiencia):** el múltiplo
"vs. lo típico" de un video (`modules/analytics/breakouts.ts`) NO se calcula contra todo el
catálogo sino contra **los videos publicados su misma semana** (`weeklyCohort` en
`timeseries.ts`, puro y testeado). Motivo: la audiencia creció ~3.5× en seis semanas, así
que comparar un video de julio contra uno de agosto mezcla "mejor contenido" con "más
seguidores" — un múltiplo contra cohorte semanal sí es comparable entre meses. Si una
semana no junta `MIN_COHORT` (4) miembros, cae al catálogo completo y lo reporta en
`scope: "week" | "all"`; la UI (`video-growth.tsx`) y el MCP (`cohortScope`) lo muestran en
vez de fingir precisión.

**Health check (`/api/health`, para monitoreo externo):** `modules/health/{status,checks}.ts`
(`status.ts` es la parte pura y testeada: tipos + `rollupStatus`; `checks.ts` toca BD/red).
Chequea: `database`, `page` (self-fetch a `/login`), `mcp` (self-fetch a `/api/mcp` sin token →
debe dar **401 con `WWW-Authenticate`**), `ingestion.*` (reusa `getCaptureStatus`), `tokens.*`
(solo FECHAS de `ra_connections`, nunca el token) y `mcp.connectors`. **Sin credencial** devuelve
solo `{status, checkedAt}`; con `Authorization: Bearer $HEALTH_SECRET`, el desglose. **503 solo si
algo está roto** (`down`); los avisos (ingesta >36 h, token a <7 días) son `degraded` con 200.
`HEALTH_SECRET` es aparte de `CRON_SECRET` a propósito: esa URL se le da a un monitor externo y
con el del cron podría disparar la ingesta. Excluido del proxy.

**Página MCP (`/settings/mcp`):** guía dentro de la app — la URL del servidor, cómo agregarlo
como conector remoto (OAuth, sin pegar tokens), el comando de Claude Code (con el secreto como
placeholder: nunca se renderiza), el listado de **conectores autorizados** (`listConnectedClients`,
marca "activo" vs "sin autorizar" según tenga tokens vigentes) y el catálogo de tools. Enlazada
en el footer del sidebar junto a Conexiones.

**Auth del MCP — OAuth 2.1 + Bearer estático (ambos vigentes):**
- **OAuth 2.1** (lo que exige el spec MCP para servidores remotos; es lo que usan los conectores
  de Claude/Cowork, cuyo diálogo solo acepta URL). La app es a la vez resource server y
  authorization server. Lógica en `modules/oauth/{config,tokens,store}.ts`:
  - Descubrimiento: `/.well-known/oauth-authorization-server` (RFC 8414, incluye
    `code_challenge_methods_supported:["S256"]` — sin eso los clientes abortan) y
    `/.well-known/oauth-protected-resource` (RFC 9728, catch-all para servir también la
    variante `/api/mcp`). El 401 del MCP lleva `WWW-Authenticate` con `resource_metadata`.
  - Endpoints: `POST /api/oauth/register` (DCR, RFC 7591), `GET /oauth/authorize` (**página**
    con pantalla de consentimiento; reusa el login de Supabase) y `POST /api/oauth/token`
    (`authorization_code` con PKCE S256 + `refresh_token` con **rotación**).
  - Tokens **opacos guardados hasheados** en `ra_oauth_{clients,codes,tokens}` (no JWT: da
    revocación real y evita firmar a mano). El `resource` de la fila es el *audience*: un token
    emitido para otro recurso se rechaza. Los codes son de un solo uso (un intento con PKCE
    incorrecto también los quema).
- **`Authorization: Bearer MCP_SECRET`** (legacy) sigue funcionando: es el que usa el cliente
  de Claude Code ya configurado.
- **MCP público informativo (`/api/public/mcp`, SIN auth):** 4 tools en inglés que no tocan
  datos del creador (`modules/mcp/public.ts`: get_project_info, get_connection_guide,
  list_analytics_tools, get_service_status). Endpoint SEPARADO de `/api/mcp` a propósito: el
  servidor de analítica debe seguir dando 401 a los anónimos porque ese 401 dispara el flujo
  OAuth de los conectores. El proxy excluye `api/public`; listado en `ai-catalog.json` y
  mencionado en `auth.md`. El inglés compartido (resumen + guía de conexión) vive en
  `modules/mcp/discovery.ts` (`PRODUCT_SUMMARY_EN`, `mcpConnectionInfo("en")`) y lo reusa
  `landing.md` — ya no hay cadenas inglesas mantenidas a mano ahí.
- `APP_URL` define issuer y `resource` (fijo por env, nunca del header Host). El proxy excluye
  `.well-known`, `api/oauth`, `api/mcp|sse|message`; `/oauth/authorize` sí pasa por el proxy
  porque necesita sesión (y este redirige a `/login?next=…` preservando la query).

> Nota de UI: shadcn quedó sobre **Base UI** (`@base-ui/react`), no Radix. El `Button` NO
> soporta `asChild`; para un link con estilo de botón usar `buttonVariants()` en el
> `className` del `<Link>` (la polimorfía de Base UI es vía prop `render`, no `asChild`).

**Tours guiados (`src/components/tour/`, Driver.js):** onboarding por pantalla — spotlight
paso a paso sobre los elementos reales para que alguien nuevo entienda cada página.
- `steps.ts`: registro **puro** de pasos por ruta (`target` = `[data-tour="..."]`, título,
  descripción, `version`). Regla editorial: **máx. 6 pasos** y el copy dice *para qué sirve*,
  no *qué es*. Subir `version` re-muestra el tour a quien ya lo vio. `tourRouteFor` (puro)
  mapea pathname → clave (los detalles de video comparten `/video`).
- `page-tour.tsx` (client, montado al final de cada página): **auto-start solo la primera
  visita** (`tour-seen:<ruta>:vN` en localStorage); cerrar a medias también marca visto.
  `run-tour.ts` es el arranque compartido (singleton: un tour a la vez; navegar destruye el
  activo). El JS de driver.js se importa dinámico al arrancar. El **botón ?** del rail
  relanza el tour de la ruta actual.
- Anclas `data-tour` en las páginas (mismo idioma que `data-slot`). Las ausentes se filtran
  en runtime (estados vacíos degradan en silencio). **Dos tests guardianes**: `steps.test.ts`
  (forma y reglas editoriales) y `anchors.test.ts` (escanea `src/` y falla si un target
  pierde su ancla en un refactor, o si hay anclas muertas sin paso).
- Skin del popover en `globals.css` (bloque "Tour guiado"): tokens semánticos, CTA
  "Siguiente" en tinta, contador como chip lima, overlay `var(--foreground)` (se invierte
  con el tema). Especificidad doblada a propósito para ganar a driver.css sin `!important`.

**Captura manual ("Capturar ahora", acción global):** botón en el rail (desktop) y en la
barra superior móvil — `components/dashboard/capture-now-button.tsx` — que dispara
`captureAllAction` (`app/actions/capture.ts`): ambas plataformas **en paralelo con
`allSettled`** como el cron, así que si una falla la otra guarda, y el paralelo mantiene el
tiempo de pared cerca del de una sola captura. Al terminar hace `router.refresh()` (la prueba
de que funcionó es que la pantalla se repinta) y muestra un toast fijo: éxito se auto-cierra a
los 6 s, los fallos se quedan hasta cerrarlos (piden acción). Caso de uso: un periodo recién
empezado necesita una 2.ª captura para tener deltas — antes había que esperar al cron de las
08:00. **Capturar de más es seguro**: los deltas de video se atribuyen a la ventana donde
INICIAN (`timeline.ts`), así que una captura extra parte la ventana del día sin duplicar; los
de seguidores se quedan con la última lectura de cada día (`attribution.ts`); y los snapshots
son inserts inmutables sin constraint por día. Dos trampas resueltas que hay que respetar al
tocarlo: (1) `export const maxDuration = 60` vive en `(dashboard)/layout.tsx` porque un server
action corre con el `maxDuration` de la ruta que lo invoca y la ingesta de IG hace una llamada
por Reel — sin eso la captura manual moriría por timeout; (2) el toast lleva `text-foreground`
explícito porque es descendiente del rail (`text-sidebar-foreground`, crema) y `position:
fixed` NO rompe la herencia de color. El botón **no** se condiciona a los puntos de conexión
del rail: ambos leen ya de `ra_connections`, pero el punto solo refleja la cuenta principal
y la captura recorre todas. El `CaptureButton` por plataforma sigue en `/tiktok` y
`/instagram` para capturas dirigidas.

**Página Historia (`/historia`, línea de tiempo del proyecto):** la historia del repo como
pantalla del panel. Los hitos NO se leen del git en vivo (en Vercel no hay `.git` en runtime
y los commits crudos no narran): viven **curados** en
`(dashboard)/historia/timeline-data.ts` (puro, testeado por `timeline-data.test.ts`) —
capítulos con hitos `{date, title, description, sha?, tag?}` donde `sha` es el hash corto
REAL (cada hito enlaza a su commit en GitHub, el repo es público) y `tag` pinta el chip/punto
lima (jerarquía por tono: el test falla si más de ⅓ llevan chip). La banda de stats se deriva
de los propios datos (`timelineStats`) + `MCP_TOOLS.length`; nada hardcodeado que caduque.
Página estática (sin BD, sin loading.tsx), entrada "Historia" en el rail
(`GitCommitVerticalIcon`) y tour propio. **Regla de mantenimiento: al estrenar una feature
grande se agrega su hito en `timeline-data.ts` (un objeto, con el sha del commit que la
estrenó).**

**Estados de carga del dashboard (skeletons, dos capas):** los cambios de searchParams
(periodo del Overview, filtros de growth/content, rango de tiktok/instagram) **NO disparan
`loading.tsx`** — App Router mantiene la vista anterior hasta que llega el RSC payload. Por
eso cada page con searchParams pinta su header/filtros de forma síncrona (en el Overview,
`resolvePeriod` es puro y no toca BD) y mueve los awaits a un `<XxxBody>` async envuelto en
`<Suspense key={filtros resueltos}>` con un skeleton fiel como fallback; el `loading.tsx` del
segmento cubre la navegación ENTRE rutas con el mismo skeleton. Primitivo en
`ui/skeleton.tsx`; composites en `components/dashboard/skeletons.tsx`; ensamblajes por
pantalla colocados junto a su ruta (`overview-skeleton.tsx`, `growth/growth-skeleton.tsx`,
`content/content-skeleton.tsx`, `video/video-detail-skeleton.tsx`) y
`platform-panel-skeleton.tsx` compartido por tiktok/instagram. Reglas: los skeletons NO
llevan `data-tour` (anchors.test.ts rechaza anclas muertas); `PageTour` vive DENTRO de cada
body async (fuera del Suspense arrancaría sin sus targets); los `<Link>` de PeriodNav y
PlatformFilter envuelven su contenido en `LinkPending` (`useLinkStatus`, atenúa mientras la
navegación está pendiente — el hueco pre-RTT). El Overview además muestra
`FreshPeriodNotice` cuando el periodo actual aún no tiene deltas (una sola captura del cron):
`periodProgress` en `period.ts` (puro, testeado) expone `isCurrent/daysElapsed/daysTotal`
vía `OverviewSummary.period`.

**Landing pública (`/landing` es + `/en/landing` en, grupo `(marketing)`):** puerta de entrada
de marketing en Acid Grid, portada del diseño elegido en Claude Design (hero + collage
texturizado, bento del producto, banda parallax "Cada día, una capa más de historia", cómo
funciona, features, cierre y footer). El proxy deja pasar ambas variantes sin sesión y manda
`/` anónimo → `/landing` (el resto sigue yendo a `/login?next=`). Server Component con datos
de muestra reales; el movimiento vive en `src/components/landing/landing-motion.tsx`
(client, cáscara SIN gsap) + `landing-effects.ts` (**único punto de entrada de GSAP en la
app**, en un chunk ASYNC: la cáscara lo importa dinámico en `requestIdleCallback` con timeout
1.5 s — sus ~70 KB fuera del chunk crítico eran el task largo que dominaba el TBT móvil; los
efectos son todos de scroll y llegar ~1 s tarde es imperceptible). `gsap.context` acota los
selectores al scope y revierte todo al desmontar. La **intro del hero es CSS puro**
(`.hero-item`/`.hero-piece` en globals, cascada por `animation-delay` inline): el H1 es el
elemento LCP y esperar al chunk de GSAP lo retrasaba ~2,5 s en móvil (PageSpeed) — GSAP se
queda solo con lo ligado al scroll. Contrato por atributos en el markup del server:
`data-reveal` (fade-up),
`data-reveal-stagger` (hijos en cascada), `data-bars`/`data-bar` y `data-bars-x`/`data-bar-x`
(barras que crecen con scaleY/scaleX, nunca height/width), `data-split` (titular palabra por
palabra con SplitText) y `data-plx="slow|mid|fast"` dentro de `data-plx-scope` (parallax con
`scrub: 0.6`, ±60/±130/±220 px; la capa `slow` — fondos — viaja en sentido CONTRARIO al resto:
el movimiento relativo entre capas es lo que se lee como profundidad, y por eso las capas
`slow` llevan sobre-alto/-inset extra para no exponer bordes). Respeta
`prefers-reduced-motion` vía `gsap.matchMedia` y sin JS la
página queda en su composición estática (todo usa `gsap.from`: el SSR es el estado final).
Las skills oficiales de GSAP viven en `.agents/skills/gsap-*` (consultarlas al tocar
animaciones). **Regla: no importar `gsap` ni `@gsap/react` fuera de
`src/components/landing/`.**

Detalles de dinamismo de la landing: anclas con **scroll suave** (CSS `scroll-behavior: smooth`
en `globals.css`, solo bajo `prefers-reduced-motion: no-preference`); la **banda parallax es
full-bleed** (breakout `w-screen` + márgenes negativos, sin transform para no pelear con GSAP;
el `overflow-x-clip` del layout de marketing evita la scrollbar horizontal, y el contenido
vuelve a la retícula con un contenedor interno de 1180px); textura `.bg-rings` (anillos
concéntricos tenues, tokens + alpha) como capas `aria-hidden` con `data-plx="slow"` detrás de
"Cómo funciona" y features, y **`.bg-graph`** (papel milimétrico: cuadrícula fina + dos cruces
de acento, una lima) detrás del hero — con `mask-image` de desvanecido para morir antes del
bento y NO repetir los anillos de abajo; **nav sticky con menú móvil**
(`src/components/landing/landing-nav.tsx`, client solo por el estado del hamburguesa; copy por
props — no conoce content.ts; en móvil los links/toggles viven en un panel desplegable que
cierra al elegir, con Escape —devolviendo el foco al botón— o tocando fuera, el botón lo
enlaza con `aria-controls`, y el panel entra con `.landing-menu-panel` —CSS puro, 220 ms desde
la píldora; solo entrada: animar la salida exigiría máquina de estados—);
**footer como banda oscura full-bleed** (`bg-foreground` + halftone, `-mb-24` para morir contra
el borde: el cambio de color marca el final de la página); las **cards del bento NO muestran métricas
del creador**: la captura real del panel (más abajo en la misma sección) es la que trae los
datos, así que las cards dicen QUÉ se ve — etiqueta pequeña + frase de capacidad
(`viewsHeadline`/`followersHeadline`) + nota (`viewsNote`/`bestNote`/`chartNote`); la card de la curva
DIBUJA una curva (SVG con área lima, hitos 24 h / día 7 / día 30 y eje `chartAxis`) en vez de
las barras semanales que contradecían su propio título, y la de formatos ordena un ranking
ANÓNIMO (01…04, no los tipos reales del creador). Las notas dicen QUÉ vas a encontrar, no cómo
está hecho: el mecanismo ya lo cuenta "Cómo funciona". Duplicar stats aquí
además las contradecía con la captura. La **marca de agua del glifo 4XL** (`-z-10` bajo
`isolate`, `data-plx="slow"`, `xl:` en adelante) es la textura secundaria de la zona: asoma por
el margen derecho porque las cards cubren el ancho útil; **indicador de scroll** en el borde derecho
(riel `bg-border` de 5px fijo y centrado, cápsula `bg-primary` que crece con el avance total de
la página vía `data-scroll-progress`, scaleY con scrub; decorativo puro: `aria-hidden` +
`pointer-events-none`, solo desktop, `motion-reduce:hidden`, y `scale-y-0` en CSS para que sin
JS quede el riel vacío, no lleno); e **iconos animados** vía `LandingIcon`
(`src/components/landing/landing-icon.tsx`, client, mapa nombre→icono de `@animateicons`):
animan una vez al entrar al viewport (IntersectionObserver, se salta con reduced-motion) y en
hover — no usa GSAP. Jerarquía por tono extrapolada del bento: card 02 de los pasos en oscuro y
la card MCP de features en lima (una card de acento por rejilla). La landing soporta **tema
oscuro**: `ThemeToggle` con variante `pill` en el nav (píldora de 38px, a juego con los CTAs);
los dos únicos usos de lima-sobre-superficie-invertida llevan su swap `dark:`.

**i18n de la landing (es/en, sin librería):** TODO el copy vive en
`(marketing)/landing/content.ts` (`LandingCopy` tipado, instancias `es`/`en` + helper
`landingMetadata`); el markup es UNO (`landing/landing-page.tsx`, recibe `lang`) y las rutas
quedan finas: `/landing` (español, canonical histórico y `x-default`) y `/en/landing`. Metadata
por idioma en cada `page.tsx` (título/descripción, `og:locale` es_MX/en_US, canonical propio y
`alternates.languages` con hreflang cruzado); el layout de marketing ya NO define metadata. El
root layout fija `lang="es"` y `/en/landing` lo corrige tras hidratar con `SetHtmlLang`
(client-effect mínimo; los crawlers leen el idioma por hreflang/og:locale del SSR). Toggle de
idioma: píldora EN/ES en el nav + link en el footer (links cruzados, server-safe). Los ids de
sección (`#producto`, `#como-funciona`, `#mcp`) son contrato con nav/WebMCP y NO se traducen.
`/landing.md` acepta `?lang=en` (y la negociación por `Accept` desde `/en/landing`; detecta el
idioma por query O pathname, porque el rewrite conserva la URL original) reusando el mismo
`COPY`. **Regla editorial: al tocar copy de la landing se tocan AMBOS idiomas de `content.ts`
y se revisa `landing.md`.** Pasos y features se derivan de `COPY`; resumen y
bloque de conexión (ambos idiomas) salen de `modules/mcp/discovery.ts`, que también alimenta
la skill — la variante `es` de `mcpConnectionInfo` está ligada al sha256 del índice de skills.

El idioma del contenido se marca con `lang` en el propio `<main>` (llega en el SSR, así que un
lector de pantalla no anuncia `/en/landing` en español antes de hidratar); `SetHtmlLang` solo
corrige el elemento raíz después, para las heurísticas de traducción del navegador. Sitemap con `alternates.languages`, robots permite `/en/landing` y
el header `Link` de next.config cubre las tres entradas públicas.

**Assets reales de la landing (`public/assets/`):** frame 9:16 de un Reel
(`video-single.png`, en el collage del hero vía `next/image` + `fill`) y capturas del Overview
(`dashboard-{light,dark}.webp` a 3796×1864 — DPR 2, nítidas en retina; regenerables con
playwright-core + Edge del sistema contra un build local con bypass de auth TEMPORAL que se
revierte antes de commitear, sembrando `rail-collapsed=0` y `tour-seen:/:v1` en localStorage
para que no salgan ni el rail colapsado ni el popover del tour; cierre del bento `#producto`;
la variante sigue al tema con
`dark:hidden`/`dark:block` y la oculta NO se descarga gracias a `loading="lazy"`).
`videos-collection.png` (tira de 3 frames con vistas) está en assets pero aún sin usar.
Nada de ilustraciones/fotos IA decorativas: solo producto y contenido reales.

**Performance (auditada con Lighthouse local, 87→94 con throttling real):** herramienta en el
scratchpad (`bun add lighthouse` + `node …/lighthouse/cli http://localhost:3100/landing
--throttling-method=devtools --chrome-flags="--headless=new"` con `CHROME_PATH` al Edge del
sistema; `--throttling-method=devtools` da métricas observadas de verdad — la simulación
Lantern con tiempos de localhost infla el LCP por artefacto). Decisiones vigentes:
- Intro CSS del hero (ver arriba) y **H1 con `.hero-slide` (desliza SIN fade)**: nacer en
  `opacity: 0` excluye al elemento como candidato LCP (la opacidad es solo compositor, sin
  registro de paint) y Lighthouse coronaba a un elemento menor con repintado tardío.
- **Fuentes `display: "optional"`** (next/font): sin repintado por swap — ese repintado
  re-registraba el LCP en 4G lento; con la precarga self-hosted, en conexiones normales la
  fuente sí entra desde el primer frame.
- **GSAP diferido a idle** (ver landing-motion arriba): TBT 490→280 ms.
- `browserslist` Baseline en package.json (menos transpile/polyfills) y
  `experimental.inlineCss` (el CSS global era el único request render-blocking, ~300 ms).
- Costo aceptado: el task de hidratación del documento (~335 ms throttled) y los polyfills
  que Next incluye incondicionalmente (~13 KiB).

**Favicon y metadatos:** el icono de la app es `src/app/icon.svg` (marca "4XL", lima sobre tinta;
Next lo inyecta por convención de archivo — no declarar `icons` a mano). El mismo trazo vive como
componente en `src/components/brand-mark.tsx` (`BrandGlyph`, SVG en `currentColor`): es la marca
de TODOS los tiles de brand (rail del sidebar, header/drawer móvil, login, nav/footer/collage de
la landing) — el contraste lo pone la zona (tile lima → glifo tinta; superficie oscura → glifo
lima con swap `dark:`). No volver a usar el icono `Activity` como marca. Los dos paths del
glifo llevan clases (`brand-glyph-bar`/`brand-glyph-four`) para su **micro-animación CSS pura**
(bloque "Marca 4XL" en globals.css, sin GSAP — el glifo también vive en el dashboard): al hover
del tile contenedor (clase `group` en los tiles de rail/nav/footer/login) la barra se desliza y
el "4" hace un pop de ~250 ms; el tile del nav de la landing añade `brand-glyph-intro` (entrada
única al cargar). Todo bajo `prefers-reduced-motion: no-preference`. El root layout define
`metadataBase` (desde `APP_URL`), `lang="es"`, `title.template` ("%s · Reels Analytics") y
`viewport.themeColor` por tema; la metadata de la landing es por idioma (ver i18n arriba) con
`title.absolute` para esquivar el template, porque su título ya lleva la marca. La **tarjeta
social (OG)** se genera por código, no como PNG suelto: `landing/og-image.tsx`
(`ImageResponse` de `next/og`, hexes de marca fijados a mano porque satori no lee CSS vars;
Space Grotesk/JetBrains Mono se bajan de Google Fonts en build con el patrón `loadGoogleFont`
de la docs de Next, con fallback a la fuente default si falla) + los dos
`opengraph-image.tsx` (convención de archivo, `/landing` y `/en/landing`, prerender estático).
El copy sale del mismo `COPY`, así que los dos idiomas se actualizan solos; `twitter.card` es
`summary_large_image`. El proxy deja pasar `/landing/opengraph-image*` (los scrapers no tienen
sesión). El login enlaza de vuelta a `/landing` (marca del panel oscuro + link bajo el form).

**Supabase (base de datos + ingesta + cron, funcionando):** proyecto **`Axl-Projects`** (id
`impscwgourdxhdejwkhe`, región us-east-1, org de axl13.dev; proyecto paraguas → las tablas se
namespacean con prefijo **`ra_`**). Esquema de 5 tablas + enum `ra_platform` (migraciones
`create_ra_analytics_schema`, `harden_ra_set_updated_at_search_path`) con **RLS activado sin
políticas** (acceso solo server-side vía service role). Tipos en
`src/core/supabase/database.types.ts`. Cliente admin (`src/core/supabase/admin.ts`, secret key,
ignora RLS). Capa de ingesta (`modules/ingestion/{persist,capture}.ts`) escribe snapshots;
tokens en `ra_connections` con refresh (`modules/accounts/tokens.ts`). **Cron diario** a las
08:00 CDMX (`app/api/cron/ingest`, `vercel.json`, protegido con `CRON_SECRET`).

**Hardening del perímetro (auditado en producción, sep 2026):** toda ruta anónima responde
como debe — páginas privadas 307→/login (incluidas rutas desconocidas: el proxy no filtra
qué paths existen), `api/mcp` y `api/cron/*` 401 fail-closed, OAuth de TikTok solo con
sesión, y las públicas (landing es/en, login, health básico, .md, well-known) 200. Headers
globales en next.config: `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`
(obligatorio para la pantalla de consentimiento OAuth), `Referrer-Policy:
strict-origin-when-cross-origin` y `Permissions-Policy` mínima; sin CSP completa a propósito
(exigiría nonces en cada inline de Next). 404 con marca en `src/app/not-found.tsx` — solo lo
ve el creador logueado (el proxy manda lo anónimo a login); el detalle de video usa
`notFound()` para IDs inexistentes en vez de un 200 con mensaje plano.

**Auth (login single-user, implementado):** Supabase Auth email+password para el único usuario
(el creador); registros deshabilitados en el Dashboard. Clientes `@supabase/ssr`:
`src/core/supabase/server.ts` (publishable key, cookies vía `next/headers`). La compuerta vive
en `src/proxy.ts` (convención `proxy.ts` de Next 16, ex-`middleware.ts`): `getUser()` + redirect
a `/login`; excluye `/login`, estáticos y `api/cron` (el cron se autentica con `CRON_SECRET`).
Defensa en profundidad extra: guard en `(dashboard)/layout.tsx` y en el server action de captura.
Login en `src/app/login/*` (`signInAction`/`signOutAction`); logout en el footer del sidebar.

**Vista de Crecimiento (lee de Supabase, implementada):** `src/app/(dashboard)/growth`. Es el
primer consumidor de los snapshots persistidos (las páginas por plataforma siguen leyendo en vivo).
Capa de lectura `modules/analytics/history.ts` (`readGrowth`, admin client): serie de crecimiento
de cuenta (`ra_account_snapshots`) + métrica vigente por video reconstruida como
`VideoWithMetrics` para reusar `insights.ts`. La métrica vigente es el **último snapshot de cada
video, sin importar su antigüedad** (vista `ra_video_latest_snapshot`, `security_invoker`,
LATERAL + `limit 1` sobre el índice `(video_id, captured_at desc)`). El cron solo pide los 400
videos más recientes por cuenta de TikTok (y 90 Reels en IG): los viejos dejan de recibir
snapshots a propósito, porque casi no cambian. Hasta nov 2026 una ventana de 7 días los
SACABA del catálogo (faltaban 92 videos y 751.700 vistas en @axelsine13, el 13 %); ahora
cuentan con su última métrica conocida, incluidos los borrados o pasados a privado. La vista muestra
seguidores en el tiempo (una línea y una tarjeta por CUENTA, colores `--chart-1..5`),
rendimiento por tipo, tabla por mes de publicación, espaciado entre publicaciones y
hashtags/día/hora. Se acota con el selector de cuenta (ver "Varias cuentas por plataforma").

**Varias cuentas por plataforma (nov 2026, 2.ª cuenta de TikTok):** `ra_social_accounts`
lleva `is_primary` (migración `ra_social_accounts_primary_flag`): **exactamente una principal
por plataforma** (índice único parcial) y la PRIMERA cuenta de una plataforma queda como
principal sola (trigger `ra_social_accounts_default_primary`, cubre el callback OAuth y el
upsert de la ingesta). Todas las cuentas se capturan, se ven en el panel y suman en la vista
"Todas las cuentas"; la **principal** es la que se usa cuando una vista necesita UNA cuenta y
no hay otra elegida (p. ej. `/tiktok` en "Todas"). Reglas:
- **Los tokens se resuelven POR CUENTA, nunca por plataforma** (`listConnectedAccounts`,
  `getValidTikTokAccessToken(accountId)` en `accounts/tokens.ts`). Antes era
  `.eq("platform").limit(1)` sin orden: con dos cuentas devolvía una arbitraria y podía
  dejar de capturar la principal.
- **La CUENTA es la unidad de lectura, caché y suma.** Las 3 lecturas base de
  `history.ts` (`readGrowth`, `readSnapshotSeries`, `readVideoSeries`) aceptan
  `account: AccountScope` = `"primary"` (default de esa capa) | `"all"` (todas, conectadas o
  no: la historia de una cuenta desconectada sigue en el reporte) | `{ accountId }`.
  `resolveAccounts(scope)` lista las cuentas de un alcance en orden de desglose (TikTok antes
  que IG, principal primero, luego por antigüedad). Cada video lleva su cuenta en
  `Video.accountId` (dentro de `video` para que sobreviva al serializado del caché), y todo
  lo que agrupa "por cuenta" usa `accountKey(row)` (`insights.ts`), que cae a la plataforma
  en las lecturas en vivo. Leer varias cuentas juntas es seguro solo si quien SUMA lo hace
  por cuenta — tres reglas que no se negocian:
  1. **Seguidores**: `followerDeltasByDay` (`attribution.ts`) calcula cada cuenta y luego
     suma por día. Aplanar las lecturas de varias cuentas antes de calcular toma "la última
     del día" de cualquiera y fabrica deltas de miles.
  2. **Benchmarks y breakouts** (`breakouts.ts`): el cohorte es SIEMPRE de una sola cuenta;
     `readVideoBenchmark` resuelve la cuenta dueña (`readVideoOwner`). Un video de Valorant
     contra los de LoL, o de una cuenta de decenas contra una de miles, no significa nada.
  3. **Overview**: cada cuenta se mide sola y `aggregateAccounts` (`overview-shape.ts`, puro
     y testeado) arma total, reparto por plataforma y desglose (`byAccount`) desde la misma
     lista — la fila de total del desglose cuadra siempre con los KPIs.
  También `postingCadence` y `attributeFollowers` agrupan por cuenta.
- **MCP**: todas las cuentas por defecto, `account` opcional (ver "Servidor MCP").
- **Captura por cuenta y aislada** (`ingestion/capture.ts`): `captureTikTok()` recorre
  todas las conexiones en paralelo y la falla de una no frena a las demás; el resultado es
  `AccountCapture[]` y `ingestion/summary.ts` (puro, testeado) lo resume para el cron y las
  dos acciones. La rotación de IG es por cuenta (`listStaleVideos(accountId)`): pide
  insights con el token de una cuenta, solo puede rotar los videos de esa cuenta.
- **Watchdog y health por cuenta** (`getAccountCaptureStatuses`): medidos por plataforma,
  una secundaria que sí captura taparía que la principal dejó de hacerlo. En
  `/api/health` la principal conserva los nombres de siempre (`ingestion.tiktok`,
  `tokens.tiktok`) para no romper monitores externos; las secundarias van como
  `ingestion.tiktok:@cuenta`.
- **Selector de cuenta global** (`AccountSelector` en el header de Overview, Crecimiento y
  Contenido): "Todas las cuentas" (**default**) o una sola. Vive en la cookie `ra_scope`
  (`(dashboard)/account-scope.ts`: `getAccountScope` la lee y valida; una cuenta que ya no
  existe cae a "todas") y la cambia `setAccountScopeAction` (`app/actions/scope.ts`), que al
  escribir la cookie hace que Next re-renderice la ruta sola. **No va en la URL a propósito**:
  los links del rail, `PeriodNav`, `FreshPeriodNotice` y `RangeSelect` reconstruyen la URL y
  perderían el parámetro al navegar. El alcance entra en la llave de cada `Suspense`.
  Reemplazó a `PlatformFilter` (eliminado): la cuenta ya implica la plataforma.
- **Overview**: en "Todas" suma las cuentas, conserva el reparto TikTok/Instagram y agrega la
  card **"Desglose por cuenta"** (vistas ganadas, seguidores, publicados y engagement del
  periodo + fila de total; ancla `desglose`) — la tabla del reporte mensual del creador. Con
  una cuenta elegida, el mismo layout acotado a ella, sin desglose ni "% TT".
- **`/tiktok` muestra la cuenta de TikTok elegida** (o la principal en "Todas"/Instagram),
  con su propio token y sus propios breakouts. Autorizar una secundaria devuelve a
  Conexiones, donde aparece su fila.
- **El detalle de video usa el token de la cuenta DUEÑA del video**
  (`resolveTikTokAuthForVideo`, por `ra_videos.account_id`): la Display API no deja leer un
  video con el token de otra cuenta. Si el video aún no está capturado, prueba con la
  principal.
- **Digest**: los totales son de TODAS las cuentas (como la vista por defecto del panel) y
  el mejor video dice de qué cuenta es; luego **una línea por cuenta contra SU propia
  semana anterior** (el `byAccount` de dos `summarizeOverview` + `weekOverWeek` en
  `analytics/account-week.ts`, puro y testeado). No se comparan cuentas entre sí: con nichos
  distintos (LoL, edits, Valorant) y audiencias de tamaños dispares no significa nada.
  `weekOverWeek` es null si la semana anterior fue 0 (sin base, nada de "+∞ %"). Duración y
  mejor día salen de las cuentas principales: son señales de la estrategia de formato del
  canal principal. **Presupuesto de 60 s en frío** (corre después de que la ingesta expiró el
  caché): la historia de cada cuenta se lee UNA vez con `loadOverviewData` (cuentas en
  paralelo) y ambas semanas se miden en memoria con `summarizeOverview`. El 23 nov 2026 el
  digest murió por timeout porque, tras el Overview, volvía a leer cada cuenta EN SERIE
  (~37 s local, >60 s en Vercel con 5 cuentas); así quedó en ~14 s. No agregar lecturas por
  cuenta dentro de un bucle.
- **Instagram sigue siendo de una cuenta** (token por env var). Una 2.ª de IG exige antes
  el OAuth de Instagram.
- Paso a paso para agregar cuentas (portal de TikTok + conexión): `docs/agregar-cuenta.md`.

**Límite de ids por `.in()` (la causa del bug de nov 2026 — leer antes de escribir una
consulta nueva):** PostgREST recibe el filtro `in` en la URL y el gateway de Supabase
rechaza las URLs largas con un **400 "Bad Request" SIN cuerpo**. Umbral medido por
bisección contra este proyecto: **636 ids pasan (~28.8 KB de URL), 637 fallan**. El
catálogo cruzó esa marca ~14 sep 2026, así que por ~7 semanas falló TODA lectura sin
filtro de plataforma: `get_top_videos`, `get_growth_summary` y `get_activity_timeline`
del MCP, el **digest semanal de Telegram** y **/content sin filtro**. `compare_platforms`
se salvó de casualidad porque itera plataforma por plataforma (481 y 333 ids, bajo el
tope) — por eso parecía "la consulta buena". **Dos síntomas de una sola causa**, según si
el error se comprobaba: el `maxRow` de `readGrowth` destructuraba solo `data`, así que un
400 ahí devolvía catálogo vacío en silencio (el `{"total":0}` de get_top_videos), mientras
que la lectura de snapshots sí lo comprobaba y lanzaba "Bad Request". Reglas: todo
`.in()` sobre ids pasa por `fetchByIds` (`core/supabase/batched.ts`, `ID_CHUNK` 150);
**ningún `await supabase…` puede destructurar `data` sin `error`**; y los errores se arman
con `supabaseError()` (`core/supabase/errors.ts`), que adjunta code/details/hint y el
rango paginado, y **reconoce la firma del rechazo del gateway para nombrarla** — en ese
400 Supabase no manda más detalle, el diagnóstico lo tiene que poner el cliente.
`modules/mcp/tools.integration.test.ts` ejercita las **9 tools contra la BD real** y falla
si alguna truena o devuelve vacío habiendo videos (con datos de juguete este bug era
invisible: dependía del tamaño del catálogo). Se salta sola sin credenciales, para que CI
siga en verde; en local tarda ~50 s.

**Caché de analítica (`modules/analytics/cached.ts`, Vercel Data Cache vía `unstable_cache`):**
los snapshots solo cambian al capturar, así que las lecturas caras se cachean ya AGREGADAS —
catálogo (`readGrowthCached`), buckets diarios del Overview (`dailyFor` en `overview.ts`),
vistas ganadas por mes (`readMonthGainedCached`) y vistas a N días (`readViewsAtAgeCached`).
Navegar semanas/meses o el filtro de mes de `/growth` solo recorta lo cacheado. Reglas:
- **Nunca cachear snapshots crudos** (MB y creciendo ~445 filas/día); solo resultados en KB.
- **Solo por CUENTA** (entradas `growth`/`daily`/`month-gained`/`views-at-age` llaveadas por
  `accountId`); cualquier alcance —una plataforma, "todas"— se compone en memoria
  (`cache-shape.ts`, puro y testeado). Una entrada sirve a todas las vistas que la incluyen.
- Lo cacheado es **JSON puro**: `serializeGrowth`/`reviveGrowth` convierten las `Date`.
- Invalidación por evento con el tag `ANALYTICS_TAG` (`core/lib/cache-tags.ts`): el cron de
  ingesta hace `revalidateTag(tag, { expire: 0 })` (expiración inmediata, no SWR: la primera
  visita tras las 08:00 ve la captura de hoy) y las acciones de captura hacen `updateTag`
  (read-your-own-writes para el `router.refresh()` del botón). **Todo escritor nuevo de
  snapshots debe invalidar el tag.** `revalidate` de 1 día es solo red de seguridad.
- La clave lleva `VERCEL_GIT_COMMIT_SHA`: cada deploy arranca en frío y un cambio de forma
  nunca lee entradas viejas. Toda lectura nueva cacheada pasa por `analyticsCache()`.
- No se usa `'use cache'`: sin `cacheComponents` no existe, y en serverless su versión en
  memoria no persiste entre requests; `'use cache: remote'` exigiría migrar la app entera a
  Cache Components (landing, OG, robots, health). Con esa migración, `analyticsCache` es el
  único punto a cambiar. El MCP sigue leyendo sin caché (`history.ts` directo).
- En `next dev`, un request con `Cache-Control: no-cache` (p. ej. `fetch(..., {cache:
  "no-store"})` o recarga forzada) se salta el caché: no confundirlo con un caché roto.

**Metadatos editoriales del vault (`ra_video_meta`, dic 2026):** la plataforma solo devuelve
caption, fecha y métricas; **con qué voz se narró un video, a qué experimento pertenece y qué
formato es vive en la ficha del vault de Obsidian**. `scripts/import-vault.ts` (local, bun) lee
`videos/AAAA-MM/*.md` con `tipo: video`, las empareja con los videos ya ingeridos y lo guarda.
Guía completa en `docs/importar-vault.md`.
- **Tabla aparte, no columnas en `ra_videos`**: `ra_videos` guarda lo que devuelve la API
  (crudo, reimportable); esto es trabajo editorial que un re-ingest pisaría. Una ficha
  cross-posteada produce DOS filas (TikTok e IG son dos videos con la misma ficha), por eso la
  llave es el video y `ficha_path` se repite.
- **La ingesta NUNCA escribe esta tabla.** Solo el script.
- **El emparejado es puro y testeado** (`modules/vault/match.ts`), en cascada: id exacto de
  `stats.<plataforma>.id` → `url` → `reels_id` escrito por una corrida previa → similitud
  (Dice sobre palabras y bigramas) entre los videos de ESA cuenta publicados en ±3 días, con un
  castigo del 8 % por día de distancia. El castigo existe por la serie diaria del SoloQ: sus
  captions reescriben el título, así que días vecinos puntúan casi igual y la fecha es lo único
  que los separa (bajó los ambiguos de 4 a 1). Si el mejor no le saca un 10 % al segundo, se
  marca **ambiguo y no se escribe**: adivinar contamina un experimento sin que se note. Un id
  exacto siempre gana a una similitud, aunque la similitud sea 1.
- **Dry-run por defecto**; `--write` toca la base; `--write-back` es la ÚNICA escritura fuera
  del repo (escribe `reels_id` en las fichas emparejadas por similitud) y va en un flag aparte.
- **El parser de frontmatter** (`modules/vault/frontmatter.ts`) es un subconjunto chico de YAML
  escrito a mano, puro y testeado. Dos trampas que ya están cubiertas: una fecha `2026-11-01`
  NO es un número, y un id de TikTok son 19 dígitos — como `Number` se redondea y deja de
  emparejar (por eso solo se convierten números de ≤15 dígitos). Una línea que no se entiende
  se ignora en vez de abortar un import de cientos de fichas.
- **MCP**: `compare_groups` gana las dimensiones `formato`, `voz` y `experimento`; los videos
  sin ficha caen en `"(sin ficha)"` en vez de desaparecer, para ver cuánto catálogo queda
  fuera. `search_videos` y `get_top_videos` ganan esos tres como filtros (filtrar por un campo
  de la ficha EXCLUYE lo que no tiene ficha: no se puede afirmar la voz de un video sin ficha),
  y `videoSummary` trae un bloque `meta` con `matchedBy` y `confidence` a la vista.
- **Categoría nueva = editar el vault, no el código.** Para aislar "guías" se cambia `formato:`
  en las fichas y se reimporta: aparece sola en `compare_groups` y en los filtros. Por eso NO
  se añadió un tipo `guias` a `content-type.ts`: las guías no comparten hashtag (`#builds` se
  usó 2 de 7 veces y se abandonó), así que habría exigido un mapa de ids hardcodeado que crece
  con cada guía nueva. `classifyContentType` sigue igual, como respaldo de los videos sin ficha.

**Vistas a N HORAS y la segunda captura del día (dic 2026):** `viewsAtAgeHours`
(`modules/analytics/timeseries.ts`, puro y testeado) estima las vistas a una edad en **horas**
interpolando entre snapshots reales y **reporta cuánto interpoló**: `spanHours` (horas de verdad
entre los dos puntos usados) y `basis` (`exact | interpolated | origin`). Motivo: con una
captura diaria a las 08:00, la primera foto de un video de las 12:00 llega a las ~20 h y la de
uno de las 19:00 a las ~13 h — "vistas al día 1" no es la misma edad para los dos, así que
comparar horarios de publicación con eso mide el cron, no el contenido. `basis: "origin"` avisa
cuando el corchete inferior es el cero de la publicación (estima edades anteriores a la 1.ª
foto; subestima, porque la curva real es cóncava). `viewsAtAge` (en días) NO cambia: los
benchmarks por cohorte y los breakouts conservan sus umbrales.
- **Segunda captura: GitHub Action, no cron de Vercel** (`.github/workflows/capture-evening.yml`,
  02:00 UTC = 20:00 CDMX, solo TikTok). El límite de 2 crons del plan Hobby es de crons
  DECLARADOS en `vercel.json`, no de peticiones entrantes, así que una llamada externa añade la
  captura sin consumir slot — y corre en la nube, no en la máquina del creador. `/api/cron/ingest`
  acepta `?platform=tiktok|instagram` (repetible o separado por comas; sin el parámetro, ambas).
  Solo TikTok porque son ~10 llamadas/cuenta y ~10 s: no toca el presupuesto de ~155 llamadas/hora
  de IG. Con fotos a 08:00 y 20:00 el hueco de interpolación baja de 24 h a 12 h. Setup (variable
  `APP_URL` + secreto `CRON_SECRET` del repo) en `docs/segunda-captura.md`.
- **Seguidores con dos capturas al día**: `dailyFollowerDeltas` toma de cada día la lectura más
  cercana a las 08:00 (`FOLLOWER_ANCHOR_HOUR`), no la última. Con la captura de las 20:00, "la
  última del día" corría la ventana de seguidores 12 h respecto de la de vistas (lunes 20:00 →
  martes 20:00 se atribuía al lunes).
- **Nada de franjas mezclando cuentas**: sin `account`, `compare_groups` agrupa por (cuenta,
  valor) y `get_growth_summary` da `bestPublishSlotByHistory` por cuenta — la mediana de una hora
  dependía de QUÉ cuenta publicó en ella (QA de dic 2026).
- **MCP `compare_groups`**: compara grupos de videos por `publishHour` (hora del creador),
  `weekday`, `contentType` o `account` con **medianas** y vistas normalizadas por edad (24 h y
  7 d), guardados por 1.000 vistas y engagement. Medianas porque los grupos son chicos (un
  experimento de horarios son 4 videos por franja) y un viral arrastra cualquier promedio;
  normalizadas por edad porque las vistas de por vida premian al video más viejo, así que
  comparar franjas con totales mide qué franja se probó primero. Cada grupo reporta
  `counted`/`missing` y da `median: null` por debajo de `minGroup` (default `MIN_COHORT` = 4) en
  vez de rellenar. `get_video_stats` trae lo mismo por video (`viewsAt24h`, `viewsAt7d`).

**Seguidores por cuenta y proyección (dic 2026):** `follower-report.ts` (`modules/analytics`,
puro y testeado) arma por CUENTA los seguidores ganados por semana, **seguidores por cada 1.000
vistas ganadas** (vistas de todo el catálogo de la cuenta esa semana) y una proyección a una meta
(default `DEFAULT_FOLLOWER_GOAL` = 10.000) al ritmo de las últimas **2 y 4 semanas** — ritmo
lineal entre la lectura más reciente y la última a ≥ N semanas, `null` si el ritmo es ≤ 0 o no hay
historia tan larga (nada de "llegas en 400 años" ni de extrapolar 3 días). Lo exponen dos tools
del MCP: `get_follower_report` y `get_follower_attribution` (la `attributeFollowers` que ya usaba la
UI, con su aviso de correlación ≠ causalidad y `sharedWindow`). **Presupuesto**: leer la historia
completa de snapshots de las 5 cuentas pasaba de 60 s, así que `readSnapshotSeries` acepta
`capturedSince` y el reporte lee solo sus semanas + 1 de margen, que descarta con `sinceWeek`
(el primer punto de una serie recortada no es la 1.ª foto: su "tramo 0" sale inflado y cae en la
semana de publicación o en el margen). Verificado contra la lectura completa: mismas cifras.

**Insights extra de Instagram (dic 2026):** el mismo `GET /{media}/insights` trae ahora `reach`,
`ig_reels_avg_watch_time` e `ig_reels_video_view_total_time` (columnas nullables `reach`,
`avg_watch_ms`, `total_watch_ms` en `ra_video_snapshots`; cero llamadas extra). Probado contra la
cuenta real: **`follows` y `profile_visits` NO existen para REELS** (solo FEED/STORY) y **`reposts`
no está soportado** — y si UNA métrica de la lista no aplica, Meta rechaza la llamada entera con
#100, lo que dejaría a todos los Reels sin vistas. Por eso `fetchMediaInsights` reintenta con la
lista base ante un #100 **que hable de métricas** (Meta también da #100 a un media borrado, y
reintentar eso gastaba dos llamadas por Reel muerto) y recuerda el fallback el resto de la
invocación. Además, un Reel cuyos insights fallan ya **no se guarda con 0 vistas** de relleno
(`InstagramOverview.insightsFailed`): el panel lo pinta, la ingesta lo salta. `get_video_stats` devuelve `retention` (alcance, vistas por cuenta
alcanzada y segundos medios de reproducción): la única señal de retención de una API oficial.

**Comentarios de Instagram (dic 2026):** tabla `ra_video_comments` (upsert por id del
comentario, NO snapshots) que llena `ingestion/comments.ts`: una llamada por Reel publicado en
los últimos 14 días (50 comentarios top-level, los más recientes). Corre SOLO con
`/api/cron/ingest?comments=instagram`, que pide la Action de las 20:00 — lejos de las ~155
llamadas de las 08:00, porque el rate limit de IG es por hora rodante. **Trampa del permiso**:
sin `instagram_business_manage_comments` Meta responde `data: []`, no un error; la captura lo
detecta contrastando contra el `comments_count` de cada Reel (`permissionLikelyMissing`, puro
en `modules/comments/text.ts`). Otra trampa: tras regenerar el token, cambiar la env var
`INSTAGRAM_ACCESS_TOKEN` no hace nada (solo siembra la conexión la primera vez); el token nuevo
se instala con `scripts/set-instagram-token.ts`. Pasos en `docs/permisos-instagram.md`. Si fallan TODAS
las llamadas (token muerto, o Meta respondiendo el permiso con error) la captura da `ok: false`;
la ruta rechaza `comments=instagram` junto con la ingesta de IG (juntas pasan del rate limit), y la
Action imprime solo estados y conteos (logs públicos). MCP
`search_comments`: filtro por texto y conteo de menciones por término (`terms`, p. ej. la lista
de campeones), ignorando mayúsculas, acentos y apóstrofes. TikTok fuera: sin API de comentarios.

**Import de TikTok Studio (dic 2026):** `scripts/import-studio.ts` (local, bun; `.zip`/`.xlsx`/
`.csv`, dry-run por defecto, `--write`) guarda las descargas en `ra_studio_daily` (vistas
oficiales, visitas al perfil, público nuevo/recurrente, seguidores; llave `(account_id, day)`),
`ra_studio_follower_activity` (`(account_id, day, hour)`) y `ra_studio_demographics`. `exceljs` y
`jszip` son **devDependencies** solo del script: nunca entran al bundle. **El formato NO está
confirmado con archivos reales**: `modules/studio/parse.ts` (puro y testeado) reconoce cada
columna por alias en inglés y español, decide el tipo por encabezados + nombre de archivo, y si
no encaja **falla listando los encabezados que encontró** (con el primer archivo real se
completan los alias). Dos trampas cubiertas: Studio omite el año ("November 30" → el año que deja
la fecha en o antes de la descarga) y "Active followers" no debe caer en "Followers" (match exacto
de alias). Cada tipo de descarga hace upsert SOLO de sus columnas (y solo de las celdas con número, agrupando
por conjunto de columnas: PostgREST rellena con NULL lo que falte en un lote), así Overview no
borra lo que dejó Viewers ese día ni un "--" pisa un valor. El import es **todo o nada**: si un
archivo no se reconoce, no escribe ninguno. Otras trampas que cazó el QA de dic 2026: el orden
DD/MM vs MM/DD se decide por COLUMNA (por celda, "05/11" salía 11 de mayo junto a un "25/11"
correcto), "0.125" es una fracción, una fila "Total" no es un país, y si el nombre del archivo
sugiere un tipo cuyas columnas no están, falla en vez de elegir otro. Lectura: `/growth` gana "Cuándo está conectada tu audiencia"
(`growth/audience-activity.tsx`, no se pinta sin datos), y el MCP `get_audience_activity` y
`get_studio_daily` (vistas oficiales junto al estimado por snapshots, `snapshotVsStudio`). **Lo que
falta a propósito**: usar Studio como verdad DENTRO del Overview/timeline (reemplazar los días con
fila de Studio). Se deja para cuando haya datos reales que validen el mapeo: meterlo sin datos
habría tocado las formas cacheadas del Overview a ciegas. Guía en `docs/importar-studio.md`.

**"Mejor día / mejor hora" = rendimiento histórico, NO audiencia conectada:** `bestBucket`
(`insights.ts`) elige por **MEDIANA** de vistas y exige `BEST_BUCKET_MIN` (3) videos; con
promedio, un solo viral se llevaba la franja y de ahí salía el célebre "domingo 1:00". `Bucket`
lleva ahora `medianViews` además de `avgViews`. La zona horaria ya era correcta
(`CREATOR_TIMEZONE`): el defecto era la métrica, no la zona. Las etiquetas de la UI dicen
**"(histórico)"** en `/growth`, `/tiktok` e `/instagram`, y en el MCP `bestSlot` pasó a llamarse
`bestPublishSlotByHistory` con su `n` y una nota. Lo que la pregunta de verdad pide —cuándo está
conectada la audiencia— solo lo da el **FollowerActivity de TikTok Studio** (ninguna API oficial
lo expone): ver "Import de TikTok Studio".

**Widget de iPhone (dic 2026, `/api/public/widget` + `public/widget/`):** el widget de Claude vive
en el teléfono; la app solo le da datos y fotos. El endpoint es **público a propósito** (nombre y
seguidores de cada canal, ya públicos en TikTok; el código de un widget no debe llevar claves): no
agregar ahí nada que no sea público. `widget-shape.ts` (puro, testeado) arma por canal 15 lecturas
diarias de `seguidores` con `dailyFollowerReadings` (la misma regla de las 08:00 que los deltas) y 14
de `vistas` GANADAS por día (`buildTimeline`; la última es la del día anterior a `fecha`, así que
`vistas[i]` y `seguidores[i+1] - seguidores[i]` son el mismo día), y el widget calcula metas y
porcentajes en el teléfono. **Presupuesto**: el widget corta a los 10 s, así que las vistas leen solo
los snapshots de la ventana. Los canales son una **lista cerrada** (`WIDGET_CHANNELS`): una
cuenta nueva no aparece sola, y además necesita sus 6 fotos (`<id>-{fondo,chica,vidrio,aro,cara}.jpg`
y `<id>-busto.png`; el desenfoque y el desvanecido van dentro de la imagen porque un widget no puede
dibujarlos). La forma del JSON y los nombres de las fotos son **contrato** con el widget ya instalado.
El prompt con su código está en `docs/widget/prompt-widget.md`.

**Deltas de vistas — el tramo publicación → 1.ª captura cuenta (dic 2026, leer antes de
tocar cualquier suma de "ganadas"):** `buildTimeline` (`modules/analytics/timeline.ts`) es el
**único** primitivo de deltas del proyecto. Hasta dic 2026 había TRES bucles independientes
(`buildTimeline`, `gainedByMonth` en `insights.ts` y uno inline en `comparePlatforms`) y los
tres arrancaban en el **segundo** snapshot de cada video, así que las vistas que un video juntó
entre publicarse y su primera foto solo se usaban como sustraendo y no entraban en ningún
periodo: **la suma por día daba ~46 % de lo real** (cruzado contra descargas de TikTok Studio) y
un video con una sola foto aportaba cero. En @axelsine13 eran 3.07 M de 5.68 M vistas.
- Ahora el **tramo 0** se atribuye al periodo de la **publicación** (misma regla de inicio de
  ventana que el resto; si el reloj de la plataforma deja la publicación DESPUÉS de la foto, cae
  en el bucket de la foto, nunca en el futuro). Con eso los meses jul–nov 2026 pasaron del
  51-70 % al **91-105 %** de lo que reporta TikTok Studio; el resto se explica por el tope de
  400 videos/cuenta y los borrados o pasados a privado.
- `readSnapshotSeries` (`history.ts`) devuelve `VideoCalendarSeries[]` = `{ videoId,
  publishedAt, points }`: la serie viaja **pareada** con su publicación. Antes seleccionaba solo
  `id` de `ra_videos` y terminaba en `[...byVideo.values()]`, así que el dato no estaba sin usar,
  **no estaba presente** — por eso el arreglo cambió la forma del dato y no solo el `i = 1`.
- `gainedByMonth` + `MonthGained` se mudaron de `insights.ts` a `timeline.ts` y se derivan de
  `buildTimeline`. Eso **unificó la atribución**: `gainedByMonth` usaba el mes donde TERMINA la
  ventana, así que el Overview y `/growth` salían corridos una ventana entre sí.
- Cada bucket lleva `viewsGainedEstimated` (la parte que viene del tramo 0): vistas reales, pero
  sin observación de en qué día cayeron. La UI lo dice en vez de fingir precisión (nota en la
  card de momentum de `/growth`; `viewsGainedEstimated` y `estimated` en el MCP).
- **Invariante que faltaba y que hay que mantener** (`timeline.test.ts`): la suma de
  `viewsGained` de todos los buckets == la suma del último snapshot de cada video. Es lo que
  habría cazado el bug; con los datos reales cuadra exacto en las 5 cuentas.
- Efecto de borde: el catálogo ahora reparte vistas hasta 2022 (el mes en que de verdad se
  ganaron), así que la gráfica de momentum de `/growth` se acota a `MOMENTUM_MONTHS` (12) y lo
  dice.

**Overview (`/`, cross-platform por periodo, lee de Supabase):** ya NO lee TikTok en vivo. Usa
`readOverviewSummary` (`modules/analytics/overview.ts`) sobre ambas plataformas. Selector de periodo
**Semana/Mes** + navegación ◀▶ (`src/components/dashboard/period-nav.tsx`, solo query params
`?period=&anchor=`, sin JS de cliente). El modelo de periodo vive en `modules/analytics/period.ts`
(puro, testeado: `resolvePeriod` semana/mes + sub-buckets día/semana + `sumOverPeriod`, sin navegar
al futuro). KPIs del periodo — **Videos publicados** (conteo) + **Vistas/Likes/Comentarios ganados**
(deltas vía `buildTimeline`) — combinados y con split TikTok/Instagram, + seguidores ganados. Barras
de vistas apiladas por plataforma (por día en semana, por semana en mes), tipos de contenido
publicados con link a `/content` y, en "Todas las cuentas", el desglose por cuenta.

**Tipos de contenido (derivados al leer, NO persistidos):** el creador etiqueta cada video con un
hashtag identificador. Tipos actuales: **`dui`**, **`news`**, **`duiyhal`**, **`audioviral`**,
**`mundial2026`**, **`cumpleaneros`** (canónico vigente `#cumplelolero`; las grafías viejas
`cumpleañeros/cumpleaños/cumpleanos` son alias), **`soloqchallenge2026`** (tipo de EVENTO, con
fecha de fin ~mediados de ago 2026), **`debatelolero`** (cierre del formato
concepto → explicación → debate), **`worlds2026`** (EVENTO, sep 2026), **`lorelol`** y
**`relatolero`** (formatos de sep 2026). Los tipos de evento van ANTES que los de formato en la
precedencia: si un video cubre el evento, esa es su identidad aunque además sea narración. Cada tipo puede matchear **varios hashtags (alias)**:
`ContentTypeDef.tags[]` (el primero es el canónico) — p. ej. `mundial2026` cuenta tanto `#mundial`
como `#mundial2026`. Supabase guarda solo datos crudos; el tipo se deriva del `hashtags[]` ya
guardado con `classifyContentType` (`src/core/lib/content-type.ts`, precedencia
`duiyhal > soloqchallenge2026 > worlds2026 > dui > news > mundial2026 > debatelolero > lorelol > relatolero > cumpleaneros > audioviral`). Cambiar reglas, sumar un tipo o
un alias = editar ese diccionario, sin migración. Los tags reservados (todos los alias) se excluyen
del ranking de hashtags temáticos (`topHashtags(rows, n, RESERVED_TAGS)`). `#humor` es el más usado
(~294 videos) pero se trata como **temático**, no como tipo, por decisión del creador.

**Vista Contenido (`/content`, implementada):** catálogo dividido por tipo. Resumen = una card
por tipo (iterando `groupByContentType`, dinámico — tipos nuevos aparecen solos) y drill-down vía
`?type=<key|unclassified>`: KPIs del grupo (`summarize`) + listado cross-platform con
`VideoListTable` (`src/components/dashboard/video-list-table.tsx`, cada fila enlaza a
`/video/{platform}/{id}`; badge con acento por plataforma). Se acota con el selector de cuenta
global. La tabla "Rendimiento por tipo" de /growth enlaza al drill-down (`contentHref`).

> Límite aceptado (IG y TikTok): el cron refresca los Reels de los últimos 30 días (hasta
> `RECENT_MAX_REELS` = 100 en `ingestion/capture.ts`, más la rotación de 50) — el panel en vivo
> muestra hasta `DASHBOARD_MAX_REELS` = 90 (`instagram/read.ts`) — y 400 videos de TikTok por
> cuenta (20 páginas × 20). La **curva** de lo más viejo se congela, pero sigue sumando en los totales con su último
> snapshot (ver `ra_video_latest_snapshot` en "Vista de Crecimiento").

**Agent-ready (isitagentready.com, implementado):** endpoints públicos de descubrimiento para
agentes/crawlers, todos fuera del proxy (extensiones y `.well-known` ya excluidos del matcher) y
con `APP_URL` como base:
- `robots.txt` (route handler, no la convención tipada: lleva líneas `Content-Signal`) con
  reglas explícitas para crawlers IA. **Política del creador: `search=yes, ai-input=yes,
  ai-train=no`.** `sitemap.ts` lista `/landing` y `/en/landing` (con hreflang).
- Headers `Link` (RFC 8288) en `/`, `/landing` y `/en/landing` vía `next.config.ts`, y
  **Markdown para agentes**: `/landing` (y `/en/landing`) con `Accept: text/markdown`
  reescriben a `/landing.md` (rewrites `beforeFiles` con condición `has`). **`landing.md` es
  contenido curado (pasos/features salen de `content.ts`, en ambos idiomas): al cambiar la
  landing de fondo, revisarlo también.**
- `/.well-known/`: `api-catalog` (RFC 9727), `mcp/server-card.json` (SEP-1649, draft),
  `ai-catalog.json` (ARD — cada entrada usa `identifier` con su URN `urn:air:…`, NO `id`),
  `agent-card.json` (A2A — redactado honesto: somos un servicio de datos vía MCP, sin endpoint
  JSON-RPC A2A; publica `url`+`preferredTransport` **y** `supportedInterfaces`, que declaran lo
  mismo para clientes de dos épocas del spec), `agent-skills/index.json` + su `SKILL.md` (el
  sha256 se calcula del mismo módulo: `modules/mcp/discovery.ts`, que centraliza también el
  resumen del producto). `/auth.md` (workos/auth.md) + bloque `agent_auth` en el AS metadata.
- **La superficie de auth para agentes va en INGLÉS** (decisión del creador: es el idioma del
  ecosistema que la consume) — `auth.md`, cuyo H1 debe ser literalmente `# Auth.md — …` porque
  los validadores lo buscan como heading, y las descripciones de scope del agent card. La
  pantalla de consentimiento sigue en español: la ve el creador, no un agente.
- El **Protected Resource Metadata** (RFC 9728, `oauth-protected-resource/[[...path]]`) se
  redacta a mano en vez de usar `protectedResourceHandler` de mcp-handler: ese helper solo emite
  `resource` y `authorization_servers`, y sin `scopes_supported` el agente no sabe qué scope
  pedir. Si se toca, `resource` y `authorization_servers` deben conservar su valor exacto (los
  clientes ya autorizados dependen de ellos).
- WebMCP: `src/components/landing/web-mcp.tsx` (client, feature-detect de
  `navigator.modelContext`; no-op donde no existe) con 3 tools simples.
- **No cubiertos por hosting en Vercel:** DNS-AID (requiere zona DNS propia + DNSSEC para
  publicar los SVCB/HTTPS `_index._agents.…`; `*.vercel.app` no lo permite — solo se
  desbloquea comprando dominio propio, y eso arrastra migrar `APP_URL`, que es el issuer OAuth
  y la identidad de los conectores MCP ya autorizados) y Web Bot Auth (firmas a nivel CDN).

## Stack

| Capa | Tecnología |
|------|-----------|
| Framework | **Next.js 16** (App Router, Server Components) |
| Lenguaje | **TypeScript** (strict) |
| Estilos | **Tailwind CSS** |
| UI | **shadcn/ui** sobre **Base UI** (`@base-ui/react`) + Tailwind |
| Backend / DB | **Supabase** (Postgres, Auth, RLS, Edge Functions) |
| Gestor de paquetes | **bun** (usar `bun`, NO npm/pnpm/yarn) |

## Comandos

```bash
bun install                 # instalar dependencias
bun dev                     # servidor de desarrollo
bun run build               # build de producción
bun run lint                # lint
bunx shadcn@latest add <c>  # agregar un componente de shadcn
# Tipos de Supabase (regenerar tras cada migración de esquema):
bunx supabase gen types typescript --project-id <id> > src/core/supabase/database.types.ts
```

> Regla: **siempre usar `bun` / `bunx`**. No introducir `package-lock.json` ni
> `pnpm-lock.yaml`; el lockfile del proyecto es `bun.lock`.

## Identidad visual — "Acid Grid" (bento monocromo con acento ácido)

Dashboard bento: casi-blanco frío, tinta casi-negra y **un solo color**, el lima ácido.
Importado de un diseño de Claude Design (`Dashboard Rediseño`). Sustituye por completo a
la identidad anterior "Ledger" (papel cálido + teal + serif Spectral). Soporta **tema claro
y oscuro** con toggle.

### Contrato de estilo (la constitución; los PRs se revisan contra esto)

- **Dirección**: bento monocromo. Cards blancas de esquinas muy redondeadas flotando sobre
  un lienzo casi-blanco con grano de papel. La jerarquía la hacen el TAMAÑO y el PESO, no
  el color.
- **El lima es superficie, no texto (regla central)**: `--primary` (`#d9f24a`) se usa como
  **fondo** con tinta encima (`text-primary-foreground`). **Nunca** lima sobre blanco:
  no cumple AA. Marca lo destacado — el KPI hero, el segmento vivo de una gráfica, el tile
  del brand, el borde del avatar.
- **La CTA primaria es tinta**: el `Button` variante `default` es `bg-foreground
  text-background` (se invierte en oscuro). Pintar un CTA de lima es un error de sistema.
- **Jerarquía por tono (regla de rejilla)**: una rejilla de KPIs **nunca** va toda del
  mismo tono. La métrica principal se destaca en `accent` (lima) o `dark`; el resto queda
  en `plain`. Se implementa con `StatCard` (`src/components/dashboard/stat-card.tsx`,
  prop `tone: "plain" | "accent" | "dark"`), que ya resuelve el semitono y los colores de
  texto sobre fondo de color. **No dupliques cards de métrica a mano**: si necesitas una,
  usa `StatCard`.
- **Forma**: cards con `rounded-lg` (= `--radius`, 22px) y **solo sombra, sin borde**.
  Todo control (botón, chip, filtro, barra de gráfica) es **píldora** (`rounded-full`).
  Los tiles de icono son cuadrados de 26px con `rounded-[9px]`; los del rail, 38px con
  `rounded-[14px]`.
- **Tipografía**: **Space Grotesk** para todo — UI y titulares (`--font-sans`, y
  `--font-display`/`--font-heading` apuntan a la misma familia). **JetBrains Mono**
  (`--font-mono`) para unidades, porcentajes, ejes y cifras tabulares. Los números
  protagonistas van en grotesca con `font-medium` y `tracking-[-0.03em]`; los titulares con
  `tracking-[-0.025em]`. **Nada de serif.**
- **Texturas**: `.bg-grain` (ruido fractal, el lienzo de la app), `.bg-halftone` (retícula
  de puntos para cards de acento y oscuras) y `.bg-hatch` (rayado diagonal para
  placeholders 9:16 y avatares). Se aplican por clase, nunca inline.
- **Navegación**: **rail flotante** oscuro y redondeado (`rounded-[26px]`) con dos estados —
  **colapsado** (62px, icon-only, el canon del canvas y el default) y **expandido** (218px,
  filas con etiqueta). El toggle vive al pie del rail (chevron, decisión del creador) y la
  preferencia persiste en localStorage (`rail-collapsed`, external store sin flash de
  hidratación). En móvil se degrada a barra + drawer con etiquetas.
- **Plataformas**: el sistema es monocromo, así que TikTok/Instagram se distinguen por el
  contraste propio (tinta vs. lima), no por colores de marca. `--platform-tiktok` /
  `--platform-instagram` existen para eso y SOLO se usan en contextos comparativos.
- **Oscuro — separación por luz, no por sombra**: en oscuro card vs fondo ronda 1.2:1 y
  la sombra negra no separa; el límite lo dibuja un **anillo luminoso** de 1px (~7% de
  blanco, primera capa de `--elev-card/lift/rail`). Las superficies `bg-foreground` se
  **invierten a crema** en oscuro: sobre ellas el lima como TEXTO deja de leerse — usa un
  chip lima (`bg-primary text-primary-foreground`) o el swap `dark:text-primary-foreground`
  / `dark:bg-background` (ver login y la gráfica del Overview).
- **Contraste como test**: `src/app/theme-contrast.test.ts` parsea los tokens y falla si
  un par texto/fondo baja de AA (4.5:1) en cualquiera de los dos temas, o si el anillo
  luminoso desaparece de las elevaciones oscuras. Cambiar la paleta = pasar ese test.
- **Restricción**: 1 CTA primaria por vista; contraste AA en ambos temas; movimiento
  150–300 ms con significado y `prefers-reduced-motion` siempre; sin emojis como iconos
  (Lucide/AnimateIcons outline).

- **Tokens** en `src/app/globals.css`: `:root` = **claro** (fondo `#f1f1ee`, card `#ffffff`,
  tinta `#111211`), `.dark` = **oscuro** (fondo `#111211`, card `#1a1b19`, texto `#f4f4f1`).
  **Lima** `#d9f24a` en ambos temas. Tenue `#54564f` / `#a8a99f`; borde `#e8e9e3` /
  `#2b2c29`. `--success` es el propio acento (los positivos no son verdes);
  `--destructive` = rojo ladrillo. Charts `--chart-1..5` = escala tinta→lima→grises.
  El `--sidebar` es **oscuro también en tema claro** (el rail siempre contrasta).
- **Tema** vía `next-themes` (`src/components/theme-provider.tsx`, `attribute="class"`,
  **solo claro/oscuro**: `defaultTheme="light"` + `enableSystem={false}`, sin opción
  "system"); `<html>` lleva `suppressHydrationWarning`. El toggle vive en el rail
  (`src/components/dashboard/theme-toggle.tsx`, variantes `row` / `icon` / `rail`) y
  **alterna solo claro ↔ oscuro** (usa `resolvedTheme`). Anima un **circular reveal**
  (View Transitions API + `flushSync`, 300 ms) y degrada a cambio instantáneo sin soporte
  o con `prefers-reduced-motion`.
- **Nota**: `lucide-react` v1 **ya no trae iconos de marca**; el de Instagram se importa de
  `@animateicons/react/lucide`.
- Usar siempre **tokens semánticos** (`bg-primary`, `bg-card`, `text-muted-foreground`,
  `text-destructive`, `border`, `bg-foreground`...) nunca hex crudo ni colores de Tailwind
  con número (`green-500`); así el componente se adapta a claro/oscuro solo.

## Arquitectura

Estilo **modular / puertos y adaptadores (ports & adapters)**. Cada plataforma es un
**módulo aislado** que implementa un **contrato común**, de modo que la capa de analítica
y la UI no dependen de los detalles de cada API.

```
Plataforma (TikTok / Instagram)
        │  adapter implementa PlatformProvider
        ▼
  Normalización (mappers → modelo de dominio único)
        ▼
  Persistencia (Supabase: snapshots con timestamp)
        ▼
  Capa de lectura / analítica (agrega, compara en el tiempo)
        ▼
  UI (dashboard, App Router)
```

### Contrato común de plataforma

Todos los módulos exponen el mismo puerto. Agregar una plataforma nueva = crear un módulo
que implemente esta interfaz, sin tocar el core:

```ts
type Platform = "tiktok" | "instagram";

interface PlatformProvider {
  readonly platform: Platform;
  getAccountStats(conn: Connection): Promise<AccountStats>;   // seguidores, views, likes
  listVideos(conn: Connection, cursor?: string): Promise<VideoPage>;
  getVideoMetrics(conn: Connection, externalIds: string[]): Promise<VideoMetrics[]>;
}
```

Los adapters devuelven **modelo de dominio normalizado**, nunca la forma cruda de la API.
La forma cruda se convierte en `mappers/`.

### Estructura de carpetas (objetivo)

```
src/
  app/                      # App Router: rutas finas, sin lógica de negocio
    (dashboard)/            #   pantallas del dashboard
    api/                    #   route handlers (webhooks, jobs de ingesta)
    layout.tsx
  modules/                  # dominios de negocio, aislados entre sí
    tiktok/
      api/                  #   llamadas HTTP a TikTok Display API
      mappers/              #   raw API -> modelo de dominio
      provider.ts           #   implementa PlatformProvider
      types.ts
    instagram/
      api/                  #   llamadas a Instagram Graph API
      mappers/
      provider.ts
      types.ts
    accounts/               # gestión de conexiones OAuth / cuentas
    analytics/              # agregación cross-platform y cálculo de crecimiento
  core/                     # infraestructura compartida (sin lógica de dominio)
    supabase/               #   clients: server.ts, browser.ts, admin.ts + database.types.ts
    domain/                 #   modelos normalizados y el contrato PlatformProvider
    config/                 #   env vars validadas
    lib/                    #   utilidades (parseo de hashtags, fechas, etc.)
  components/
    ui/                     # componentes de shadcn
```

**Reglas de dependencia:**
- `modules/*` puede importar de `core/`, nunca de otro `modules/*` hermano.
- `app/` orquesta módulos pero no contiene lógica de negocio.
- Cross-platform vive en `modules/analytics`, que consume el modelo normalizado, no adapters concretos.

## Modelo de datos (Supabase / Postgres) — CREADO (prefijo `ra_`)

> Ya aplicado en el proyecto `Axl-Projects`. Los tipos en `src/core/domain/models.ts` son la
> fuente de verdad; el esquema los refleja. Todas las tablas llevan prefijo `ra_` (Postgres:
> snake_case, sin guiones ni mayúsculas). Enums: `ra_platform` = `'tiktok' | 'instagram'`
> y `ra_oauth_token_kind` (access/refresh). Las tablas no-`ra_oauth_*` son la analítica; las
> `ra_oauth_*` son el authorization server del MCP (ver "Auth del MCP").

Snapshots inmutables con timestamp; el histórico se construye acumulando filas.

| Tabla | Propósito | Campos clave |
|-------|-----------|--------------|
| `ra_social_accounts` | cuentas del creador (varias por plataforma, una principal) | `platform`, `external_id`, `handle`, `is_primary` |
| `ra_connections` | tokens OAuth (sensible, solo service role) | `account_id`, `access_token`, `refresh_token`, `expires_at` |
| `ra_account_snapshots` | métricas de cuenta en el tiempo | `account_id`, `captured_at`, `followers`, `total_views`, `total_likes` |
| `ra_videos` | un video por plataforma | `account_id`, `platform`, `external_id`, `caption`, `hashtags text[]`, `published_at`, `url`, `duration_s` |
| `ra_video_snapshots` | métricas de video en el tiempo | `video_id`, `captured_at`, `views`, `likes`, `comments`, `shares`, `saved`, `reach`/`avg_watch_ms`/`total_watch_ms` (solo IG) |
| `ra_video_meta` | ficha editorial del vault (la escribe solo `scripts/import-vault.ts`) | `video_id`, `formato`, `voz`, `experimento`, `matched_by`, `confidence` |
| `ra_video_comments` | comentarios top-level de Reels (upsert, no snapshots) | `external_id`, `video_id`, `text`, `username`, `like_count`, `commented_at` |
| `ra_studio_daily` / `ra_studio_follower_activity` / `ra_studio_demographics` | descargas de TikTok Studio (solo `scripts/import-studio.ts`) | llave `(account_id, day[, hour])`; vistas oficiales, visitas al perfil, público nuevo/recurrente, seguidores activos por hora |
| `ra_oauth_clients` | clientes registrados por DCR en el MCP | `client_id`, `client_name`, `redirect_uris` |
| `ra_oauth_codes` | authorization codes de un solo uso | `code_hash`, `code_challenge`, `expires_at` |
| `ra_oauth_tokens` | access/refresh **hasheados** del MCP | `token_hash`, `kind`, `client_id`, `resource`, `expires_at`, `revoked_at` |

- **Hashtags, horario y día**: no existen como campos de API; se **derivan** al ingerir
  (parseo de `#\w+` desde el caption/description; `published_at` viene del `timestamp` /
  `create_time` de la plataforma).
- **RLS activado** en todas las tablas. `connections` nunca se expone al cliente.
- Regenerar `database.types.ts` tras cada migración.

## Integración de plataformas (referencia de las APIs)

> Ambas integraciones están **funcionando** (ver "Estado actual"). Esta sección queda
> como referencia de qué expone cada API y con qué scopes, que es lo que hay que
> consultar al tocar los adapters.

Ambas requieren: cuenta profesional/creador, app de desarrollador registrada, OAuth y
**App Review** para desbloquear scopes de datos. Los tokens caducan → de eso se encarga
el refresh automático de `modules/accounts/tokens.ts`.

### TikTok — Display API (Login Kit)
- **NO** confundir con Marketing API (ads) ni Research API (académica).
- Cuenta: `GET /v2/user/info/` con scope `user.info.stats` → `follower_count`,
  `following_count`, `likes_count`, `video_count`.
- Videos: `POST /v2/video/list/` con scope `video.list` → `view_count`, `like_count`,
  `comment_count`, `share_count`, `collect_count` (a veces), `create_time`,
  `video_description` (de aquí se parsean hashtags), `share_url`, duración.
- Las métricas son **snapshots puntuales** (no series). El scope `video.list` exige App
  Review y TikTok es estricto (requiere política de privacidad publicada, etc.).

### Instagram — Graph API (Instagram API with Instagram Login)
- Requiere cuenta **Professional** (Business/Creator). Ya no exige Página de Facebook.
- Cuenta: campos `followers_count`, `follows_count`, `media_count`; insights de cuenta vía
  `GET /{ig-user-id}/insights` (`reach`, `views`, `profile_views`, ...).
- Videos (filtrar `media_product_type = REELS`): campos `caption`, `timestamp`,
  `like_count`, `comments_count`, `permalink`; insights vía `GET /{media-id}/insights`
  (`views`, `reach`, `likes`, `comments`, `shares`, `saved`, watch time de Reels).
- Ojo con deprecaciones por versión de Graph API (fijar versión en las llamadas).

### Límites conocidos (no disponibles por API oficial)
- Métrica de **"enviados" (sends/DMs)** por separado: no se expone (IG da `shares` global).
- Demografía de audiencia: parcial/limitada en IG, casi nula en TikTok Display API.

## Convenciones

- TypeScript `strict`. Nada de `any` salvo justificación.
- Validar variables de entorno en `core/config` (fallar en arranque si faltan).
- Server Components por defecto; `"use client"` solo cuando haga falta interactividad.
- No poner secretos en el cliente; toda llamada a APIs de plataforma ocurre en el servidor.
- Commits: en inglés, imperativo, scope por módulo cuando aplique (`tiktok:`, `instagram:`).
