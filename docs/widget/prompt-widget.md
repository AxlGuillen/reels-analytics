Hazme un widget para la pantalla de inicio de mi iPhone. Se llama "Mis canales".

El diseño ya está decidido y probado. Usa el código de abajo tal cual como widget.js. No lo rediseñes, no cambies medidas, colores, textos ni fotos, y no agregues botones, iconos ni títulos.

## Qué muestra

- **Grande:** la semana. Una frase dice qué canal trajo más seguidores nuevos, con su foto a la derecha. Abajo van siete barras, una por día, y la lista de los cuatro canales.
- **Mediano:** el reparto. La foto de un canal al centro de un aro, y una tabla con su parte del total y su parte de los seguidores nuevos. Abre con el canal que más creció. Al tocar la foto pasa al siguiente.
- **Chico:** se elige en Editar widget.
  - **Meta:** foto del canal, días que faltan para la siguiente meta y diez puntos de avance. Abre con el canal que más creció. Al tocar el vidrio pasa al siguiente.
  - **Semana:** seguidores nuevos en 7 días, cambio contra los 7 días anteriores y una línea de 14 días.
- **Extra grande:** la semana arriba y el reparto abajo.

## Datos y fotos

- Los datos cambian una vez al día, cerca de las 8:30 de la mañana, hora de Ciudad de México. Deja `refreshMinutes: 180`: el iPhone pregunta varias veces para no perderse la actualización, pero lo que se ve cambia una vez al día.
- Las dos direcciones están en las primeras dos líneas del código. No piden clave.
- Los datos llegan así, con 15 lecturas diarias por canal, de la más vieja a la más nueva:
  `{"fecha":"2026-12-30","canales":[{"id":"lol","nombre":"LoL","seguidores":[16886, ... ,20219]}]}`
- Las fotos ya vienen recortadas. El vidrio borroso y el desvanecido están dentro de las imágenes, porque un widget no puede hacer esos efectos. No los sustituyas por colores sólidos ni degradados.
- Son personajes míos y tengo derecho a usarlos.

## Al revisarlo

- Baja una vez los datos para probar, y pon el dominio de las dos direcciones en `hosts`.
- En `updates` pon una fila: `{"kind":"poll","origin":"asked","words":"una vez al día","minutes":180}`.
- El revisor puede sugerir que el tamaño chico muestre a los cuatro canales en una lista. Es a propósito: ahí la foto dice qué canal es y al tocar salen los demás. Déjalo así.
- Si algo marca un error que impida guardarlo, corrige solo eso con el cambio más chico posible y dime qué cambiaste.
- No agregues versión para pantalla de bloqueo ni para el Centro de control.

## widget.js

