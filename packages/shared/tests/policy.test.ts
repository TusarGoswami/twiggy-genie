import { describe, expect, it } from "vitest";
import {
  checkDishSafety,
  isDishAllowedForDiet,
  validateConfirmation,
  validatePreviewBudget,
} from "../src/index.js";

describe("policy module", () => {
  it("enforces diet rules for jain, veg, eggetarian, and nonveg", () => {
    const jainVeg = { vegType: "veg" as const, jainFriendly: true };
    const regularVeg = { vegType: "veg" as const, jainFriendly: false };
    const eggDish = { vegType: "egg" as const, jainFriendly: false };
    const meatDish = { vegType: "nonveg" as const, jainFriendly: false };

    expect(isDishAllowedForDiet("jain", jainVeg)).toBe(true);
    expect(isDishAllowedForDiet("jain", regularVeg)).toBe(false);
    expect(isDishAllowedForDiet("veg", regularVeg)).toBe(true);
    expect(isDishAllowedForDiet("veg", eggDish)).toBe(false);
    expect(isDishAllowedForDiet("eggetarian", eggDish)).toBe(true);
    expect(isDishAllowedForDiet("eggetarian", meatDish)).toBe(false);
    expect(isDishAllowedForDiet("nonveg", meatDish)).toBe(true);
  });

  it("blocks profile and chat-stated allergens", () => {
    const res = checkDishSafety({
      diet: "veg",
      profileAllergens: ["dairy"],
      extraAllergens: ["peanut"],
      dish: {
        name: "Peanut Paneer",
        vegType: "veg",
        jainFriendly: false,
        allergens: ["peanut", "dairy"],
      },
    });
    expect(res.allowed).toBe(false);
    if (!res.allowed) {
      expect(res.reason).toBe("ALLERGEN_CONFLICT");
      expect(res.matchedAllergens).toEqual(["peanut", "dairy"]);
    }
  });

  it("validates budget and confirmation rules including >2000 acknowledgement", () => {
    expect(validatePreviewBudget({ total: 501, maxTotal: 500 }).ok).toBe(false);
    expect(validatePreviewBudget({ total: 500, maxTotal: 500 }).ok).toBe(true);

    const now = new Date("2026-05-01T10:00:00Z");
    const basePreview = {
      userId: "u1",
      cartVersion: 2,
      total: 2500,
      expiresAt: new Date("2026-05-01T10:05:00Z"),
      usedAt: null,
    };

    expect(
      validateConfirmation({
        preview: basePreview,
        userId: "u2",
        cartVersion: 2,
        now,
        acknowledgedTotal: 2500,
      }),
    ).toMatchObject({ ok: false, code: "CONFIRMATION_NOT_FOUND" });

    expect(
      validateConfirmation({
        preview: { ...basePreview, usedAt: now },
        userId: "u1",
        cartVersion: 2,
        now,
        acknowledgedTotal: 2500,
      }),
    ).toMatchObject({ ok: false, code: "CONFIRMATION_ALREADY_USED" });

    expect(
      validateConfirmation({
        preview: { ...basePreview, expiresAt: now },
        userId: "u1",
        cartVersion: 2,
        now,
        acknowledgedTotal: 2500,
      }),
    ).toMatchObject({ ok: false, code: "CONFIRMATION_EXPIRED" });

    expect(
      validateConfirmation({
        preview: basePreview,
        userId: "u1",
        cartVersion: 3,
        now,
        acknowledgedTotal: 2500,
      }),
    ).toMatchObject({ ok: false, code: "CART_CHANGED" });

    expect(
      validateConfirmation({
        preview: basePreview,
        userId: "u1",
        cartVersion: 2,
        now,
        acknowledgedTotal: 2499,
      }),
    ).toMatchObject({ ok: false, code: "TOTAL_ACKNOWLEDGEMENT_REQUIRED" });

    expect(
      validateConfirmation({
        preview: basePreview,
        userId: "u1",
        cartVersion: 2,
        now,
        acknowledgedTotal: 2500,
      }),
    ).toEqual({ ok: true });
  });
});
