import { describe, expect, test } from "bun:test";
import { weekKey } from "@/core/lib/datetime";
import {
  buildTimeline,
  gainedByMonth,
  type SnapshotPoint,
  type TimelineSeries,
} from "./timeline";

const snap = (
  iso: string,
  views: number,
  likes = 0,
  comments = 0,
  shares = 0,
): SnapshotPoint => ({ capturedAt: new Date(iso), views, likes, comments, shares });

const video = (publishedAt: string, points: SnapshotPoint[]): TimelineSeries => ({
  publishedAt: new Date(publishedAt),
  points,
});

describe("weekKey", () => {
  test("maps any weekday to that week's Monday", () => {
    // 2026-07-06 es lunes.
    expect(weekKey(new Date("2026-07-06T10:00:00Z"), "UTC")).toBe("2026-07-06");
    expect(weekKey(new Date("2026-07-08T10:00:00Z"), "UTC")).toBe("2026-07-06");
    expect(weekKey(new Date("2026-07-12T23:00:00Z"), "UTC")).toBe("2026-07-06");
    // El domingo anterior pertenece a la semana previa.
    expect(weekKey(new Date("2026-07-05T10:00:00Z"), "UTC")).toBe("2026-06-29");
  });
});

describe("buildTimeline", () => {
  // Tres videos publicados el 6 y el 7, con capturas diarias a las 08:00.
  // Dos reglas de atribución en juego:
  //  - el tramo publicación → 1.ª captura va al día de la PUBLICACIÓN;
  //  - los demás deltas, al día donde INICIA la ventana (la captura anterior).
  const series: TimelineSeries[] = [
    video("2026-07-06T15:00:00Z", [
      snap("2026-07-07T08:00:00Z", 300, 25, 2, 1), // tramo 0 → día 6
      snap("2026-07-08T08:00:00Z", 350, 30), // +50v +5l -2c -1s → día 7
    ]),
    video("2026-07-06T20:00:00Z", [
      snap("2026-07-07T08:00:00Z", 40), // tramo 0 → día 6
      snap("2026-07-08T08:00:00Z", 90), // +50 → día 7
    ]),
    // Una sola foto: antes aportaba CERO vistas a la línea de tiempo.
    video("2026-07-07T15:00:00Z", [snap("2026-07-08T08:00:00Z", 70, 7)]),
  ];

  const input = {
    publishedAt: [
      new Date("2026-07-06T15:00:00Z"),
      new Date("2026-07-06T20:00:00Z"),
      new Date("2026-07-07T15:00:00Z"),
    ],
    series,
    followerDeltas: [
      { day: "2026-07-07", delta: 12 },
      { day: "2026-07-08", delta: -2 },
    ],
  };

  test("daily buckets: published counts, metric deltas, follower gains", () => {
    const t = buildTimeline(input, "day", "UTC");
    expect(t.map((b) => b.bucket)).toEqual(["2026-07-06", "2026-07-07", "2026-07-08"]);

    const day6 = t[0];
    expect(day6).toMatchObject({
      videosPublished: 2,
      // Tramo 0 de los dos videos publicados ese día: 300 + 40.
      viewsGained: 340,
      viewsGainedEstimated: 340,
      likesGained: 25,
      commentsGained: 2,
      sharesGained: 1,
    });
    expect(day6.followersGained).toBeNull(); // sin observación ese día

    const day7 = t[1];
    expect(day7).toMatchObject({
      videosPublished: 1,
      // 50 + 50 de las ventanas 7→8, más el tramo 0 (70) del video del día 7.
      viewsGained: 170,
      viewsGainedEstimated: 70,
      likesGained: 12,
      commentsGained: -2,
      sharesGained: -1,
      followersGained: 12,
    });

    const day8 = t[2];
    expect(day8.viewsGained).toBe(0); // ninguna ventana ni publicación inicia el día 8
    expect(day8.followersGained).toBe(-2);
  });

  test("the first snapshot counts: total gained == sum of latest views", () => {
    // El invariante que faltaba y que habría cazado el bug de dic 2026: lo que
    // la línea de tiempo reparte en periodos tiene que ser TODO lo acumulado
    // por el catálogo. Con el bucle arrancando en el 2.º snapshot daba 170.
    const total = buildTimeline(input, "day", "UTC").reduce(
      (sum, b) => sum + b.viewsGained,
      0,
    );
    const latest = series.reduce((sum, v) => sum + v.points.at(-1)!.views, 0);
    expect(total).toBe(latest);
    expect(total).toBe(510);
  });

  test("video published and first captured the same day lands in that day", () => {
    const t = buildTimeline(
      {
        publishedAt: [new Date("2026-07-06T02:00:00Z")],
        series: [video("2026-07-06T02:00:00Z", [snap("2026-07-06T08:00:00Z", 120)])],
        followerDeltas: [],
      },
      "day",
      "UTC",
    );
    expect(t).toHaveLength(1);
    expect(t[0]).toMatchObject({
      bucket: "2026-07-06",
      videosPublished: 1,
      viewsGained: 120,
      viewsGainedEstimated: 120,
    });
  });

  test("publication after the first photo falls back to the photo's bucket", () => {
    // Reloj raro de la plataforma: el tramo 0 nunca se atribuye al futuro.
    const t = buildTimeline(
      {
        publishedAt: [],
        series: [video("2026-07-09T10:00:00Z", [snap("2026-07-08T08:00:00Z", 90)])],
        followerDeltas: [],
      },
      "day",
      "UTC",
    );
    expect(t.map((b) => b.bucket)).toEqual(["2026-07-08"]);
    expect(t[0].viewsGained).toBe(90);
  });

  test("weekly buckets roll everything into the Monday key", () => {
    const t = buildTimeline(input, "week", "UTC");
    expect(t).toHaveLength(1);
    expect(t[0]).toMatchObject({
      bucket: "2026-07-06",
      videosPublished: 3,
      viewsGained: 510,
      viewsGainedEstimated: 410,
      followersGained: 10,
    });
  });

  test("monthly buckets use YYYY-MM keys", () => {
    const t = buildTimeline(input, "month", "UTC");
    expect(t).toHaveLength(1);
    expect(t[0].bucket).toBe("2026-07");
    expect(t[0].likesGained).toBe(37);
  });

  test("empty input yields no buckets", () => {
    expect(
      buildTimeline({ publishedAt: [], series: [], followerDeltas: [] }, "day", "UTC"),
    ).toEqual([]);
  });

  test("a series without points is ignored", () => {
    expect(
      buildTimeline(
        {
          publishedAt: [new Date("2026-07-06T15:00:00Z")],
          series: [video("2026-07-06T15:00:00Z", [])],
          followerDeltas: [],
        },
        "day",
        "UTC",
      ),
    ).toEqual([
      {
        bucket: "2026-07-06",
        videosPublished: 1,
        viewsGained: 0,
        likesGained: 0,
        commentsGained: 0,
        sharesGained: 0,
        viewsGainedEstimated: 0,
        followersGained: null,
      },
    ]);
  });
});

