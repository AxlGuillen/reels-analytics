import { describe, expect, test } from "bun:test";
import { audienceByHour } from "./activity";

describe("audienceByHour", () => {
  // 2026-11-30 es lunes; 2026-11-28 es sábado.
  const rows = [
    { day: "2026-11-30", hour: 20, activeFollowers: 4272 },
    { day: "2026-11-30", hour: 12, activeFollowers: 3957 },
    { day: "2026-12-01", hour: 20, activeFollowers: 4228 },
    { day: "2026-12-01", hour: 12, activeFollowers: 3999 },
    { day: "2026-11-28", hour: 11, activeFollowers: 4100 },
    { day: "2026-11-28", hour: 20, activeFollowers: 4000 },
  ];

  test("averages weekday and weekend separately and finds each peak", () => {
    const a = audienceByHour(rows);
    expect(a.days).toBe(3);
    expect(a.firstDay).toBe("2026-11-28");
    expect(a.lastDay).toBe("2026-12-01");
    expect(a.hours[20]).toMatchObject({ weekday: 4250, weekend: 4000 });
    expect(a.hours[12]).toMatchObject({ weekday: 3978, weekend: null });
    expect(a.peak).toEqual({ weekday: 20, weekend: 11, all: 20 });
  });

  test("relativeToPeak is 1 at the peak and a fraction elsewhere", () => {
    const a = audienceByHour(rows);
    expect(a.hours[20]!.relativeToPeak).toBe(1);
    expect(a.hours[12]!.relativeToPeak).toBeCloseTo(3978 / 4167, 2);
    expect(a.hours[3]!.relativeToPeak).toBeNull();
  });

  test("no data", () => {
    const a = audienceByHour([]);
    expect(a.days).toBe(0);
    expect(a.peak).toEqual({ weekday: null, weekend: null, all: null });
  });
});
