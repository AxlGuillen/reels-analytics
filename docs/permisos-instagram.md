# Activar los comentarios de Instagram

La captura de comentarios (`search_comments` en el MCP) ya está programada: corre cada
noche a las 20:00 en la GitHub Action `capture-evening.yml`, sobre los Reels de los
últimos 14 días. Pero **no guarda nada hasta que el token tenga el permiso
`instagram_business_manage_comments`**.

## Cómo saber si falta

Sin el permiso, Meta **no devuelve un error**: devuelve `data: []`. Por eso la captura
compara contra el `comments_count` de cada Reel, y si todos los que dicen tener
comentarios vuelven vacíos, la respuesta de la Action lo marca así:

```json
"comments": { "ok": true, "reels": 16, "comments": 0, "permissionLikelyMissing": true }
```

Eso es lo que responde hoy (3 dic 2026, probado contra un Reel con 165 comentarios).

## Pasos (los haces tú, desde tu cuenta de Meta)

1. **Agrega el permiso a la app.** En [developers.facebook.com](https://developers.facebook.com/apps)
   abre la app de Reels Analytics → el caso de uso de la **API de Instagram (inicio de
   sesión con Instagram)** → permisos. Agrega `instagram_business_manage_comments`.
   Para leer los comentarios de **tu propia cuenta** basta el acceso estándar: **no
   necesitas App Review**, siempre que tu cuenta de Instagram tenga un rol en la app (es
   la que ya está conectada). Meta cambia seguido los nombres del panel; lo que importa
   es que el permiso quede en la lista de la app.

2. **Regenera el token.** En la misma sección, genera un token nuevo para @axelsine13 y
   acepta el permiso nuevo en el diálogo. **Agregar el permiso no actualiza el token que
   ya existe**: el actual se emitió sin él.

3. **Instálalo en la base.** Copia el token y, desde la raíz del repo:

   ```powershell
   Get-Clipboard | bun run scripts/set-instagram-token.ts
   ```

   El script comprueba que el token es de la cuenta principal ya registrada, prueba si
   lee comentarios y lo guarda en `ra_connections`. Lee el token por stdin (no queda en
   el historial) y nunca lo imprime. Debe terminar con `Comentarios: OK (…)`.

   Este paso hace falta porque la app lee el token de `ra_connections` y lo refresca
   ella sola: la env var `INSTAGRAM_ACCESS_TOKEN` solo siembra la conexión la primera
   vez. Cambiar solo la env var no tiene efecto.

4. **Actualiza `INSTAGRAM_ACCESS_TOKEN` en Vercel** con el mismo token. Es el respaldo
   si algún día la fila de `ra_connections` se borra.

5. **Verifica.** En GitHub → Actions → "Captura vespertina" → *Run workflow*. La
   respuesta debe traer `"permissionLikelyMissing": false` y `comments` mayor que 0.

## Qué se guarda y cuánto cuesta

- Solo comentarios **top-level** y los **50 más recientes** de cada Reel por corrida: es
  una llamada por Reel. Con capturas diarias, un Reel de los últimos 14 días que recibe
  menos de 50 comentarios al día queda completo.
- ~16-30 llamadas a las 20:00. El rate limit de Instagram (~200/hora) es por hora
  rodante, así que no compite con las ~155 llamadas de la ingesta de las 08:00.
- Tabla `ra_video_comments`: upsert por id del comentario (el texto no cambia; los
  likes sí se refrescan). No son snapshots.
- TikTok queda fuera: su API oficial no da comentarios.