describe("gainedByMonth", () => {
  test("sums per-month deltas, first snapshot included and reported apart", () => {
    const result = gainedByMonth(
      [
        video("2026-06-27T12:00:00Z", [
          snap("2026-06-28T12:00:00Z", 1000), // tramo 0 → junio
          snap("2026-06-30T12:00:00Z", 1500), // +500, ventana abre el 28 → junio
          snap("2026-07-02T12:00:00Z", 2500), // +1000, ventana abre el 30 → junio
        ]),
        video("2026-06-30T12:00:00Z", [
          snap("2026-07-01T12:00:00Z", 100), // tramo 0 → junio
          snap("2026-07-03T12:00:00Z", 300), // +200, ventana abre el 1 jul → julio
        ]),
      ],
      "UTC",
    );
    expect(result).toEqual([
      {
        month: "2026-06",
        label: expect.stringContaining("2026"),
        gained: 2600,
        estimated: 1100,
      },
      {
        month: "2026-07",
        label: expect.stringContaining("2026"),
        gained: 200,
        estimated: 0,
      },
    ]);
    // Todo lo acumulado por el catálogo queda repartido en algún mes.
    expect(result.reduce((s, m) => s + m.gained, 0)).toBe(2500 + 300);
  });

  test("empty input yields no months", () => {
    expect(gainedByMonth([], "UTC")).toEqual([]);
  });
});
