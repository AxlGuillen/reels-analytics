import { describe, expect, test } from "bun:test";
import {
  parseCsv,
  parseHour,
  parseNumber,
  parseStudioDate,
  parseStudioSheet,
  StudioFormatError,
} from "./parse";

// Las fixtures imitan lo que se sabe de las descargas (dic 2026), no archivos
// reales: el día que llegue uno, se agrega aquí como caso.
const REF = new Date("2026-12-01T18:00:00Z");

describe("parseCsv", () => {
  test("quotes, escaped quotes, CRLF and BOM", () => {
    const text = '﻿Date,Video Views\r\n"November 30","1,234"\r\n"Dec ""1""",5\r\n\r\n';
    expect(parseCsv(text)).toEqual([
      ["Date", "Video Views"],
      ["November 30", "1,234"],
      ['Dec "1"', "5"],
    ]);
  });
});

describe("parseNumber", () => {
  test("thousands separators, decimals and percentages", () => {
    expect(parseNumber("1,234")).toBe(1234);
    expect(parseNumber("1.234.567")).toBe(1234567);
    expect(parseNumber("1,234.5")).toBe(1234.5);
    expect(parseNumber("1.234,5")).toBe(1234.5);
    expect(parseNumber("12.5%")).toBe(0.125);
    expect(parseNumber("33,6%")).toBeCloseTo(0.336);
    expect(parseNumber("-3")).toBe(-3);
    expect(parseNumber(42)).toBe(42);
    expect(parseNumber("--")).toBeNull();
    expect(parseNumber("abc")).toBeNull();
  });
});

describe("parseStudioDate", () => {
  test("explicit formats", () => {
    expect(parseStudioDate("2026-11-30", REF)).toBe("2026-11-30");
    expect(parseStudioDate("11/30/2026", REF)).toBe("2026-11-30");
    expect(parseStudioDate("30/11/2026", REF)).toBe("2026-11-30");
    expect(parseStudioDate("Nov 30, 2026", REF)).toBe("2026-11-30");
    expect(parseStudioDate("30 de noviembre de 2026", REF)).toBe("2026-11-30");
    expect(parseStudioDate(new Date(Date.UTC(2026, 10, 30)), REF)).toBe("2026-11-30");
    expect(parseStudioDate(46356, REF)).toBe("2026-11-30"); // serie de Excel
  });

  test("missing year: the latest date not after the download", () => {
    expect(parseStudioDate("November 30", REF)).toBe("2026-11-30");
    expect(parseStudioDate("30 de noviembre", REF)).toBe("2026-11-30");
    expect(parseStudioDate("December 1", REF)).toBe("2026-12-01");
    // Descarga del 2 de enero: "December 30" es del año anterior.
    expect(parseStudioDate("December 30", new Date("2027-01-02T12:00:00Z"))).toBe("2026-12-30");
  });

  test("garbage and impossible dates", () => {
    expect(parseStudioDate("Total", REF)).toBeNull();
    expect(parseStudioDate("2026-02-30", REF)).toBeNull();
    expect(parseStudioDate(undefined, REF)).toBeNull();
  });
});

describe("parseHour", () => {
  test("24h, am/pm and Spanish p. m.", () => {
    expect(parseHour("20")).toBe(20);
    expect(parseHour("20:00")).toBe(20);
    expect(parseHour("8 PM")).toBe(20);
    expect(parseHour("8:00 p. m.")).toBe(20);
    expect(parseHour("12 AM")).toBe(0);
    expect(parseHour(7)).toBe(7);
    expect(parseHour("25")).toBeNull();
  });
});

