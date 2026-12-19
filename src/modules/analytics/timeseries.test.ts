import { describe, expect, test } from "bun:test";
import {
  benchmarkAgainstCohort,
  initialVelocity,
  isBreakout,
  median,
  weeklyCohort,
  medianCurve,
  medianViewsAt,
  medianViewsAtHours,
  toAgePoints,
  viewsAtAge,
  viewsAtAgeHours,
  type AgePoint,
} from "./timeseries";

const pub = new Date("2026-01-01T00:00:00Z");
const day = (n: number) => new Date(pub.getTime() + n * 86_400_000);

describe("toAgePoints", () => {
  test("computes age in days and sorts ascending", () => {
    const points = toAgePoints(pub, [
      { capturedAt: day(5), views: 500 },
      { capturedAt: day(1), views: 100 },
    ]);
    expect(points).toEqual([
      { ageDays: 1, views: 100 },
      { ageDays: 5, views: 500 },
    ]);
  });

  test("drops snapshots captured before publish", () => {
    const points = toAgePoints(pub, [{ capturedAt: day(-2), views: 10 }]);
    expect(points).toHaveLength(0);
  });
});

describe("viewsAtAge", () => {
  const points: AgePoint[] = [
    { ageDays: 2, views: 1000 },
    { ageDays: 9, views: 8000 },
  ];

  test("interpolates linearly between bracketing snapshots", () => {
    // age 7 is 5/7 of the way from day 2 to day 9: 1000 + (5/7)*7000 = 6000
    expect(viewsAtAge(points, 7)).toBe(6000);
  });

  test("returns the exact value when a snapshot lands on the target", () => {
    expect(viewsAtAge([{ ageDays: 7, views: 4200 }], 7)).toBe(4200);
  });

  test("returns null when the video is younger than the target (no upper bracket)", () => {
    expect(viewsAtAge([{ ageDays: 1, views: 300 }], 7)).toBeNull();
  });

  test("returns null when tracking started too late (no lower bracket)", () => {
    // First real snapshot already at age 10 → can't reconstruct day 7 honestly.
    expect(viewsAtAge([{ ageDays: 10, views: 9000 }], 7)).toBeNull();
  });

  test("returns null for an empty series", () => {
    expect(viewsAtAge([], 7)).toBeNull();
  });
});

describe("initialVelocity", () => {
  test("views per day over the first window", () => {
    // last snapshot within 3 days is day 2 with 900 views → 450/day
    expect(
      initialVelocity([
        { ageDays: 1, views: 500 },
        { ageDays: 2, views: 900 },
        { ageDays: 9, views: 8000 },
      ]),
    ).toBe(450);
  });

  test("returns null when the early window was missed", () => {
    expect(initialVelocity([{ ageDays: 5, views: 4000 }])).toBeNull();
  });

  test("returns null for an empty series", () => {
    expect(initialVelocity([])).toBeNull();
  });
});

/** Serie sintética lineal: `rate` vistas/día, snapshots en los días dados. */
function linear(rate: number, days: number[]): AgePoint[] {
  return days.map((d) => ({ ageDays: d, views: rate * d }));
}

// Cohorte de 4 videos con tasas 100/200/300/400 → mediana 250/día.
const COHORT: AgePoint[][] = [100, 200, 300, 400].map((rate) =>
  linear(rate, [1, 5, 10]),
);

describe("median", () => {
  test("odd and even lengths", () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([1, 2, 3, 4])).toBe(2.5);
  });

  test("null for empty", () => {
    expect(median([])).toBeNull();
  });
});

describe("medianViewsAt", () => {
  test("median of interpolated cohort values", () => {
    expect(medianViewsAt(COHORT, 5)).toBe(250 * 5);
  });

  test("null when fewer than minCohort videos bracket the age", () => {
    // A los 20 días ningún video del cohorte tiene snapshot superior.
    expect(medianViewsAt(COHORT, 20)).toBeNull();
    // Con solo 3 series y minCohort=4 tampoco alcanza.
    expect(medianViewsAt(COHORT.slice(0, 3), 5)).toBeNull();
  });
});

describe("medianCurve", () => {
  test("builds the typical curve and stops where the cohort thins out", () => {
    const curve = medianCurve(COHORT, 15);
    expect(curve[0]).toEqual({ ageDays: 1, views: 250 });
    expect(curve[curve.length - 1]).toEqual({ ageDays: 10, views: 2500 });
    expect(curve).toHaveLength(10);
  });
});

describe("benchmarkAgainstCohort / isBreakout", () => {
  test("compares at the largest common age and computes the multiple", () => {
    // Video a 600/día, con snapshots hasta el día 8 → compara a los 8 días.
    const video = linear(600, [1, 4, 8]);
    const result = benchmarkAgainstCohort(video, COHORT);
    expect(result).toEqual({
      multiple: 600 / 250,
      atAgeDays: 8,
      videoViews: 4800,
      medianViews: 2000,
    });
    expect(isBreakout(video, COHORT)).toBe(true);
  });

  test("a typical video is not a breakout", () => {
    const video = linear(260, [1, 4, 8]);
    expect(isBreakout(video, COHORT)).toBe(false);
  });

  test("null when there is no common age or the cohort is thin", () => {
    // Trackeado tan tarde (día 20+) que el cohorte ya no llega a esa edad.
    const late = [{ ageDays: 20, views: 5000 }];
    expect(benchmarkAgainstCohort(late, COHORT)).toBeNull();
    // Y con cohorte insuficiente tampoco hay comparación.
    const video = linear(600, [1, 4, 8]);
    expect(benchmarkAgainstCohort(video, COHORT.slice(0, 2))).toBeNull();
  });

  test("a snapshot landing exactly on an age counts as real data", () => {
    // Primer snapshot justo al día 6: es un valor observado, se compara ahí.
    const result = benchmarkAgainstCohort([{ ageDays: 6, views: 5000 }], COHORT);
    expect(result?.atAgeDays).toBe(6);
    expect(result?.medianViews).toBe(1500);
  });
});

