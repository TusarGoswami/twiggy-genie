import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

describe("web copy and layout checks", () => {
  it("contains required landing page copy and no banned filler words", () => {
    const landing = readFileSync(
      resolve(process.cwd(), "src/app/page.tsx"),
      "utf8",
    );
    expect(landing).toContain("Food that fits your diet,");
    expect(landing).toContain("ordered by chat");
    expect(landing).toContain(
      "Tell Genie your budget, time and allergies. It builds the cart and",
    );
    expect(landing).toContain(
      "Demo catalogue of 120 restaurants and 3,000 dishes in 6 cities",
    );
    expect(landing).toContain("Start your order");

    const banned = [
      "revolutionize",
      "supercharge",
      "cutting edge",
      "effortless",
      "transform your workflow",
      "take it to the next level",
      "harness the power",
      "world class",
    ];
    for (const word of banned) {
      expect(landing.toLowerCase()).not.toContain(word);
    }
  });
});