describe("parseStudioSheet", () => {
  test("overview in English, with a title row above the headers", () => {
    const t = parseStudioSheet(
      "Overview.csv",
      [
        ["Overview — last 28 days"],
        ["Date", "Video Views", "Profile Views", "Likes", "Comments", "Shares"],
        ["November 29", "3,210", "45", "300", "12", "9"],
        ["November 30", "4,100", "51", "320", "8", "11"],
        ["Total", "7,310", "96", "620", "20", "20"],
      ],
      REF,
    );
    expect(t.kind).toBe("overview");
    expect(t.skipped).toBe(1);
    expect(t.rows[1]).toEqual({
      date: "2026-11-30",
      views: 4100,
      profile_views: 51,
      likes: 320,
      comments: 8,
      shares: 11,
    });
  });

  test("overview in Spanish", () => {
    const t = parseStudioSheet(
      "Resumen.xlsx",
      [
        ["Fecha", "Visualizaciones de videos", "Visualizaciones del perfil", "Me gusta", "Comentarios", "Compartidos"],
        ["30 de noviembre", "4.100", "51", "320", "8", "11"],
      ],
      REF,
    );
    expect(t.kind).toBe("overview");
    expect(t.rows[0]!.views).toBe(4100);
    expect(t.rows[0]!.profile_views).toBe(51);
  });

  test("viewers and followers", () => {
    const viewers = parseStudioSheet(
      "Viewers.csv",
      [
        ["Date", "Total Viewers", "New Viewers", "Returning Viewers"],
        ["November 30", "2,000", "340", "1,660"],
      ],
      REF,
    );
    expect(viewers.kind).toBe("viewers");
    expect(viewers.rows[0]).toEqual({
      date: "2026-11-30",
      total_viewers: 2000,
      new_viewers: 340,
      returning_viewers: 1660,
    });

    const followers = parseStudioSheet(
      "FollowerHistory.csv",
      [
        ["Date", "Followers", "Difference in followers from previous day"],
        ["November 30", "9,474", "3"],
      ],
      REF,
    );
    expect(followers.kind).toBe("followers");
    expect(followers.rows[0]).toEqual({ date: "2026-11-30", followers: 9474, followers_gained: 3 });
  });

  test("follower activity is not mistaken for followers ('Active followers' ≠ 'Followers')", () => {
    const t = parseStudioSheet(
      "FollowerActivity.csv",
      [
        ["Date", "Hour", "Active followers"],
        ["November 30", "20", "4,272"],
        ["November 30", "21", "4,100"],
      ],
      REF,
    );
    expect(t.kind).toBe("follower_activity");
    expect(t.rows[0]).toEqual({ date: "2026-11-30", hour: 20, active_followers: 4272 });
  });

  test("gender and territories", () => {
    const g = parseStudioSheet("FollowerGender.csv", [["Gender", "Distribution"], ["Male", "87%"], ["Female", "13%"]], REF);
    expect(g.kind).toBe("gender");
    expect(g.rows).toEqual([
      { gender: "Male", share: 0.87 },
      { gender: "Female", share: 0.13 },
    ]);
    const t = parseStudioSheet("FollowerTopTerritories.csv", [["Top territories", "Distribution"], ["Mexico", "33.6%"]], REF);
    expect(t.kind).toBe("territories");
    expect(t.rows[0]!.share).toBeCloseTo(0.336);
  });

  test("an unknown file fails loudly listing the headers it found", () => {
    expect(() =>
      parseStudioSheet("Content.csv", [["Video title", "Post time"], ["x", "y"]], REF),
    ).toThrow(StudioFormatError);
    expect(() =>
      parseStudioSheet("Overview.csv", [["Fecha", "Algo raro"], ["30 de noviembre", "1"]], REF),
    ).toThrow('"Algo raro"');
  });
});


describe("QA dic 2026: casos que escribían datos equivocados en silencio", () => {
  test("DD/MM is decided per column: 05/11 is not May when the column has 25/11", () => {
    const t = parseStudioSheet(
      "Overview.csv",
      [
        ["Fecha", "Visualizaciones de videos"],
        ["05/11/2026", "100"],
        ["25/11/2026", "200"],
      ],
      REF,
    );
    expect(t.rows.map((r) => r.date)).toEqual(["2026-11-05", "2026-11-25"]);
  });

  test("an all-ambiguous column follows the header language", () => {
    const es = parseStudioSheet("Overview.csv", [["Fecha", "Vistas"], ["05/11/2026", "1"]], REF);
    expect(es.rows[0]!.date).toBe("2026-11-05");
    const en = parseStudioSheet("Overview.csv", [["Date", "Video Views"], ["05/11/2026", "1"]], REF);
    expect(en.rows[0]!.date).toBe("2026-05-11");
  });

  test("fractions with a leading zero are decimals, not thousands", () => {
    expect(parseNumber("0.125")).toBe(0.125);
    expect(parseNumber("0,336")).toBeCloseTo(0.336);
    expect(parseNumber("1.250")).toBe(1250);
  });

  test("a share without % above 1 is read as percentage points", () => {
    const t = parseStudioSheet("FollowerGender.csv", [["Gender", "Distribution"], ["Male", "87"], ["Female", "0.13"]], REF);
    expect(t.rows).toEqual([
      { gender: "Male", share: 0.87 },
      { gender: "Female", share: 0.13 },
    ]);
  });

  test("a Total row is not a territory", () => {
    const t = parseStudioSheet(
      "FollowerTopTerritories.csv",
      [["Top territories", "Distribution"], ["Mexico", "33.6%"], ["Total", "100%"]],
      REF,
    );
    expect(t.rows.map((r) => r.territory)).toEqual(["Mexico"]);
    expect(t.skipped).toBe(1);
  });

  test("a filename hint that does not fit fails instead of picking another kind", () => {
    expect(() =>
      parseStudioSheet(
        "Follower activity.csv",
        [["Date", "Hour", "Followers"], ["November 30", "20", "4,272"]],
        REF,
      ),
    ).toThrow("follower_activity");
  });

  test("8PM without space and hour ranges", () => {
    expect(parseHour("8PM")).toBe(20);
    expect(parseHour("00:00 - 01:00")).toBe(0);
    expect(parseHour("8:00 p. m. - 9:00 p. m.")).toBe(20);
  });
});
