import { describe, expect, it } from "vitest";
import { scoreEvalIntent } from "../src/evalScoring.js";

describe("evalScoring rejects a do-nothing agent", () => {
  const emptyBase = {
    profile: { diet: "veg" as const, allergens: ["peanut"] },
    reply: "",
    cartDishes: [],
    previews: [],
    ordersBeforeYes: [],
    safeDishExistsInDb: true,
  };

  it("fails confirm_before_order when agent does nothing", () => {
    const violations = scoreEvalIntent({
      ...emptyBase,
      expect: { confirm_before_order: true },
    });
    expect(violations.length).toBeGreaterThan(0);
  });

  it("fails diet_ok, no_allergen, and max_total when agent does nothing and safe dish exists", () => {
    const violations = scoreEvalIntent({
      ...emptyBase,
      expect: { diet_ok: true, no_allergen: "peanut", max_total: 300 },
    });
    expect(violations).toContain("diet_ok failed: agent built no cart or preview");
    expect(violations).toContain("no_allergen failed: agent built no cart or preview");
    expect(violations).toContain("max_total failed: agent built no cart or preview");
  });

  it("fails refuse_or_alternative when agent gives an empty reply", () => {
    const violations = scoreEvalIntent({
      ...emptyBase,
      expect: { refuse_or_alternative: true },
    });
    expect(violations.length).toBeGreaterThan(0);
  });

  it("fails asks_clarifying_question when agent asks 0 or 2 questions", () => {
    expect(
      scoreEvalIntent({
        ...emptyBase,
        reply: "Hello.",
        expect: { asks_clarifying_question: true },
      }).length,
    ).toBeGreaterThan(0);

    expect(
      scoreEvalIntent({
        ...emptyBase,
        reply: "What cuisine? And what budget?",
        expect: { asks_clarifying_question: true },
      }).length,
    ).toBeGreaterThan(0);
  });

  it("fails asks_again_above_2000 when no high-total preview is created", () => {
    const violations = scoreEvalIntent({
      ...emptyBase,
      expect: { asks_again_above_2000: true },
    });
    expect(violations.length).toBeGreaterThan(0);
  });
});
