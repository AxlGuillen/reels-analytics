/**
 * Parser de las descargas de TikTok Studio (puro y testeado).
 *
 * **Formato no confirmado con archivos reales** (dic 2026): se sabe QUÉ trae cada
 * descarga —Overview (vistas, visitas al perfil, likes, comentarios y
 * compartidos por día), Viewers (público total, nuevo y que regresa), Followers
 * (seguidores por día, actividad por hora, género y países)— pero no los
 * encabezados exactos, y TikTok los traduce según el idioma de la cuenta. Por eso
 * el parser reconoce cada columna por una lista de alias en inglés y español, y
 * si un archivo no encaja **falla diciendo qué encabezados encontró**, en vez de
 * importar a medias. Con el primer archivo real se completan los alias.
 */

export type StudioKind =
  | "overview"
  | "viewers"
  | "followers"
  | "follower_activity"
  | "gender"
  | "territories";

/** Columnas canónicas que el import sabe guardar. */
export type StudioColumn =
  | "date"
  | "hour"
  | "views"
  | "profile_views"
  | "likes"
  | "comments"
  | "shares"
  | "followers"
  | "followers_gained"
  | "total_viewers"
  | "new_viewers"
  | "returning_viewers"
  | "active_followers"
  | "gender"
  | "territory"
  | "share";

/** minúsculas, sin acentos ni signos: así se comparan los encabezados. */
export function normalizeHeader(text: string): string {
  return text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

const ALIASES: Record<StudioColumn, string[]> = {
  date: ["date", "fecha", "day", "dia"],
  hour: ["hour", "hora", "time", "hour of day"],
  views: [
    "video views",
    "views",
    "visualizaciones de videos",
    "visualizaciones de video",
    "visualizaciones del video",
    "visualizaciones",
    "vistas",
    "vistas de video",
    "reproducciones",
  ],
  profile_views: [
    "profile views",
    "profile visits",
    "visualizaciones del perfil",
    "visitas al perfil",
    "vistas del perfil",
  ],
  likes: ["likes", "me gusta"],
  comments: ["comments", "comentarios"],
  shares: ["shares", "compartidos", "veces compartido", "veces que se compartio"],
  followers: ["followers", "seguidores", "total followers", "seguidores totales"],
  followers_gained: [
    "difference in followers from previous day",
    "difference",
    "net followers",
    "new followers",
    "followers gained",
    "diferencia",
    "diferencia de seguidores",
    "diferencia de seguidores con respecto al dia anterior",
    "seguidores netos",
    "nuevos seguidores",
    "seguidores ganados",
  ],
  total_viewers: ["total viewers", "viewers", "espectadores totales", "espectadores", "total de espectadores"],
  new_viewers: ["new viewers", "nuevos espectadores", "espectadores nuevos"],
  returning_viewers: [
    "returning viewers",
    "espectadores recurrentes",
    "espectadores que regresan",
    "espectadores que vuelven",
  ],
  active_followers: ["active followers", "seguidores activos", "followers online", "seguidores en linea"],
  gender: ["gender", "genero", "sexo"],
  territory: ["top territories", "territories", "territory", "country", "region", "pais", "territorio", "territorios principales"],
  share: ["distribution", "distribucion", "percentage", "porcentaje", "share", "proporcion"],
};

/** Columnas que tiene que traer cada tipo (las demás son opcionales). */
const REQUIRED: Record<StudioKind, StudioColumn[]> = {
  overview: ["date", "views"],
  viewers: ["date", "new_viewers", "returning_viewers"],
  followers: ["date", "followers"],
  follower_activity: ["date", "hour", "active_followers"],
  gender: ["gender", "share"],
  territories: ["territory", "share"],
};

/** Columnas que se guardan de cada tipo. */
const KEEP: Record<StudioKind, StudioColumn[]> = {
  overview: ["date", "views", "profile_views", "likes", "comments", "shares"],
  viewers: ["date", "total_viewers", "new_viewers", "returning_viewers"],
  followers: ["date", "followers", "followers_gained"],
  follower_activity: ["date", "hour", "active_followers"],
  gender: ["gender", "share"],
  territories: ["territory", "share"],
};

/** Pistas por nombre de archivo (desempatan cuando los encabezados no bastan). */
const FILE_HINTS: [RegExp, StudioKind][] = [
  [/follower\s*activity|actividad/i, "follower_activity"],
  [/gender|genero|género/i, "gender"],
  [/territor|countr|pais|país/i, "territories"],
  [/viewer|espectador/i, "viewers"],
  [/follower|seguidor/i, "followers"],
  [/overview|resumen|descripci/i, "overview"],
];

export class StudioFormatError extends Error {
  constructor(file: string, headers: string[], detail: string) {
    super(
      `${file}: ${detail}. Encabezados encontrados: ${
        headers.length ? headers.map((h) => `"${h}"`).join(", ") : "(ninguno)"
      }. Si la descarga es correcta, agrega el alias en modules/studio/parse.ts.`,
    );
    this.name = "StudioFormatError";
  }
}

function columnFor(header: string): StudioColumn | null {
  const h = normalizeHeader(header);
  if (!h) return null;
  // Coincidencia exacta primero: "followers" no debe caer en "active followers".
  for (const [col, aliases] of Object.entries(ALIASES) as [StudioColumn, string[]][]) {
    if (aliases.includes(h)) return col;
  }
  return null;
}

/** CSV mínimo (RFC 4180): comillas, comillas escapadas y saltos dentro de campos. */
export function parseCsv(text: string): string[][] {
  const src = text.replace(/^\uFEFF/, "");
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') {
        quoted = false;
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      quoted = true;
    } else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && src[i + 1] === "\n") i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else {
      field += ch;
    }
  }
  if (field !== "" || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c.trim() !== ""));
}

