import { describe, expect, test } from "bun:test";
import type { VideoWithMetrics } from "./insights";
import {
  bestBucket,
  captionStats,
  postingCadence,
  summarize,
  viewsByDuration,
} from "./insights";

/** Video mínimo para tests; solo importan los campos que cada función lee. */
function row(overrides: {
  views?: number;
  likes?: number;
  comments?: number;
  shares?: number;
  durationSeconds?: number | null;
  caption?: string | null;
}): VideoWithMetrics {
  return {
    video: {
      platform: "tiktok",
      externalId: "x",
      caption: overrides.caption ?? null,
      hashtags: [],
      publishedAt: new Date("2026-01-01T00:00:00Z"),
      url: null,
      durationSeconds: overrides.durationSeconds ?? null,
    },
    metrics: {
      platform: "tiktok",
      externalId: "x",
      views: overrides.views ?? 0,
      likes: overrides.likes ?? 0,
      comments: overrides.comments ?? 0,
      shares: overrides.shares ?? 0,
      saved: null,
      capturedAt: new Date("2026-02-01T00:00:00Z"),
    },
  };
}

describe("summarize.weightedEngagement", () => {
  test("weights by audience instead of averaging ratios", () => {
    const rows = [
      row({ views: 100, likes: 50 }), // 50% rate, tiny video
      row({ views: 100_000, likes: 1000 }), // 1% rate, big video
    ];
    const s = summarize(rows);
    // Promedio simple: (0.5 + 0.01) / 2 = 25.5% — dominado por el video chico.
    expect(s.avgEngagement).toBeCloseTo(0.255);
    // Ponderado: 1050 / 100100 ≈ 1.05% — refleja la audiencia real.
    expect(s.weightedEngagement).toBeCloseTo(1050 / 100_100);
  });
});

describe("viewsByDuration", () => {
  test("buckets by duration and skips videos without one", () => {
    const buckets = viewsByDuration([
      row({ durationSeconds: 15, views: 1000 }),
      row({ durationSeconds: 30, views: 2000 }),
      row({ durationSeconds: 35, views: 4000 }),
      row({ durationSeconds: null, views: 99_999 }), // IG: sin duración
    ]);
    expect(buckets[0]).toEqual({
      label: "< 20 s",
      avgViews: 1000,
      medianViews: 1000,
      count: 1,
    });
    expect(buckets[1]).toEqual({
      label: "20–40 s",
      avgViews: 3000,
      medianViews: 3000,
      count: 2,
    });
    expect(buckets[3].count).toBe(0);
  });
});

describe("bestBucket", () => {
  const bucket = (label: string, views: number[]) => ({
    label,
    avgViews: views.length ? views.reduce((a, b) => a + b, 0) / views.length : 0,
    medianViews: views.length
      ? [...views].sort((a, b) => a - b)[Math.floor((views.length - 1) / 2)]
      : 0,
    count: views.length,
  });

  test("a single viral no longer wins the bucket", () => {
    // Esto es el caso real que hacía decir "mejor hora: domingo 1:00": una
    // franja con un solo video viral le ganaba a otra sólida y repetida.
    const buckets = [
      bucket("1:00", [500_000]), // un viral suelto
      bucket("19:00", [9000, 11_000, 10_000, 12_000]),
    ];
    expect(bestBucket(buckets)?.label).toBe("19:00");
    // Con el promedio de antes habría ganado la 1:00.
    expect(buckets[0].avgViews).toBeGreaterThan(buckets[1].avgViews);
  });

  test("falls back to thin buckets instead of returning nothing", () => {
    const buckets = [bucket("3:00", []), bucket("12:00", [700])];
    expect(bestBucket(buckets)?.label).toBe("12:00");
    expect(bestBucket([bucket("3:00", [])])).toBeUndefined();
  });
});

describe("captionStats", () => {
  test("measures the text before hashtags, question and emoji", () => {
    const rows = [
      row({ caption: "#solo #tags", views: 100 }),
      row({ caption: "¿Subes o bajas de elo? #lol", views: 300 }),
      row({ caption: "Corto 🔥 #x", views: 500 }),
    ];
    const stats = new Map(captionStats(rows).map((s) => [s.label, s]));
    expect(stats.get("Sin texto (solo hashtags)")?.count).toBe(1);
    expect(stats.get("Corto (≤ 50)")?.count).toBe(2);
    expect(stats.get("Con pregunta")?.avgViews).toBe(300);
    expect(stats.get("Con emoji")?.avgViews).toBe(500);
  });
});

describe("postingCadence", () => {
  const post = (accountId: string, iso: string, views: number): VideoWithMetrics => {
    const r = row({ views });
    return { ...r, video: { ...r.video, accountId, publishedAt: new Date(iso) } };
  };

  test("mide el espaciado dentro de cada cuenta, no entre cuentas", () => {
    // Dos cuentas de TikTok que publican cada 4 días, desfasadas un día. Por
    // plataforma saldrían gaps de 1 y 3 días que nadie publicó así.
    const rows = [
      post("a", "2026-11-01T18:00:00Z", 100),
      post("b", "2026-11-02T18:00:00Z", 10),
      post("a", "2026-11-05T18:00:00Z", 200),
      post("b", "2026-11-06T18:00:00Z", 20),
    ];
    const byLabel = Object.fromEntries(postingCadence(rows).map((b) => [b.label, b]));
    expect(byLabel["4+ días"].count).toBe(2);
    expect(byLabel["4+ días"].avgViews).toBe(110); // (200 + 20) / 2
    expect(byLabel["1 día"].count).toBe(0);
    expect(byLabel["2–3 días"].count).toBe(0);
  });
});
