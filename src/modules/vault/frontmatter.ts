/**
 * Parser del frontmatter YAML de las fichas del vault de Obsidian.
 *
 * Puro y sin dependencias: un subconjunto deliberadamente chico de YAML, el que
 * el vault usa de verdad (escalares, arrays en línea y mapas anidados de dos
 * niveles como `stats.tiktok.id`). No se mete una librería de YAML porque el
 * formato lo escribe una sola persona con plantillas estables, y porque este
 * archivo tiene que seguir siendo testeable sin tocar disco.
 *
 * Lo que NO soporta a propósito: secuencias por bloque (`- item`), anclas,
 * multilínea (`|`, `>`) y tipos custom. Si aparecen en el vault, el valor cae a
 * string crudo en vez de reventar — perder un campo es mejor que abortar un
 * import de 226 fichas.
 */

export type FrontmatterValue =
  | string
  | number
  | boolean
  | null
  | FrontmatterValue[]
  | { [key: string]: FrontmatterValue };

export type Frontmatter = Record<string, FrontmatterValue>;

/** Quita comillas y resuelve los escapes que el vault sí usa (`\` en rutas). */
function unquote(raw: string): string {
  const text = raw.trim();
  if (text.length >= 2 && text[0] === '"' && text.endsWith('"')) {
    return text.slice(1, -1).replace(/\\\\/g, "\\").replace(/\\"/g, '"');
  }
  if (text.length >= 2 && text[0] === "'" && text.endsWith("'")) {
    return text.slice(1, -1).replace(/''/g, "'");
  }
  return text;
}

/** Divide un array en línea respetando las comillas (`[a, "b, c"]`). */
function splitInline(inner: string): string[] {
  const parts: string[] = [];
  let current = "";
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i];
    if (quote) {
      current += ch;
      if (ch === quote && inner[i - 1] !== "\\") quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      current += ch;
      continue;
    }
    if (ch === ",") {
      parts.push(current);
      current = "";
      continue;
    }
    current += ch;
  }
  if (current.trim().length > 0) parts.push(current);
  return parts.map((p) => p.trim()).filter((p) => p.length > 0);
}

function parseScalar(raw: string): FrontmatterValue {
  const text = raw.trim();
  if (text.length === 0) return null;
  if (text.startsWith("[") && text.endsWith("]")) {
    return splitInline(text.slice(1, -1)).map(parseScalar);
  }
  // Las comillas ganan: "null" entre comillas es el texto, no el vacío.
  if (text[0] === '"' || text[0] === "'") return unquote(text);
  if (text === "null" || text === "~") return null;
  if (text === "true") return true;
  if (text === "false") return false;
  // Solo números "limpios": una fecha 2026-12-01 NO es un número, y un id de
  // TikTok de 19 dígitos perdería precisión como Number — se queda string.
  if (/^-?\d{1,15}(\.\d+)?$/.test(text)) return Number(text);
  return text;
}

export interface ParsedNote {
  frontmatter: Frontmatter;
  /** el resto de la nota, por si hace falta buscar algo en la prosa. */
  body: string;
}

/**
 * Separa el frontmatter del cuerpo. Devuelve `null` si la nota no abre con
 * `---` (en el vault hay notas sin frontmatter).
 */
export function parseNote(text: string): ParsedNote | null {
  const normalized = text.replace(/\r\n/g, "\n");
  if (!normalized.startsWith("---\n")) return null;
  const end = normalized.indexOf("\n---", 3);
  if (end === -1) return null;

  const head = normalized.slice(4, end);
  const body = normalized.slice(end + 4).replace(/^\n/, "");

  const root: Frontmatter = {};
  // Pila de contenedores abiertos por indentación: [sangría, objeto].
  const stack: { indent: number; node: Frontmatter }[] = [
    { indent: -1, node: root },
  ];

  for (const line of head.split("\n")) {
    if (line.trim().length === 0 || line.trimStart().startsWith("#")) continue;
    const indent = line.length - line.trimStart().length;
    // Letras Unicode: una clave como `reacción:` que no se entendiera dejaría
    // abierto el mapa anterior y sus hijos caerían dentro de él.
    const match = /^([\p{L}\p{N}_-]+):(.*)$/u.exec(line.trim());
    if (!match) continue; // línea que no entendemos: se ignora, no se aborta

    while (stack.length > 1 && indent <= stack[stack.length - 1].indent) {
      stack.pop();
    }
    const parent = stack[stack.length - 1].node;
    const [, key, rest] = match;
    if (rest.trim().length === 0) {
      // Clave sin valor: abre un mapa anidado (`stats:`).
      const node: Frontmatter = {};
      parent[key] = node;
      stack.push({ indent, node });
    } else {
      parent[key] = parseScalar(rest);
    }
  }

  return { frontmatter: root, body };
}

/** Lee una ruta anidada (`stats.tiktok.id`) sin reventar si falta un tramo. */
export function readPath(
  data: Frontmatter,
  path: string,
): FrontmatterValue | undefined {
  let node: FrontmatterValue | undefined = data;
  for (const key of path.split(".")) {
    if (node === null || typeof node !== "object" || Array.isArray(node)) {
      return undefined;
    }
    node = node[key];
  }
  return node;
}

/** Valor como string no vacío, o null (los números se vuelven string). */
export function asString(value: FrontmatterValue | undefined): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value === "string") return value.trim() === "" ? null : value.trim();
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return null;
}