describe("weeklyCohort", () => {
  const pts = (views: number) => [{ ageDays: 7, views }];
  const member = (key: string, weekKey: string, views: number) => ({
    key,
    weekKey,
    points: pts(views),
  });

  const all = [
    member("a", "2026-08-03", 100),
    member("b", "2026-08-03", 200),
    member("c", "2026-08-03", 300),
    member("d", "2026-08-03", 400),
    member("e", "2026-08-03", 500),
    member("vieja1", "2026-07-06", 10),
    member("vieja2", "2026-07-06", 20),
  ];

  test("usa solo la misma semana y excluye al propio video", () => {
    const { cohort, scope } = weeklyCohort({ key: "a", weekKey: "2026-08-03" }, all);
    expect(scope).toBe("week");
    // 5 de esa semana menos él mismo = 4; ninguno de julio.
    expect(cohort).toHaveLength(4);
    expect(cohort.flat().map((p) => p.views).sort((x, y) => x - y)).toEqual([
      200, 300, 400, 500,
    ]);
  });

  test("cae al catálogo completo si su semana no junta minCohort", () => {
    const { cohort, scope } = weeklyCohort(
      { key: "vieja1", weekKey: "2026-07-06" },
      all,
    );
    // Su semana solo tiene 1 compañero (<4) → respaldo con todo menos él mismo.
    expect(scope).toBe("all");
    expect(cohort).toHaveLength(all.length - 1);
  });

  test("un video de semana desconocida no arrastra a nadie de otra semana", () => {
    const { cohort, scope } = weeklyCohort(
      { key: "nuevo", weekKey: "2026-09-07" },
      all,
    );
    expect(scope).toBe("all"); // su semana está vacía
    expect(cohort).toHaveLength(all.length);
  });
});

describe("viewsAtAgeHours", () => {
  // Una captura diaria a las 08:00. Video de las 12:00 → fotos a 20 h y 44 h.
  const noonVideo: AgePoint[] = [
    { ageDays: 20 / 24, views: 4000 },
    { ageDays: 44 / 24, views: 7000 },
  ];
  // Video de las 19:00 → fotos a 13 h y 37 h. La "misma" edad de 24 h cae en
  // un punto distinto de cada curva: de ahí que haya que decir el hueco.
  const eveningVideo: AgePoint[] = [
    { ageDays: 13 / 24, views: 3000 },
    { ageDays: 37 / 24, views: 6400 },
  ];

  test("interpolates and reports the real gap between snapshots", () => {
    const at = viewsAtAgeHours(noonVideo, 24);
    expect(at).toEqual({
      // 4000 + (4/24) * 3000
      views: 4500,
      lowerHours: 20,
      upperHours: 44,
      spanHours: 24,
      basis: "interpolated",
    });

    const other = viewsAtAgeHours(eveningVideo, 24);
    expect(other?.views).toBe(4558); // 3000 + (11/24) * 3400
    expect(other?.spanHours).toBe(24);
  });

  test("a snapshot exactly at the target needs no interpolation", () => {
    const at = viewsAtAgeHours([{ ageDays: 1, views: 500 }], 24);
    expect(at).toEqual({
      views: 500,
      lowerHours: 24,
      upperHours: 24,
      spanHours: 0,
      basis: "exact",
    });
  });

  test("without a bracket it refuses, unless the publication zero is allowed", () => {
    // Primera foto a las 32 h: no hay nada por debajo de las 24 h.
    const late: AgePoint[] = [{ ageDays: 32 / 24, views: 1000 }];
    expect(viewsAtAgeHours(late, 24)).toBeNull();

    const withOrigin = viewsAtAgeHours(late, 24, { useOrigin: true });
    expect(withOrigin).toEqual({
      views: 750, // recta desde (0, 0): estimado a la baja, por eso va marcado
      lowerHours: 0,
      upperHours: 32,
      spanHours: 32,
      basis: "origin",
    });
  });

  test("beyond the last snapshot there is nothing to interpolate", () => {
    expect(viewsAtAgeHours(noonVideo, 168)).toBeNull();
    expect(viewsAtAgeHours(noonVideo, 168, { useOrigin: true })).toBeNull();
    expect(viewsAtAgeHours([], 24, { useOrigin: true })).toBeNull();
  });

  test("medianViewsAtHours reports counted and missing instead of guessing", () => {
    const group: AgePoint[][] = [
      noonVideo,
      eveningVideo,
      [{ ageDays: 20 / 24, views: 1000 }, { ageDays: 44 / 24, views: 1600 }],
      [{ ageDays: 20 / 24, views: 2000 }, { ageDays: 44 / 24, views: 2600 }],
      [{ ageDays: 32 / 24, views: 9999 }], // sin corchete a las 24 h
    ];
    const res = medianViewsAtHours(group, 24);
    expect(res.counted).toBe(4);
    expect(res.missing).toBe(1);
    expect(res.median).toBe((2100 + 4500) / 2);

    // Por debajo del mínimo no hay mediana honesta.
    expect(medianViewsAtHours(group, 24, { minGroup: 5 }).median).toBeNull();
  });
});
