/**
 * Importa descargas de TikTok Studio a `ra_studio_*`.
 *
 *   bun run scripts/import-studio.ts --account @axelsine13 <archivo|carpeta|zip>...
 *   bun run scripts/import-studio.ts --account @axelsine13 ~/Downloads/studio.zip --write
 *
 * Acepta .csv, .xlsx y .zip (los recorre por dentro) o una carpeta con ellos.
 * **Dry-run por defecto**: muestra qué reconoció en cada archivo; `--write`
 * guarda. Es idempotente: reimportar la misma descarga, o una que se solape con
 * la de la semana pasada, pisa los mismos días en vez de duplicarlos.
 *
 * `--date YYYY-MM-DD` fija la fecha de la descarga (por defecto, la del archivo).
 * Importa porque Studio suele omitir el año en las fechas ("November 30") y
 * porque la demografía es una foto del día en que se bajó.
 *
 * Herramienta local: crea su propio cliente de Supabase (`core/supabase/admin`
 * es `server-only`). Ver `docs/importar-studio.md`.
 */
import { readdir, readFile, stat } from "node:fs/promises";
import { basename, extname, join } from "node:path";
import { createClient } from "@supabase/supabase-js";
import ExcelJS from "exceljs";
import JSZip from "jszip";
import type { Database } from "@/core/supabase/database.types";
import {
  parseCsv,
  parseStudioSheet,
  StudioFormatError,
  type StudioTable,
} from "@/modules/studio/parse";

const args = process.argv.slice(2);
const flag = (name: string) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const write = args.includes("--write");
const accountArg = flag("--account");
const platform = (flag("--platform") ?? "tiktok") as "tiktok" | "instagram";
const dateArg = flag("--date");
const paths = args.filter(
  (a, i) => !a.startsWith("--") && !["--account", "--platform", "--date"].includes(args[i - 1] ?? ""),
);

if (!accountArg || paths.length === 0) {
  console.error("Uso: bun run scripts/import-studio.ts --account @handle <archivo|carpeta|zip>... [--date YYYY-MM-DD] [--write]");
  process.exit(1);
}
if (dateArg && !/^\d{4}-\d{2}-\d{2}$/.test(dateArg)) {
  console.error("--date debe ser YYYY-MM-DD");
  process.exit(1);
}

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const supabaseKey = process.env.SUPABASE_SECRET_KEY;
if (!supabaseUrl || !supabaseKey) {
  console.error("Faltan NEXT_PUBLIC_SUPABASE_URL / SUPABASE_SECRET_KEY en .env");
  process.exit(1);
}
const supabase = createClient<Database>(supabaseUrl, supabaseKey, {
  auth: { persistSession: false },
});

// ------------------------------------------------------------ lectura

interface Sheet {
  file: string;
  rows: unknown[][];
  reference: Date;
}

/** Valor plano de una celda de exceljs (texto enriquecido, fórmula, hipervínculo). */
function cellValue(v: ExcelJS.CellValue): unknown {
  if (v === null || v === undefined) return null;
  if (v instanceof Date || typeof v !== "object") return v;
  if ("result" in v) return cellValue(v.result as ExcelJS.CellValue);
  if ("richText" in v) return v.richText.map((r) => r.text).join("");
  if ("text" in v) return v.text;
  return String(v);
}

async function xlsxSheets(file: string, data: ArrayBuffer, reference: Date): Promise<Sheet[]> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(data);
  return wb.worksheets.map((ws) => {
    const rows: unknown[][] = [];
    ws.eachRow({ includeEmpty: false }, (row) => {
      const values = row.values as ExcelJS.CellValue[];
      rows.push(values.slice(1).map(cellValue)); // exceljs indexa desde 1
    });
    const name = wb.worksheets.length > 1 ? `${file} › ${ws.name}` : file;
    return { file: name, rows, reference };
  });
}

