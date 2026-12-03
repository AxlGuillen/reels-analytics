import { describe, expect, test } from "bun:test";
import { countMentions, mentions, normalizeText, permissionLikelyMissing } from "./text";

describe("normalizeText", () => {
  test("lowercases, strips accents and apostrophes", () => {
    expect(normalizeText("¿Haces guía de Kai'Sa?")).toBe("haces guia de kaisa");
    expect(normalizeText("JHIN!!! 🔥 ")).toBe("jhin");
  });
});

describe("mentions", () => {
  test("whole words only", () => {
    expect(mentions(normalizeText("el mejor jhin del mundo"), "Jhin")).toBe(true);
    expect(mentions(normalizeText("jhinx no es un campeón"), "Jhin")).toBe(false);
  });

  test("multi-word terms as a phrase, and their glued form", () => {
    expect(mentions(normalizeText("guía de Lee Sin plis"), "Lee Sin")).toBe(true);
    expect(mentions(normalizeText("guía de leesin plis"), "Lee Sin")).toBe(true);
    expect(mentions(normalizeText("lee el sin sentido"), "Lee Sin")).toBe(false);
  });

  test("accents and apostrophes in the term are ignored too", () => {
    expect(mentions(normalizeText("kaisa adc"), "Kai'Sa")).toBe(true);
    expect(mentions(normalizeText("Kai'Sa adc"), "kaisa")).toBe(true);
  });
});

describe("countMentions", () => {
  const comments = [
    { text: "Haz una de Jhin", likeCount: 10, videoId: "a" },
    { text: "jhin y lux porfa", likeCount: 2, videoId: "b" },
    { text: "Lux support!!", likeCount: null, videoId: "b" },
    { text: "nada que ver", likeCount: 50, videoId: "a" },
  ];

  test("counts comments, likes and distinct videos per term", () => {
    expect(countMentions(comments, ["Lux", "Jhin", "Swain"])).toEqual([
      { term: "Jhin", comments: 2, likes: 12, videos: 2 },
      { term: "Lux", comments: 2, likes: 2, videos: 1 },
      { term: "Swain", comments: 0, likes: 0, videos: 0 },
    ]);
  });

  test("duplicate spellings of the same term count once", () => {
    expect(countMentions(comments, ["Jhin", "JHIN"])).toHaveLength(1);
  });
});

describe("permissionLikelyMissing", () => {
  test("every reel with comments came back empty → permission", () => {
    expect(
      permissionLikelyMissing([
        { expected: 165, fetched: 0 },
        { expected: 4, fetched: 0 },
        { expected: 0, fetched: 0 },
      ]),
    ).toBe(true);
  });

  test("one reel with comments came back → it works", () => {
    expect(
      permissionLikelyMissing([
        { expected: 165, fetched: 50 },
        { expected: 4, fetched: 0 },
      ]),
    ).toBe(false);
  });

  test("no reel has comments → nothing to conclude", () => {
    expect(permissionLikelyMissing([{ expected: 0, fetched: 0 }])).toBe(false);
    expect(permissionLikelyMissing([])).toBe(false);
  });
});