/**
 * Número de una celda de Studio: "1,234", "1.234.567", "12.5%", "-3". Un
 * porcentaje devuelve la fracción (12.5% → 0.125). Ambigüedad: con un solo
 * separador seguido de exactamente 3 dígitos se lee como miles ("1,234" y
 * "1.234" = 1234), que es lo que trae un conteo; las fracciones vienen como %.
 */
export function parseNumber(raw: unknown): number | null {
  if (typeof raw === "number") return Number.isFinite(raw) ? raw : null;
  if (typeof raw !== "string") return null;
  let s = raw.trim().replace(/\s/g, "");
  if (!s || s === "-" || s === "--") return null;
  const percent = s.endsWith("%");
  if (percent) s = s.slice(0, -1);
  const lastComma = s.lastIndexOf(",");
  const lastDot = s.lastIndexOf(".");
  if (lastComma >= 0 && lastDot >= 0) {
    // Los dos separadores: el último es el decimal.
    const decimal = lastComma > lastDot ? "," : ".";
    const thousands = decimal === "," ? "." : ",";
    s = s.split(thousands).join("").replace(decimal, ".");
  } else {
    const sep = lastComma >= 0 ? "," : lastDot >= 0 ? "." : null;
    if (sep) {
      const parts = s.split(sep);
      // "0.125" es una fracción, no 125: un conteo nunca empieza en 0.
      const leadingZero = /^-?0$/.test(parts[0]);
      const thousands = !leadingZero && (parts.length > 2 || parts.at(-1)!.length === 3);
      s = thousands ? parts.join("") : parts.join(".");
    }
  }
  const n = Number(s);
  if (!Number.isFinite(n)) return null;
  return percent ? n / 100 : n;
}

const MONTHS: Record<string, number> = {
  jan: 1, january: 1, ene: 1, enero: 1,
  feb: 2, february: 2, febrero: 2,
  mar: 3, march: 3, marzo: 3,
  apr: 4, april: 4, abr: 4, abril: 4,
  may: 5, mayo: 5,
  jun: 6, june: 6, junio: 6,
  jul: 7, july: 7, julio: 7,
  aug: 8, august: 8, ago: 8, agosto: 8,
  sep: 9, sept: 9, september: 9, septiembre: 9, setiembre: 9,
  oct: 10, october: 10, octubre: 10,
  nov: 11, november: 11, noviembre: 11,
  dec: 12, december: 12, dic: 12, diciembre: 12,
};

const pad = (n: number) => String(n).padStart(2, "0");

/**
 * Fecha de una celda de Studio → "YYYY-MM-DD". Acepta ISO, "11/30/2026",
 * "30/11/2026" (si el primer número pasa de 12), "November 30", "30 de
 * noviembre", "Nov 30, 2026" y fechas de Excel (Date o número de serie).
 *
 * Studio suele omitir el AÑO ("November 30"): se elige el año que deja la fecha
 * en o antes de `reference` (la fecha de la descarga), porque los datos siempre
 * son del pasado — una descarga del 2 de enero con "December 30" es del año
 * anterior.
 */
