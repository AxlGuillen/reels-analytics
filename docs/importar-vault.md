# Importar el vault de Obsidian

El vault es la fuente de verdad de lo que la plataforma **no sabe**: con qué voz
se narró un video, a qué experimento pertenece, qué formato es y para qué cuenta
se escribió el guion. TikTok e Instagram solo devuelven caption, fecha y
métricas.

`scripts/import-vault.ts` lee las fichas (`videos/AAAA-MM/*.md` con
`tipo: video`), las empareja con los videos ya ingeridos y guarda esos campos en
`ra_video_meta`. A partir de ahí el MCP puede comparar por `voz`, `experimento` y
`formato`.

## Configuración (una vez)

En `.env`:

```
VAULT_PATH=C:\ruta\a\tu\vault\creador-de-contenido-axelsine
```

Es la carpeta que **contiene** `videos/`. No se usa en producción: la app
desplegada no tiene acceso al vault.

## Uso

```powershell
bun run scripts/import-vault.ts
```

Es **dry-run por defecto**: imprime el reporte y no escribe nada. Revisa sobre
todo la sección de emparejados por **similitud** — esos son los que pueden estar
mal, y una ficha mal pegada contamina un experimento sin que se note.

```powershell
bun run scripts/import-vault.ts --write
```

Escribe `ra_video_meta` (upsert por video: correr de más es seguro). También
**borra las filas viejas** de las fichas de este vault que ya no apuntan a ese
video —p. ej. un emparejado que corregiste en la ficha—, para que un video ajeno
no se quede con su voz o experimento. Las filas de fichas que ya no existen no se
tocan.

```powershell
bun run scripts/import-vault.ts --write --write-back
```

Además escribe `reels_id: "<id>"` en el frontmatter de las fichas que se
emparejaron **por similitud**, para que la próxima corrida las resuelva exactas.
Una ficha cross-posteada que emparejó por similitud en las dos plataformas recibe
**una sola línea** con los dos ids (`reels_id: "<tiktok>,<instagram>"`).

> Ojo: tras el write-back, un emparejado por similitud **equivocado** queda fijado
> como exacto en la siguiente corrida. Revisa la lista "Emparejados por
> SIMILITUD" antes de usar `--write-back`.
Es la única escritura fuera del repo y por eso va en un flag aparte: toca solo
esas fichas y dice cuántas antes de hacerlo. Las exactas no se tocan (ya traen
su id en `stats.tiktok.id`).

## Cómo empareja

En cascada, de lo seguro a lo dudoso:

1. **`stats.tiktok.id` / `stats.instagram.id`** de la ficha → exacto. Cubre la
   gran mayoría.
   Si la ficha no trae `stats.tiktok.id` pero sí un `url:` de TikTok, el id sale
   de la URL y cuenta igual como exacto (se guarda como `stats_id`).
2. **`reels_id:`** que escribió una corrida anterior (uno o varios ids separados
   por comas).
3. **Similitud**: entre los videos de **esa cuenta** publicados en ±3 días de la
   fecha de la ficha, el que más se parezca de título contra caption (Dice sobre
   palabras y bigramas), con un castigo del 8 % por cada día de distancia.

El castigo por fecha existe por la serie diaria del SoloQ: sus captions
reescriben el título ("¿Cuál fue la mejor? El ace de Vlakynn…" en vez de "Top 5
jugadas del día 16"), así que días vecinos puntúan casi igual y lo único que de
verdad los separa es la fecha.

Si el mejor candidato no le saca al segundo al menos un 10 %, la ficha se marca
**ambigua** y no se escribe: adivinar es peor que no tener el dato. Si hay **un
solo** candidato en la ventana, no hay segundo contra el cual medir, así que solo
se acepta si es del **mismo día** o si se parece de verdad (≥ 0.6): si no, el video
correcto puede no estar capturado y el vecino ganaría por descarte. Las fichas en
estado `descartado` nunca se emparejan por similitud (los demás estados no sirven
de filtro: el `estado` no se actualiza al publicar).

Una ficha cross-posteada produce **dos filas** (TikTok e Instagram son dos videos
distintos con la misma ficha). Si dos fichas se pelean el mismo video, gana la
más fuerte: un id exacto siempre le gana a una similitud, aunque la similitud
sea 1.

## Qué hacer con lo que queda fuera

- **Ambiguas**: revisa las opciones que imprime y, si una es la correcta, pégale
  el id a mano en la ficha (`reels_id: "..."`), o deja que se resuelva sola
  cuando la ficha reciba su `stats`.
- **Sin pareja**: casi siempre son fichas que todavía no tienen video o videos
  publicados hoy que el cron aún no capturó.

## Crear una categoría nueva (p. ej. "guías")

No hace falta tocar código ni etiquetar con un hashtag al publicar: se edita
`formato:` en las fichas y se vuelve a importar. La categoría aparece sola en
`compare_groups groupBy=formato` y en los filtros de `search_videos` /
`get_top_videos`.
