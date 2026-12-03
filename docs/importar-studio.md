# Importar las descargas de TikTok Studio

TikTok Studio da cosas que ninguna API oficial expone: las vistas **oficiales** por día,
visitas al perfil, público nuevo contra el que regresa, seguidores ganados por día,
**seguidores activos por hora** y género/países. `scripts/import-studio.ts` las guarda en
`ra_studio_daily`, `ra_studio_follower_activity` y `ra_studio_demographics`.

> **Estado (3 dic 2026): el parser no se ha probado con archivos reales.** Reconoce las
> columnas por una lista de alias en inglés y español, y si un archivo no encaja **falla
> diciendo qué encabezados encontró** sin escribir nada. La primera vez que lo corras,
> si algún archivo sale con `✗`, pásame ese mensaje (o el archivo) y agrego los alias en
> `src/modules/studio/parse.ts`.

## Cada lunes

TikTok Studio solo guarda **7 días** de actividad de seguidores, así que el valor está en
importar cada semana (ya las bajas los lunes para las dos cuentas):

1. Baja las descargas de Studio (*Overview*, *Viewers*, *Followers*). *Content* no hace
   falta: esos videos ya llegan por la API, y el script lo omite.
2. Desde la raíz del repo, primero en seco:

   ```powershell
   bun run scripts/import-studio.ts --account @axelsine13 "$HOME\Downloads\<descarga>.zip"
   ```

   Acepta `.zip`, `.xlsx`, `.csv` o una carpeta con ellos. Por cada archivo dice qué tipo
   reconoció, cuántas filas, el rango de fechas y una fila de ejemplo. **Revisa que la
   fila de ejemplo tenga sentido** (fecha correcta, vistas en su columna).
3. Si se ve bien, repite con `--write`.
4. Lo mismo para la secundaria con `--account @axelsine`.

Reimportar es seguro: la llave es (cuenta, día) o (cuenta, día, hora), así que una descarga
que se solapa con la de la semana pasada pisa los mismos días. Una descarga de Overview no
borra lo que dejó Viewers ese día, ni al revés.

## Fechas sin año

Studio suele escribir "November 30" sin año. El script elige el año que deja la fecha en o
antes del día de la descarga (la fecha del archivo). Si importas una descarga vieja cuyo
archivo cambió de fecha, pásala explícita: `--date 2026-12-01`. La demografía también usa
esa fecha, porque es una foto del día en que se bajó.

## Qué se ve con esto

- **`/growth` → "Cuándo está conectada tu audiencia"**: seguidores activos por hora y la
  hora pico de cada cuenta de TikTok, separada de "Mejor hora (histórico)", que mide
  cuándo rindió lo publicado. No aparece hasta que hay datos importados.
- **MCP `get_audience_activity`**: lo mismo, con entre semana y fin de semana por separado.
- **MCP `get_studio_daily`**: por día, las vistas oficiales junto a las que estima Reels
  Analytics (`snapshotVsStudio`), visitas al perfil, `% que regresa` y seguidores por 1.000
  vistas. Es la forma de comprobar el arreglo de los deltas de diciembre contra la fuente.

Las horas de FollowerActivity se guardan como vienen: Studio las muestra en la hora local
de quien descarga (la tuya), y no se convierten.