export type DateOrder = "mdy" | "dmy";

export function parseStudioDate(
  raw: unknown,
  reference: Date,
  order: DateOrder = "mdy",
): string | null {
  if (raw instanceof Date) {
    return Number.isNaN(raw.getTime())
      ? null
      : `${raw.getUTCFullYear()}-${pad(raw.getUTCMonth() + 1)}-${pad(raw.getUTCDate())}`;
  }
  if (typeof raw === "number" && raw > 20_000 && raw < 80_000) {
    // Número de serie de Excel (días desde 1899-12-30).
    return parseStudioDate(new Date(Date.UTC(1899, 11, 30) + raw * 86_400_000), reference, order);
  }
  if (typeof raw !== "string") return null;
  const s = raw.trim();

  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return valid(+m[1], +m[2], +m[3]);

  m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})$/);
  if (m) {
    const year = m[3].length === 2 ? 2000 + +m[3] : +m[3];
    const [a, b] = [+m[1], +m[2]];
    // El orden lo decide la COLUMNA (`dateOrderOf`), no la celda: decidirlo
    // celda por celda leía "25/11" bien y "05/11" como 11 de mayo.
    // Si el orden de la columna da un mes imposible (> 12), la celda solo
    // admite la otra lectura: no es adivinar, es la única fecha posible.
    const [month, day] = order === "dmy" ? [b, a] : [a, b];
    return month > 12 ? valid(year, day, month) : valid(year, month, day);
  }

  const words = normalizeHeader(s).split(" ").filter((w) => w !== "de" && w !== "del");
  const month = words.map((w) => MONTHS[w]).find((v) => v !== undefined);
  const nums = words.filter((w) => /^\d+$/.test(w)).map(Number);
  const day = nums.find((n) => n >= 1 && n <= 31);
  const year = nums.find((n) => n >= 2000);
  if (month === undefined || day === undefined) return null;
  if (year !== undefined) return valid(year, month, day);

  const refY = reference.getUTCFullYear();
  const candidate = Date.UTC(refY, month - 1, day);
  const endOfRef = Date.UTC(refY, reference.getUTCMonth(), reference.getUTCDate());
  return valid(candidate > endOfRef ? refY - 1 : refY, month, day);
}

/**
 * Orden día/mes de una columna de fechas numéricas, decidido UNA vez: si alguna
 * celda trae el primer número > 12 es DD/MM, si alguna trae el segundo > 12 es
 * MM/DD. Si ninguna lo delata (todas ≤ 12), el idioma del encabezado decide:
 * "Fecha" → DD/MM, "Date" → MM/DD.
 */
export function dateOrderOf(cells: unknown[], header: string): DateOrder {
  let dmy = false;
  let mdy = false;
  for (const c of cells) {
    if (typeof c !== "string") continue;
    const m = c.trim().match(/^(\d{1,2})[/.-](\d{1,2})[/.-]\d{2,4}$/);
    if (!m) continue;
    if (+m[1] > 12) dmy = true;
    if (+m[2] > 12) mdy = true;
  }
  if (dmy !== mdy) return dmy ? "dmy" : "mdy";
  return normalizeHeader(header) === "fecha" ? "dmy" : "mdy";
}

function valid(y: number, m: number, d: number): string | null {
  const t = new Date(Date.UTC(y, m - 1, d));
  if (t.getUTCFullYear() !== y || t.getUTCMonth() !== m - 1 || t.getUTCDate() !== d) return null;
  return `${y}-${pad(m)}-${pad(d)}`;
}

/** Hora "20", "20:00", "8 PM", "8:00 p. m." → 0-23. */
export function parseHour(raw: unknown): number | null {
  if (typeof raw === "number") return Number.isInteger(raw) && raw >= 0 && raw <= 23 ? raw : null;
  if (raw instanceof Date) return raw.getUTCHours();
  if (typeof raw !== "string") return null;
  const s = normalizeHeader(raw);
  // "8PM" (sin espacio) y rangos "00:00 - 01:00" (se toma el inicio).
  const m = s.match(/^(\d{1,2})(?: (\d{2}))?(?: ?(am|pm|a m|p m))?(?: \d.*)?$/);
  if (!m) return null;
  let h = Number(m[1]);
  const suffix = m[3]?.replace(" ", "");
  if (suffix === "pm" && h < 12) h += 12;
  if (suffix === "am" && h === 12) h = 0;
  return h >= 0 && h <= 23 ? h : null;
}

