#!/usr/bin/env bun
/**
 * Importa los metadatos editoriales del vault de Obsidian a `ra_video_meta`.
 *
 *   bun run scripts/import-vault.ts                 # dry-run (no escribe nada)
 *   bun run scripts/import-vault.ts --write         # escribe en la base
 *   bun run scripts/import-vault.ts --write --write-back
 *
 * El vault es la fuente de verdad de lo que la plataforma no sabe: voz,
 * experimento, formato y la cuenta para la que se escribió el guion. Esto lo
 * pega a cada video ya ingerido para poder compararlo (`compare_groups`).
 *
 * `--dry-run` es el default a propósito: el emparejado difuso puede equivocarse
 * y una ficha mal pegada contamina un experimento sin que se note. Primero se
 * revisa la tabla, luego se escribe.
 *
 * `--write-back` escribe `reels_id` en las fichas que se emparejaron por
 * SIMILITUD (las exactas ya traen su id). Es la única escritura fuera del repo:
 * va en un flag aparte, toca solo esas fichas y dice cuántas antes de hacerlo.
 *
 * No se importa desde la app: es una herramienta local. Por eso crea su propio
 * cliente de Supabase en vez de usar `core/supabase/admin` (que es `server-only`
 * y arrastra el runtime de Next).
 */
import { readdir, readFile, writeFile } from "node:fs/promises";
import { join, relative, sep } from "node:path";
import { createClient } from "@supabase/supabase-js";
import type { Platform } from "@/core/domain";
import { dayKey } from "@/core/lib/datetime";
import { CREATOR_TIMEZONE } from "@/modules/analytics/insights";
import type { Database } from "@/core/supabase/database.types";
import {
  asString,
  parseNote,
  readPath,
  type Frontmatter,
} from "@/modules/vault/frontmatter";
import { matchFichas, type Candidate, type Ficha } from "@/modules/vault/match";

const args = new Set(process.argv.slice(2));
const WRITE = args.has("--write");
const WRITE_BACK = args.has("--write-back");

function fail(message: string): never {
  console.error(`\nERROR: ${message}\n`);
  process.exit(1);
}

const vaultPath = process.env.VAULT_PATH;
if (!vaultPath) {
  fail(
    "Falta VAULT_PATH en .env — la carpeta del vault que contiene `videos/AAAA-MM/*.md`.",
  );
}
const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const supabaseKey = process.env.SUPABASE_SECRET_KEY;
if (!supabaseUrl || !supabaseKey) {
  fail("Faltan NEXT_PUBLIC_SUPABASE_URL o SUPABASE_SECRET_KEY en .env.");
}

// ------------------------------------------------------------ vault

/** Todas las notas .md bajo `videos/`, en orden estable. */
async function listNotes(root: string): Promise<string[]> {
  const videosDir = join(root, "videos");
  const entries = await readdir(videosDir, {
    withFileTypes: true,
    recursive: true,
  }).catch(() => {
    fail(`No encontré ${videosDir}. ¿VAULT_PATH apunta a la carpeta correcta?`);
  });
  return entries
    .filter((e) => e.isFile() && e.name.endsWith(".md"))
    .map((e) => join(e.parentPath ?? videosDir, e.name))
    .sort();
}

/** Primer valor no vacío entre varias rutas del frontmatter. */
function firstString(fm: Frontmatter, ...paths: string[]): string | null {
  for (const path of paths) {
    const value = asString(readPath(fm, path));
    if (value) return value;
  }
  return null;
}

/** Id de TikTok dentro de una URL de video (`/video/<19 dígitos>`). */
function tiktokIdFromUrl(url: string | null): string | null {
  if (!url) return null;
  return /\/video\/(\d{6,})/.exec(url)?.[1] ?? null;
}

/** Solo la parte de fecha: el vault escribe `2026-11-30`, a veces entrecomillado. */
function dateOnly(value: string | null): string | null {
  if (!value) return null;
  const match = /^(\d{4}-\d{2}-\d{2})/.exec(value.trim());
  return match ? match[1] : null;
}

function toFicha(path: string, fm: Frontmatter): Ficha {
  const url = firstString(fm, "url", "stats.tiktok.url");
  return {
    path,
    titulo: asString(fm.titulo),
    cuenta: asString(fm.cuenta),
    formato: asString(fm.formato),
    voz: asString(fm.voz),
    experimento: asString(fm.experimento),
    estado: asString(fm.estado),
    // `publicado` es la fecha real; `fecha` es la del plan y a veces difiere.
    publishedOn: dateOnly(firstString(fm, "publicado", "fecha")),
    tiktokId: firstString(fm, "stats.tiktok.id") ?? tiktokIdFromUrl(url),
    instagramId: firstString(fm, "stats.instagram.id"),
    // `reels_id` puede traer varios ids (ficha cross-posteada: uno por
    // plataforma), como lista YAML o separados por comas.
    reelsIds: (Array.isArray(fm.reels_id) ? fm.reels_id : [fm.reels_id])
      .flatMap((v) => (asString(v) ?? "").split(","))
      .map((v) => v.trim())
      .filter((v) => v.length > 0),
    frontmatter: fm as Record<string, unknown>,
  };
}