```js
const DATOS = "https://reels-analytics.vercel.app/api/public/widget";
const FOTOS = "https://reels-analytics.vercel.app/widget/";
const TINTA = { light: "#0C0C10", dark: "#FFFFFF" };
const SUAVE = { light: "#26262ED9", dark: "#FFFFFFC9" };
const VIDRIO = { light: "#FFFFFFA6", dark: "#17171F73" };
const BORDE = { light: "#FFFFFFB8", dark: "#FFFFFF38" };
const APAGADA = { light: "#0C0C1057", dark: "#FFFFFF57" };
const COLOR = {
  lol: { light: "#5A2BE2", dark: "#B99CFF" },
  anime: { light: "#0C0C10", dark: "#FFFFFF" },
  guias: { light: "#08703E", dark: "#6BE5A2" },
  valo: { light: "#C01D2C", dark: "#FF8A84" },
};
const settingsOf = ctx => ctx.settings ?? Object.fromEntries(Object.entries(widget.settings).map(([key, s]) => [key, s.default]));
const suma = a => a.reduce((x, y) => x + y, 0);
const miles = n => String(Math.round(n)).replace(/\B(?=(\d{3})+$)/g, ",");
const pct = n => (n > 0 && n < 1 ? "<1%" : Math.round(n) + "%");
const cambio = (a, b) => (b > 0 ? (a >= b ? "↑" : "↓") + Math.abs(Math.round((a / b - 1) * 100)) + "%" : "");
const foto = (canal, parte, p = {}) => Image(FOTOS + canal + "-" + parte, { mode: "fill", media: true, ...p });
// Pone un nodo en x, y desde la esquina de arriba a la izquierda
const en = (x, y, nodo) => VStack({ align: "leading", spacing: 0, padding: { leading: x, top: y }, maxWidth: "infinity", maxHeight: "infinity", frameAlign: "topLeading" }, nodo);

// Parte de los seguidores nuevos que trajo un canal, de 0 a 1
const parte = (c, d) => (d.semana > 0 ? Math.min(1, Math.max(0, c.semana / d.semana)) : 0);

function calcula(ctx) {
  const c = ctx.state.canales.map(k => {
    const f = k.seguidores, hoy = f.at(-1), semana = hoy - f.at(-8), antes = f.at(-8) - f.at(-15);
    const paso = hoy >= 10000 ? 5000 : 1000, meta = (Math.floor(hoy / paso) + 1) * paso;
    const dias = semana > 0 ? Math.ceil((meta - hoy) / (semana / 7)) : null;
    return { ...k, hoy, semana, antes, meta, dias, avance: Math.floor((hoy - (meta - paso)) / paso * 10) };
  });
  const porDia = c[0].seguidores.slice(1).map((_, i) => suma(c.map(k => k.seguidores[i + 1] - k.seguidores[i])));
  const orden = [...c].sort((a, b) => b.semana - a.semana);
  const i = (c.indexOf(orden[0]) + (ctx.state.toque ?? 0)) % c.length;
  return { c, porDia, orden, elegido: c[i], total: suma(c.map(k => k.hoy)), semana: suma(c.map(k => k.semana)), antes: suma(c.map(k => k.antes)) };
}

// Barra de la semana: el último día completo es el de ayer
function letras(ctx) {
  const d = new Date(ctx.state.fecha + "T12:00:00Z");
  return Array.from({ length: 7 }, (_, i) => "DLMMJVS"[(d.getUTCDay() + i) % 7]);
}

function meta(ctx, d) {
  const k = d.elegido, W = ctx.width, H = ctx.height, ancho = W - 16;
  const dias = k.dias === null ? "Sin ritmo" : k.dias > 99 ? "+3 meses" : k.dias === 1 ? "1 día" : k.dias + " días";
  return ZStack({ align: "topLeading", width: W, height: H },
      foto(k.id, "chica.jpg", { width: W, height: H, label: k.nombre }),
      en(8, H - 62, ZStack({ width: ancho, height: 54, cornerRadius: 21, border: { color: BORDE, width: 0.7 } },
        foto(k.id, "vidrio.jpg", { width: ancho, height: 54 }),
        Rectangle({ fill: VIDRIO, width: ancho, height: 54 }),
        VStack({ spacing: 9, width: ancho - 24 },
          HStack({ align: "baseline", spacing: 6 },
            Text(dias, { font: 14, weight: "semibold", lineLimit: 1, maxWidth: "infinity", frameAlign: "leading" }),
            Text("a " + k.meta / 1000 + " mil", { font: 12, color: SUAVE, lineLimit: 1 })),
          HStack({ spacing: 0 }, ...Array.from({ length: 10 }, (_, i) => [
            i ? Spacer({ minLength: 0 }) : null,
            Circle({ fill: COLOR[k.id], opacity: i < k.avance ? 1 : 0.28, width: 8.5, height: 8.5 })]).flat())))),
      en(8, H - 57, Button({ action: "siguiente", style: "plain", width: ancho, height: 44, label: k.nombre + ": " + dias + " para " + miles(k.meta) },
        Rectangle({ fill: "clear", width: ancho, height: 44 }))));
}

function semanaChica(ctx, d) {
  const W = ctx.width, H = ctx.height, max = Math.max(...d.porDia, 1), n = d.porDia.length - 1;
  const p = d.porDia.map((v, i) => [(i / n) * 0.96 + 0.02, 0.93 - 0.85 * Math.max(0, v) / max]);
  return ZStack({ align: "topLeading", width: W, height: H },
    Image(FOTOS + "malla-chica.jpg", { mode: "fill", width: W, height: H }),
    Rectangle({ fill: VIDRIO, width: W, height: H }),
    en(18, 18, VStack({ align: "leading", spacing: 2 },
      Text("Últimos 7 días", { font: 12, color: SUAVE }),
      Text((d.semana < 0 ? "-" : "+") + miles(Math.abs(d.semana)), { font: 25, weight: "semibold", tracking: -0.7, lineLimit: 1, accentable: true }),
      Text(cambio(d.semana, d.antes) + " vs. 7 días antes", { font: 12, color: SUAVE, lineLimit: 1 }))),
    en(18, H - 56, ZStack({ align: "topLeading", width: W - 36, height: 40 },
      Path({ d: p.map(([x, y], i) => [i ? "L" : "M", x, y]), stroke: TINTA, lineWidth: 2.5, width: W - 36, height: 40 }),
      Circle({ fill: TINTA, width: 7, height: 7, offset: { x: p[n][0] * (W - 36) - 3.5, y: p[n][1] * 40 - 3.5 } }))));
}

function reparto(ctx, d, alto = ctx.height, fondo = true) {
  const W = ctx.width, H = alto, k = d.elegido;
  let a = 0;
  const arcos = d.c.map(c => {
    const p = c.hoy / d.total, g = c === k ? 10 : 5, corte = (g / 2 + 2) / 358, r = 114;
    const arco = Circle({ trim: [a + corte, Math.max(a + corte + 0.001, a + p - corte)], stroke: COLOR[c.id], lineWidth: g, lineCap: "round", rotation: -90, width: r, height: r });
    a += p;
    return arco;
  });
  const fila = (nombre, x, y, fuerte) => HStack({ spacing: 6, height: 22 }, nombre,
    Text(x, { font: 14, color: SUAVE, monospacedDigit: true, lineLimit: 1, width: 32, frameAlign: "trailing" }),
    Text(y, { font: 14, weight: fuerte ? "bold" : "regular", color: fuerte ? TINTA : SUAVE, monospacedDigit: true, lineLimit: 1, width: 40, frameAlign: "trailing" }));
  return ZStack({ align: "topLeading", width: W, height: H },
      fondo && Image(FOTOS + "malla-mediana.jpg", { mode: "fill", width: W, height: H }),
      fondo && Rectangle({ fill: VIDRIO, width: W, height: H }),
      en(18, 18, Button({ action: "siguiente", style: "plain", width: 126, height: 126, label: k.nombre + ", " + pct(k.hoy / d.total * 100) }, ZStack({ width: 126, height: 126 },
        foto(k.id, "aro.jpg", { width: 100, height: 100, clip: "circle" }), ...arcos))),
      en(18, 122, VStack({ width: 126 }, Text(pct(k.hoy / d.total * 100), { font: 14, weight: "semibold", padding: { horizontal: 10, vertical: 3 }, background: { light: "#E6DFF5", dark: "#3A3450" }, clip: "capsule" }))),
      en(160, 18, VStack({ spacing: 5, width: W - 180 },
        HStack({ spacing: 0, height: 16 },
          Text((d.total / 1000).toFixed(1) + "k", { font: 12, weight: "semibold", maxWidth: "infinity", frameAlign: "leading" }),
          Text("Total", { font: 11, color: SUAVE, width: 32, frameAlign: "trailing" }),
          Text("Nuevos", { font: 11, color: SUAVE, width: 46, frameAlign: "trailing" })),
        ...d.c.map(c => fila(HStack({ spacing: 7, maxWidth: "infinity", frameAlign: "leading" },
          foto(c.id, "cara.jpg", { width: 20, height: 20, clip: "circle", border: { color: COLOR[c.id], width: 1.5 } }),
          Text(c.nombre, { font: 14, weight: "semibold", lineLimit: 1 })),
          pct(c.hoy / d.total * 100), pct(parte(c, d) * 100), parte(c, d) > c.hoy / d.total)))));
}

function semanaGrande(ctx, d) {
  const W = ctx.width, H = ctx.height, k = d.orden[0], dias = letras(ctx), v = d.porDia.slice(-7), max = Math.max(...v, 1);
  return ZStack({ align: "topLeading", width: W, height: H },
    foto(k.id, "fondo.jpg", { width: W, height: H, media: false }),
    Rectangle({ fill: VIDRIO, width: W, height: H }),
    foto(k.id, "busto.png", { width: W, height: 358 }),
    ctx.family === "extraLarge" && en(0, 374, reparto(ctx, d, 162, false)),
    en(20, 20, VStack({ align: "leading", spacing: 5, width: 160 },
      Text("Últimos 7 días", { font: 13, color: SUAVE }),
      Text(d.semana > 0 ? k.nombre + " trajo " + Math.round(parte(k, d) * 10) + " de cada 10 seguidores nuevos" : "Semana sin seguidores nuevos", { font: 20, weight: "semibold", tracking: -0.4, lineLimit: 4, accentable: true }))),
    en(20, 152, HStack({ align: "bottom", spacing: 0, width: W - 40, height: 82 }, ...v.map((n, i) =>
      VStack({ spacing: 3, maxWidth: "infinity" },
        i === 6 ? Text((n < 0 ? "-" : "+") + miles(Math.abs(n)), { font: 11, weight: "semibold", lineLimit: 1 }) : null,
        RoundedRectangle({ radius: 7, fill: i === 6 ? COLOR[k.id] : APAGADA, width: 20, height: Math.max(6, n / max * 44) }),
        Text(dias[i], { font: 11, weight: i === 6 ? "semibold" : "regular", color: i === 6 ? TINTA : SUAVE }))))),
    en(20, 246, VStack({ spacing: 3, width: W - 40 }, ...d.orden.map(c => HStack({ spacing: 9, height: 22 },
      foto(c.id, "cara.jpg", { width: 22, height: 22, clip: "circle" }),
      Text(c.nombre, { font: 13, weight: "semibold", lineLimit: 1, maxWidth: "infinity", frameAlign: "leading" }),
      Text((c.semana < 0 ? "-" : "+") + miles(Math.abs(c.semana)), { font: 13, monospacedDigit: true, lineLimit: 1, width: 56, frameAlign: "trailing" }),
      Text(cambio(c.semana, c.antes), { font: 12, color: SUAVE, monospacedDigit: true, lineLimit: 1, width: 48, frameAlign: "trailing" }))))));
}

widget = {
  layout: 2,
  settings: { option: { title: "Tamaño chico", type: "list", choices: ["Meta", "Semana"], default: "Meta" } },
  initialState: { fecha: null, canales: null, toque: 0 },
  refreshMinutes: 180,
  async load(ctx) {
    const r = await fetch(DATOS);
    if (!r.ok) throw new Error("HTTP " + r.status + " for datos");
    const j = await r.json();
    if (!Array.isArray(j.canales) || !j.canales.every(c => c.seguidores?.length >= 15)) throw new Error("Datos incompletos");
    if (j.fecha !== ctx.state.fecha) ctx.state.toque = 0;
    ctx.state.fecha = j.fecha;
    ctx.state.canales = j.canales.slice(0, 4).map(c => ({ id: c.id, nombre: c.nombre, seguidores: c.seguidores.slice(-15) }));
  },
  actions: { async siguiente(ctx) { ctx.state.toque = ((ctx.state.toque ?? 0) + 1) % 4; } },
  leftOut: { large: ["siguiente"] },
  render(ctx) {
    const raiz = { fullBleed: true, color: TINTA, tint: { light: "#5A2BE2", dark: "#B99CFF" }, containerBackground: { light: "#D9D6E0", dark: "#17171F" }, maxWidth: "infinity", maxHeight: "infinity" };
    if (!ctx.state.canales) return VStack(raiz, Text("Tus canales", { font: 17, weight: "semibold" }));
    const d = calcula(ctx);
    const nodo = ctx.family === "small" ? (settingsOf(ctx).option === "Semana" ? semanaChica(ctx, d) : meta(ctx, d)) : ctx.family === "medium" ? reparto(ctx, d) : semanaGrande(ctx, d);
    return VStack({ ...raiz, spacing: 0 }, nodo);
  },
};
```