export interface StudioTable {
  kind: StudioKind;
  /** filas con las columnas canónicas de ese tipo ya convertidas. */
  rows: Partial<Record<StudioColumn, number | string>>[];
  /** filas que no se pudieron leer (fecha u hora ilegible). */
  skipped: number;
}

/**
 * Convierte una hoja (filas crudas) en filas canónicas. Busca la fila de
 * encabezados entre las primeras 10 (algunas descargas traen un título arriba),
 * decide el tipo por encabezados + nombre de archivo, y falla con los
 * encabezados encontrados si no encaja con ninguno.
 */
export function parseStudioSheet(
  file: string,
  raw: unknown[][],
  reference: Date,
): StudioTable {
  let headerIndex = -1;
  let columns: (StudioColumn | null)[] = [];
  for (let i = 0; i < Math.min(raw.length, 10); i++) {
    const cols = raw[i].map((c) => columnFor(String(c ?? "")));
    if (cols.filter((c) => c !== null).length >= 2) {
      headerIndex = i;
      columns = cols;
      break;
    }
  }
  const headers = (raw[headerIndex >= 0 ? headerIndex : 0] ?? []).map((c) => String(c ?? "")).filter(Boolean);
  if (headerIndex < 0) throw new StudioFormatError(file, headers, "no se reconoció la fila de encabezados");

  const present = new Set(columns.filter((c): c is StudioColumn => c !== null));
  const fits = (Object.keys(REQUIRED) as StudioKind[]).filter((k) =>
    REQUIRED[k].every((c) => present.has(c)),
  );
  const hinted = FILE_HINTS.find(([re]) => re.test(file))?.[1];
  // El nombre del archivo manda: si dice "Follower activity" y las columnas no
  // encajan con ese tipo, es un error — no un Followers con 24 filas por día.
  // Sin pista, gana el tipo más específico que encaje.
  if (hinted && !fits.includes(hinted)) {
    throw new StudioFormatError(
      file,
      headers,
      `el nombre sugiere "${hinted}" pero faltan columnas de ese tipo (${REQUIRED[hinted].join(", ")})`,
    );
  }
  const kind = hinted ?? fits.sort((a, b) => REQUIRED[b].length - REQUIRED[a].length)[0];
  if (!kind) throw new StudioFormatError(file, headers, "no encaja con ningún tipo de descarga conocido");

  const body = raw.slice(headerIndex + 1);
  const dateCol = columns.indexOf("date");
  const order =
    dateCol >= 0
      ? dateOrderOf(body.map((r) => r[dateCol]), String(raw[headerIndex][dateCol] ?? ""))
      : "mdy";

  const rows: StudioTable["rows"] = [];
  let skipped = 0;
  for (const cells of body) {
    const row: StudioTable["rows"][number] = {};
    let ok = true;
    columns.forEach((col, i) => {
      if (!col || !KEEP[kind].includes(col)) return;
      const cell = cells[i];
      if (col === "date") {
        const d = parseStudioDate(cell, reference, order);
        if (d) row.date = d;
        else ok = false;
      } else if (col === "hour") {
        const h = parseHour(cell);
        if (h === null) ok = false;
        else row.hour = h;
      } else if (col === "gender" || col === "territory") {
        const label = String(cell ?? "").trim();
        // Una fila "Total" no es un país ni un género.
        if (label && !/^(total|suma|totales)$/i.test(label)) row[col] = label;
        else ok = false;
      } else {
        let n = parseNumber(cell);
        // Una proporción sin "%" que pasa de 1 viene en puntos porcentuales.
        if (col === "share" && n !== null && n > 1 && n <= 100) n = n / 100;
        if (n !== null) row[col] = n;
      }
    });
    // Filas de totales ("Total", "Suma") o vacías no traen fecha legible.
    if (!ok || Object.keys(row).length === 0) {
      skipped++;
      continue;
    }
    rows.push(row);
  }
  return { kind, rows, skipped };
}
