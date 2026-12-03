import { describe, expect, test } from "bun:test";
import { followerReport, projectFollowers } from "./follower-report";

const at = (iso: string) => new Date(iso);

/** Una lectura diaria a las 14:00 UTC (08:00 CDMX) con `start + perDay * i`. */
function dailyPoints(fromIso: string, days: number, start: number, perDay: number) {
  const t0 = Date.parse(fromIso);
  return Array.from({ length: days }, (_, i) => ({
    capturedAt: new Date(t0 + i * 86_400_000),
    followers: start + perDay * i,
  }));
}

describe("projectFollowers", () => {
  test("projects the goal at the recent pace", () => {
    // 15 lecturas diarias desde 9.000 a +20/día: la última es 9.280.
    const points = dailyPoints("2026-11-01T14:00:00Z", 15, 9_000, 20);
    const p = projectFollowers(points, 10_000, 2, "UTC");
    expect(p).not.toBeNull();
    expect(p!.weeklyPace).toBe(140);
    // último 9.280 → faltan 720 a 20/día = 36 días.
    expect(p!.weeksToGoal).toBe(5.1);
    expect(p!.eta).toBe("2026-12-21");
    expect(p!.observedDays).toBe(14);
  });

  test("no projection when pace is zero or negative", () => {
    const flat = dailyPoints("2026-11-01T14:00:00Z", 15, 9_000, 0);
    const p = projectFollowers(flat, 10_000, 2, "UTC");
    expect(p!.weeklyPace).toBe(0);
    expect(p!.weeksToGoal).toBeNull();
    expect(p!.eta).toBeNull();

    const losing = dailyPoints("2026-11-01T14:00:00Z", 15, 9_000, -3);
    expect(projectFollowers(losing, 10_000, 2, "UTC")!.eta).toBeNull();
  });

  test("no projection without enough history for the window", () => {
    const points = dailyPoints("2026-11-01T14:00:00Z", 10, 9_000, 20);
    expect(projectFollowers(points, 10_000, 2, "UTC")).toBeNull();
    expect(projectFollowers(points.slice(0, 1), 10_000, 2, "UTC")).toBeNull();
  });

  test("goal already reached: pace reported, no ETA", () => {
    const points = dailyPoints("2026-11-01T14:00:00Z", 15, 10_100, 5);
    const p = projectFollowers(points, 10_000, 2, "UTC");
    expect(p!.weeklyPace).toBe(35);
    expect(p!.eta).toBeNull();
  });
});

describe("followerReport", () => {
  // Lunes 2 nov 2026 → dos semanas de lecturas (+10/día).
  const points = dailyPoints("2026-11-02T14:00:00Z", 15, 9_000, 10);
  // Un video publicado el lunes 2: 1.000 vistas a la 1.ª foto, 3.000 a la última.
  const series = [
    {
      publishedAt: at("2026-11-02T03:00:00Z"),
      points: [
        { capturedAt: at("2026-11-02T14:00:00Z"), views: 1_000, likes: 0, comments: 0, shares: 0 },
        { capturedAt: at("2026-11-09T14:00:00Z"), views: 2_000, likes: 0, comments: 0, shares: 0 },
        { capturedAt: at("2026-11-16T14:00:00Z"), views: 3_000, likes: 0, comments: 0, shares: 0 },
      ],
    },
  ];

  test("weekly followers, views and followers per 1k views", () => {
    const r = followerReport({ points, series, timeZone: "UTC" });
    expect(r.current).toBe(9_140);
    expect(r.remaining).toBe(860);
    expect(r.reached).toBe(false);
    expect(r.weeks.map((w) => w.week)).toEqual(["2026-11-02", "2026-11-09"]);
    // Semana del 2: 7 deltas de +10 (2→3 … 8→9) y 2.000 vistas (tramo 0 + 1.ª ventana).
    expect(r.weeks[0]).toEqual({
      week: "2026-11-02",
      followersGained: 70,
      viewsGained: 2_000,
      followersPer1kViews: 35,
    });
    expect(r.weeks[1].followersGained).toBe(70);
    expect(r.weeks[1].viewsGained).toBe(1_000);
    expect(r.weeks[1].followersPer1kViews).toBe(70);
  });

  test("weeks before the first follower reading are dropped", () => {
    const old = [
      {
        publishedAt: at("2025-01-10T03:00:00Z"),
        points: [{ capturedAt: at("2026-11-02T14:00:00Z"), views: 50_000, likes: 0, comments: 0, shares: 0 }],
      },
    ];
    const r = followerReport({ points, series: [...series, ...old], timeZone: "UTC" });
    expect(r.weeks[0].week).toBe("2026-11-02");
  });

  test("both projection windows are reported, null when history is short", () => {
    const r = followerReport({ points, series, timeZone: "UTC" });
    expect(r.projections.map((p) => p.windowWeeks)).toEqual([2, 4]);
    expect(r.projections[0].projection?.weeklyPace).toBe(70);
    expect(r.projections[1].projection).toBeNull();
  });

  test("no readings at all", () => {
    const r = followerReport({ points: [], series: [], timeZone: "UTC" });
    expect(r.current).toBeNull();
    expect(r.remaining).toBeNull();
    expect(r.weeks).toEqual([]);
  });

  test("sinceWeek drops the margin week of a series trimmed by capture date", () => {
    const r = followerReport({ points, series, timeZone: "UTC", sinceWeek: "2026-11-09" });
    expect(r.weeks.map((w) => w.week)).toEqual(["2026-11-09"]);
  });
});
