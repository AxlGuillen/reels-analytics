# Segunda captura del día (GitHub Action)

El cron de Vercel captura una vez al día a las **08:00 CDMX**. Con una sola foto
diaria, "vistas a 24 h" no es comparable entre horarios de publicación: un video
de las 12:00 tiene su primera captura ~20 h después y uno de las 19:00 ~13 h
después, así que el estimado de cada uno se interpola desde un punto distinto de
su curva, con un hueco de ~24 h entre fotos.

La Action `.github/workflows/capture-evening.yml` añade una segunda captura a las
**20:00 CDMX**, solo de TikTok. Con fotos a 08:00 y 20:00 el hueco baja a 12 h.

## Por qué una Action y no un tercer cron de Vercel

El plan Hobby permite **2 crons** en `vercel.json` y los dos están ocupados
(ingesta diaria y digest de los lunes). Ese límite es de crons **declarados**, no
de peticiones entrantes: una llamada HTTP desde fuera añade la captura sin
consumir un slot. Y corre en la nube, no en la máquina del creador — una tarea
programada local se cae justo cuando nadie se da cuenta.

**Solo TikTok** a propósito: son ~10 llamadas por cuenta y ~10 s, así que no toca
el presupuesto de ~155 llamadas/hora de Instagram (1 por Reel) ni se acerca a los
60 s de `maxDuration`. El cron de las 08:00 sigue capturando ambas plataformas.

## Configuración (una vez)

En **Settings** del repo en GitHub:

1. **Secrets and variables → Actions → Variables → New repository variable**
   - Nombre: `APP_URL`
   - Valor: la URL del deploy (sin barra final), p. ej. `https://reels-analytics.vercel.app`
2. **Secrets and variables → Actions → Secrets → New repository secret**
   - Nombre: `CRON_SECRET`
   - Valor: el **mismo** que la env var `CRON_SECRET` en Vercel

Sin alguno de los dos, la Action falla con un mensaje claro en vez de llamar a
ciegas.

## Probarla a mano

En **Actions → Captura vespertina (TikTok) → Run workflow**. La corrida imprime
el cuerpo de la respuesta: `platforms`, el resumen por cuenta (`accounts`) y los
`failures`. No imprime tokens.

Equivalente desde la terminal:

```powershell
$headers = @{ Authorization = "Bearer $env:CRON_SECRET" }
Invoke-RestMethod -Uri "$env:APP_URL/api/cron/ingest?platform=tiktok" -Headers $headers
```

## Qué esperar

- Los schedules de GitHub pueden retrasarse 5-15 min. Da igual para dos capturas
  separadas 12 h.
- Capturar de más es seguro: los deltas de video se atribuyen a la ventana donde
  **inician** y los snapshots son inserts inmutables sin constraint por día (ver
  "Captura manual" en `CLAUDE.md`).
- Los snapshots extra duplican el ritmo de crecimiento de `ra_video_snapshots`
  para TikTok (~190 filas/día más). Sigue siendo del orden de MB al año.
