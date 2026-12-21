import { afterEach, describe, expect, test } from "bun:test";
import { fetchMediaInsights, InstagramApiError, resetInsightsFallback } from "./api";
import { toVideoMetrics } from "./mappers";

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
  resetInsightsFallback();
});

/** Respuesta de insights con forma real de la Graph API. */
function insights(values: Record<string, number>) {
  return {
    data: Object.entries(values).map(([name, value]) => ({ name, values: [{ value }] })),
  };
}

/** fetch falso: devuelve `respond(metricas)` y anota cada lista pedida. */
function mockFetch(respond: (metrics: string[]) => { status: number; body: unknown }) {
  const asked: string[][] = [];
  globalThis.fetch = (async (input: string | URL) => {
    const metrics = new URL(String(input)).searchParams.get("metric")!.split(",");
    asked.push(metrics);
    const { status, body } = respond(metrics);
    return new Response(JSON.stringify(body), { status });
  }) as typeof fetch;
  return asked;
}

describe("fetchMediaInsights", () => {
  test("asks base + extra metrics in ONE call", async () => {
    const asked = mockFetch(() => ({
      status: 200,
      body: insights({ views: 3026, reach: 2379, ig_reels_avg_watch_time: 40900 }),
    }));
    const out = await fetchMediaInsights("t", "m1");
    expect(asked).toHaveLength(1);
    expect(asked[0]).toContain("views");
    expect(asked[0]).toContain("reach");
    expect(asked[0]).toContain("ig_reels_avg_watch_time");
    expect(out).toEqual({ views: 3026, reach: 2379, ig_reels_avg_watch_time: 40900 });
  });

  test("a #100 on the extras falls back to the base metrics instead of losing the views", async () => {
    // Lo que pasó con `reposts`: una métrica no soportada tumba la llamada entera.
    const asked = mockFetch((metrics) =>
      metrics.includes("reach")
        ? { status: 400, body: { error: { code: 100, message: "does not support the metrics" } } }
        : { status: 200, body: insights({ views: 10, likes: 2 }) },
    );
    const out = await fetchMediaInsights("t", "m1");
    expect(asked).toHaveLength(2);
    expect(asked[1]).not.toContain("reach");
    expect(out).toEqual({ views: 10, likes: 2 });
  });

  test("once the extras are rejected, later calls skip them (no double cost per Reel)", async () => {
    const asked = mockFetch((metrics) =>
      metrics.includes("reach")
        ? { status: 400, body: { error: { code: 100, message: "does not support the metrics: reach" } } }
        : { status: 200, body: insights({ views: 10 }) },
    );
    await fetchMediaInsights("t", "m1");
    await fetchMediaInsights("t", "m2");
    await fetchMediaInsights("t", "m3");
    // 2 llamadas para el primero (rechazo + base), 1 para cada uno de los demás.
    expect(asked).toHaveLength(4);
  });

  test("a #100 for a deleted media is NOT retried", async () => {
    const asked = mockFetch(() => ({
      status: 400,
      body: {
        error: {
          code: 100,
          message: "Unsupported get request. Object with ID '1' does not exist",
        },
      },
    }));
    await expect(fetchMediaInsights("t", "m1")).rejects.toBeInstanceOf(InstagramApiError);
    expect(asked).toHaveLength(1);
  });

  test("other errors are not retried", async () => {
    const asked = mockFetch(() => ({
      status: 400,
      body: { error: { code: 190, message: "token expired" } },
    }));
    await expect(fetchMediaInsights("t", "m1")).rejects.toBeInstanceOf(InstagramApiError);
    expect(asked).toHaveLength(1);
  });
});

describe("toVideoMetrics", () => {
  test("maps reach and watch time, null when missing", () => {
    const at = new Date("2026-12-03T14:00:00Z");
    const full = toVideoMetrics(
      { id: "m1" },
      {
        views: 3026,
        reach: 2379,
        ig_reels_avg_watch_time: 40900,
        ig_reels_video_view_total_time: 100164444,
      },
      at,
    );
    expect(full.reach).toBe(2379);
    expect(full.avgWatchMs).toBe(40900);
    expect(full.totalWatchMs).toBe(100164444);

    const bare = toVideoMetrics({ id: "m1", like_count: 3 }, {}, at);
    expect(bare.reach).toBeNull();
    expect(bare.avgWatchMs).toBeNull();
    expect(bare.likes).toBe(3);
  });
});