async function sheetsOf(path: string): Promise<Sheet[]> {
  const info = await stat(path);
  if (info.isDirectory()) {
    const entries = await readdir(path);
    return (await Promise.all(entries.map((e) => sheetsOf(join(path, e))))).flat();
  }
  const reference = dateArg ? new Date(`${dateArg}T12:00:00Z`) : info.mtime;
  const ext = extname(path).toLowerCase();
  const name = basename(path);
  if (ext === ".csv") return [{ file: name, rows: parseCsv(await readFile(path, "utf8")), reference }];
  if (ext === ".xlsx") {
    const buf = await readFile(path);
    return xlsxSheets(name, buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), reference);
  }
  if (ext === ".zip") {
    const zip = await JSZip.loadAsync(await readFile(path));
    const out: Sheet[] = [];
    for (const entry of Object.values(zip.files)) {
      if (entry.dir) continue;
      const inner = `${name} › ${entry.name}`;
      const ref = dateArg ? reference : entry.date;
      const innerExt = extname(entry.name).toLowerCase();
      if (innerExt === ".csv") out.push({ file: inner, rows: parseCsv(await entry.async("string")), reference: ref });
      else if (innerExt === ".xlsx") out.push(...(await xlsxSheets(inner, await entry.async("arraybuffer"), ref)));
    }
    return out;
  }
  return [];
}

// ------------------------------------------------------------ cuenta

const handle = accountArg.replace(/^@/, "").toLowerCase();
const { data: accounts, error: accErr } = await supabase
  .from("ra_social_accounts")
  .select("id, handle")
  .eq("platform", platform);
if (accErr) throw accErr;
const account = accounts?.find((a) => (a.handle ?? "").toLowerCase() === handle);
if (!account) {
  console.error(
    `No existe @${handle} en ${platform}. Disponibles: ${(accounts ?? []).map((a) => `@${a.handle}`).join(", ")}`,
  );
  process.exit(1);
}

// ------------------------------------------------------------ parseo

const sheets = (await Promise.all(paths.map(sheetsOf))).flat();
if (sheets.length === 0) {
  console.error("No se encontró ningún .csv / .xlsx en las rutas dadas.");
  process.exit(1);
}

const parsed: { sheet: Sheet; table: StudioTable }[] = [];
let failures = 0;
for (const sheet of sheets) {
  // Content (top de videos) no se importa: esos videos y sus métricas ya
  // entran por la API, con más detalle y en serie.
  if (/content|contenido/i.test(sheet.file)) {
    console.log(`– ${sheet.file}: omitido (Content: los videos ya llegan por la API)`);
    continue;
  }
  try {
    const table = parseStudioSheet(sheet.file, sheet.rows, sheet.reference);
    parsed.push({ sheet, table });
    const dates = table.rows.map((r) => r.date).filter((d): d is string => typeof d === "string").sort();
    console.log(
      `✓ ${sheet.file}: ${table.kind}, ${table.rows.length} filas${
        dates.length ? ` (${dates[0]} → ${dates.at(-1)})` : ""
      }${table.skipped ? `, ${table.skipped} omitidas` : ""}`,
    );
    if (table.rows[0]) console.log(`    ej.: ${JSON.stringify(table.rows[0])}`);
  } catch (err) {
    failures++;
    console.log(`✗ ${err instanceof StudioFormatError ? err.message : String(err)}`);
  }
}

if (!write) {
  console.log(`\nDry-run: no se escribió nada. Revisa las filas de ejemplo y repite con --write.`);
  process.exit(failures > 0 && parsed.length === 0 ? 1 : 0);
}

// Todo o nada: si un archivo no se reconoció, no se escribe ninguno. Importar
// la mitad de una descarga deja días con Overview y sin Viewers, y obliga a
// adivinar después qué faltó.
if (failures > 0) {
  console.error(
    `\nNo se escribió nada: ${failures} archivo(s) no se reconocieron (✗ arriba). Corrige los alias o quita esos archivos y repite.`,
  );
  process.exit(1);
}

// ------------------------------------------------------------ escritura

