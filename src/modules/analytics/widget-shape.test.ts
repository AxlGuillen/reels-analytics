import { describe, expect, test } from "bun:test";
import { buildWidgetPayload, WIDGET_READINGS } from "./widget-shape";

const TZ = "America/Mexico_City";
/** Lectura a las 08:00 de CDMX (14:00 UTC). */
const at = (day: string, followers: number | null, hour = "14:22") => ({
  capturedAt: `${day}T${hour}:00Z`,
  followers,
});
const range = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) =>
    at(`2026-12-${String(from + i).padStart(2, "0")}`, (from + i) * 10),
  );

describe("buildWidgetPayload", () => {
  test("15 lecturas seguidas que terminan en el último día", () => {
    const p = buildWidgetPayload([{ id: "a", nombre: "A", points: range(10, 30) }], TZ);
    expect(p.fecha).toBe("2026-12-30");
    expect(p.canales[0].seguidores).toHaveLength(WIDGET_READINGS);
    expect(p.canales[0].seguidores[0]).toBe(160);
    expect(p.canales[0].seguidores.at(-1)).toBe(300);
  });

  test("un hueco repite la lectura anterior y no mueve los demás días", () => {
    const points = range(10, 30).filter((x) => !x.capturedAt.startsWith("2026-12-28"));
    const { seguidores } = buildWidgetPayload([{ id: "a", nombre: "A", points }], TZ).canales[0];
    expect(seguidores.slice(-4)).toEqual([270, 270, 290, 300]);
  });

  test("un canal atrasado se alinea al día del más reciente", () => {
    const p = buildWidgetPayload(
      [
        { id: "a", nombre: "A", points: range(10, 30) },
        { id: "b", nombre: "B", points: range(10, 29) },
      ],
      TZ,
    );
    expect(p.canales[1].seguidores.slice(-2)).toEqual([290, 290]);
  });

  test("un canal nuevo no inventa seguidores antes de su primera lectura", () => {
    const { seguidores } = buildWidgetPayload(
      [{ id: "a", nombre: "A", points: range(28, 30) }],
      TZ,
    ).canales[0];
    expect(seguidores).toHaveLength(WIDGET_READINGS);
    expect(new Set(seguidores.slice(0, 13))).toEqual(new Set([280]));
  });

  test("la captura de la noche no reemplaza a la de la mañana", () => {
    const points = [...range(10, 30), at("2026-12-31", 999, "02:00")]; // 30 dic 20:00 CDMX
    const p = buildWidgetPayload([{ id: "a", nombre: "A", points }], TZ);
    expect(p.fecha).toBe("2026-12-30");
    expect(p.canales[0].seguidores.at(-1)).toBe(300);
  });

  test("un canal sin lecturas falla en vez de publicar ceros", () => {
    expect(() =>
      buildWidgetPayload([{ id: "a", nombre: "A", points: [at("2026-12-30", null)] }], TZ),
    ).toThrow("a");
  });
});