// --------------------------------------------------------- candidatos

const supabase = createClient<Database>(supabaseUrl, supabaseKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});

async function readCandidates(): Promise<Candidate[]> {
  const { data: accounts, error: accountsError } = await supabase
    .from("ra_social_accounts")
    .select("id, handle, platform");
  if (accountsError) fail(`No pude leer las cuentas: ${accountsError.message}`);
  const handleOf = new Map((accounts ?? []).map((a) => [a.id, a.handle]));

  // El catálogo entero: ~600 videos, una sola consulta paginada.
  const rows: Candidate[] = [];
  const PAGE = 500;
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase
      .from("ra_videos")
      .select("id, account_id, platform, external_id, caption, published_at")
      .order("id")
      .range(from, from + PAGE - 1);
    if (error) fail(`No pude leer los videos: ${error.message}`);
    for (const v of data ?? []) {
      rows.push({
        videoId: v.id,
        platform: v.platform as Platform,
        externalId: v.external_id,
        accountId: v.account_id,
        handle: handleOf.get(v.account_id) ?? null,
        caption: v.caption,
        publishedOn: dayKey(new Date(v.published_at), CREATOR_TIMEZONE),
      });
    }
    if (!data || data.length < PAGE) break;
  }
  return rows;
}

// ------------------------------------------------------------- main

const notePaths = await listNotes(vaultPath);
const fichas: Ficha[] = [];
let skipped = 0;
for (const path of notePaths) {
  const parsed = parseNote(await readFile(path, "utf8"));
  if (!parsed) {
    skipped += 1;
    continue;
  }
  // El vault tiene notas `tipo: datos | paquete | assets` junto a las fichas.
  if (asString(parsed.frontmatter.tipo) !== "video") {
    skipped += 1;
    continue;
  }
  fichas.push(toFicha(relative(vaultPath, path).split(sep).join("/"), parsed.frontmatter));
}

const candidates = await readCandidates();
const report = matchFichas(fichas, candidates);

const byMethod = new Map<string, number>();
for (const m of report.matches) {
  byMethod.set(m.matchedBy, (byMethod.get(m.matchedBy) ?? 0) + 1);
}

console.log(`\nVault:   ${notePaths.length} notas, ${fichas.length} fichas de video (${skipped} omitidas)`);
console.log(`Videos:  ${candidates.length} en la base`);
console.log(`\nEmparejados: ${report.matches.length}`);
for (const [method, count] of [...byMethod].sort()) {
  console.log(`  ${method.padEnd(10)} ${count}`);
}
console.log(`Ambiguos:    ${report.ambiguous.length}`);
console.log(`Sin pareja:  ${report.unmatched.length}`);

const fuzzy = report.matches.filter((m) => m.matchedBy === "fuzzy");
if (fuzzy.length > 0) {
  console.log(`\n--- Emparejados por SIMILITUD (revísalos) ---`);
  for (const m of [...fuzzy].sort((a, b) => a.confidence - b.confidence)) {
    console.log(
      `  ${m.confidence.toFixed(3)}  ${m.platform}/${m.externalId}  ${m.ficha.path}`,
    );
    console.log(`         ficha: ${m.ficha.titulo}`);
  }
}

if (report.ambiguous.length > 0) {
  console.log(`\n--- AMBIGUOS (no se escriben) ---`);
  for (const a of report.ambiguous) {
    console.log(`  ${a.ficha.path} [${a.platform}] — ${a.ficha.titulo}`);
    for (const o of a.options) {
      console.log(`      ${o.score.toFixed(3)}  ${o.externalId}  ${(o.caption ?? "").slice(0, 70)}`);
    }
  }
}

if (report.unmatched.length > 0) {
  console.log(`\n--- SIN PAREJA ---`);
  const reasons = new Map<string, number>();
  for (const u of report.unmatched) {
    reasons.set(u.reason, (reasons.get(u.reason) ?? 0) + 1);
  }
  for (const [reason, count] of [...reasons].sort((a, b) => b[1] - a[1])) {
    console.log(`  ${String(count).padStart(3)}  ${reason}`);
  }
  console.log(`\n  (las fichas en estado borrador/programado no tienen video todavía)`);
}