const num = (v: unknown) => (typeof v === "number" ? Math.round(v) : null);
let written = 0;

async function upsert<T extends keyof Database["public"]["Tables"]>(
  table: T,
  input: Database["public"]["Tables"][T]["Insert"][],
  onConflict: string,
) {
  // Una llave repetida dentro del mismo upsert hace fallar a Postgres ("ON
  // CONFLICT DO UPDATE command cannot affect row a second time"): gana la
  // última fila de cada llave.
  const keyCols = onConflict.split(",");
  const byKey = new Map<string, (typeof input)[number]>();
  for (const row of input) {
    const r = row as Record<string, unknown>;
    byKey.set(keyCols.map((k) => String(r[k])).join("|"), row);
  }
  // Y PostgREST rellena con NULL las columnas que falten en algunas filas de
  // un mismo lote: se agrupan por conjunto de columnas, así una celda vacía no
  // borra lo que dejó otra importación.
  const groups = new Map<string, (typeof input)[number][]>();
  for (const row of byKey.values()) {
    const sig = Object.keys(row as object).sort().join(",");
    groups.set(sig, [...(groups.get(sig) ?? []), row]);
  }
  for (const rows of groups.values()) await upsertChunks(table, rows, onConflict);
}

async function upsertChunks<T extends keyof Database["public"]["Tables"]>(
  table: T,
  rows: Database["public"]["Tables"][T]["Insert"][],
  onConflict: string,
) {
  for (let i = 0; i < rows.length; i += 500) {
    const { error } = await supabase
      .from(table)
      .upsert(rows.slice(i, i + 500) as never, { onConflict });
    if (error) throw new Error(`${table}: ${error.message}`);
  }
  written += rows.length;
}

for (const { sheet, table } of parsed) {
  const base = { account_id: account.id, source_file: sheet.file };
  if (table.kind === "overview" || table.kind === "viewers" || table.kind === "followers") {
    // Solo las columnas de ESTE tipo: un upsert de PostgREST actualiza las
    // columnas que trae, así Overview no borra lo que puso Viewers.
    const cols =
      table.kind === "overview"
        ? (["views", "profile_views", "likes", "comments", "shares"] as const)
        : table.kind === "viewers"
          ? (["total_viewers", "new_viewers", "returning_viewers"] as const)
          : (["followers", "followers_gained"] as const);
    // Y solo las que el archivo trae: si una descarga no tiene "Shares", no
    // debe borrar los compartidos que dejó otra importación de esos días.
    const present = cols.filter((c) => table.rows.some((r) => r[c] !== undefined));
    await upsert(
      "ra_studio_daily",
      table.rows.map((r) => ({
        ...base,
        day: r.date as string,
        // Solo las celdas con número: un "--" o una celda vacía no pisa con
        // NULL lo que otra importación guardó para ese día.
        ...Object.fromEntries(
          present.filter((c) => typeof r[c] === "number").map((c) => [c, num(r[c])]),
        ),
      })),
      "account_id,day",
    );
  } else if (table.kind === "follower_activity") {
    await upsert(
      "ra_studio_follower_activity",
      table.rows
        .filter((r) => typeof r.active_followers === "number")
        .map((r) => ({
          ...base,
          day: r.date as string,
          hour: r.hour as number,
          active_followers: num(r.active_followers)!,
        })),
      "account_id,day,hour",
    );
  } else {
    const capturedOn = sheet.reference.toISOString().slice(0, 10);
    const dimension = table.kind === "gender" ? "gender" : "territory";
    await upsert(
      "ra_studio_demographics",
      table.rows
        .filter((r) => typeof r.share === "number" && r.share >= 0 && r.share <= 1)
        .map((r) => ({
          ...base,
          captured_on: capturedOn,
          dimension,
          label: String(r[table.kind === "gender" ? "gender" : "territory"]),
          share: r.share as number,
        })),
      "account_id,captured_on,dimension,label",
    );
  }
}

console.log(`\nGuardadas ${written} filas para @${account.handle}.`);