if (!WRITE) {
  console.log(`\nDry-run: no se escribió nada. Repite con --write cuando la tabla te cuadre.\n`);
  process.exit(0);
}

// --------------------------------------------------------- escritura

const rows = report.matches.map((m) => ({
  video_id: m.videoId,
  ficha_path: m.ficha.path,
  titulo: m.ficha.titulo,
  cuenta_ficha: m.ficha.cuenta,
  formato: m.ficha.formato,
  voz: m.ficha.voz,
  experimento: m.ficha.experimento,
  estado: m.ficha.estado,
  frontmatter: m.ficha.frontmatter as never,
  matched_by: m.matchedBy,
  confidence: m.confidence,
  updated_at: new Date().toISOString(),
}));

const CHUNK = 100;
for (let i = 0; i < rows.length; i += CHUNK) {
  const { error } = await supabase
    .from("ra_video_meta")
    .upsert(rows.slice(i, i + CHUNK), { onConflict: "video_id" });
  if (error) fail(`No pude escribir ra_video_meta: ${error.message}`);
}
console.log(`\nEscritas ${rows.length} filas en ra_video_meta.`);

// Filas viejas: si una ficha de ESTE vault apuntaba a otro video (un emparejado
// que luego se corrigió en la ficha) o ya no empareja, su fila anterior seguía
// ahí prestándole la voz/experimento a un video ajeno. Se borran solo las de
// fichas que existen en este vault: una ficha borrada no es prueba de nada.
const fichaPaths = new Set(fichas.map((f) => f.path));
const keep = new Set(report.matches.map((m) => m.videoId));
const existing: { video_id: string; ficha_path: string }[] = [];
for (let from = 0; ; from += 1000) {
  const { data, error } = await supabase
    .from("ra_video_meta")
    .select("video_id, ficha_path")
    .order("video_id")
    .range(from, from + 999);
  if (error) fail(`No pude leer ra_video_meta: ${error.message}`);
  existing.push(...(data ?? []));
  if (!data || data.length < 1000) break;
}
const stale = existing
  .filter((r) => fichaPaths.has(r.ficha_path) && !keep.has(r.video_id))
  .map((r) => r.video_id);
for (let i = 0; i < stale.length; i += 150) {
  const { error } = await supabase
    .from("ra_video_meta")
    .delete()
    .in("video_id", stale.slice(i, i + 150));
  if (error) fail(`No pude borrar filas viejas de ra_video_meta: ${error.message}`);
}
if (stale.length > 0) {
  console.log(`Borradas ${stale.length} filas viejas (fichas que ya no apuntan a ese video).`);
}

if (!WRITE_BACK) {
  if (fuzzy.length > 0) {
    console.log(
      `\n${fuzzy.length} fichas se emparejaron por similitud y volverán a emparejarse así la próxima vez.`,
    );
    console.log(`Repite con --write-back para escribirles \`reels_id\` y que queden exactas.\n`);
  }
  process.exit(0);
}

// Solo las difusas: las exactas ya traen su id en el frontmatter. Una ficha
// cross-posteada puede emparejar por similitud en las DOS plataformas: se
// escribe UNA línea con ambos ids (dos claves `reels_id` repetidas romperían
// el YAML y el parser se quedaría solo con la última).
const pendingByFicha = new Map<string, { ficha: (typeof fuzzy)[number]["ficha"]; ids: string[] }>();
for (const m of fuzzy) {
  if (m.ficha.reelsIds.length > 0) continue;
  const entry = pendingByFicha.get(m.ficha.path) ?? { ficha: m.ficha, ids: [] };
  entry.ids.push(m.externalId);
  pendingByFicha.set(m.ficha.path, entry);
}
console.log(`\nEscribiendo \`reels_id\` en ${pendingByFicha.size} fichas del vault...`);
let written = 0;
for (const m of pendingByFicha.values()) {
  const file = join(vaultPath, ...m.ficha.path.split("/"));
  const text = await readFile(file, "utf8");
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const open = text.indexOf(`---${eol}`);
  if (open !== 0) continue;
  const close = text.indexOf(`${eol}---`, 3);
  if (close === -1) continue;
  if (/^reels_id:/m.test(text.slice(0, close))) continue; // ya la tiene
  const line = `reels_id: "${m.ids.join(",")}"`;
  const updated = text.slice(0, close) + eol + line + text.slice(close);
  await writeFile(file, updated, "utf8");
  written += 1;
}
console.log(`Listo: ${written} fichas actualizadas.\n`);
