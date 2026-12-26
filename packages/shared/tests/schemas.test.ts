import { describe, expect, it } from "vitest";
import {
  EvalTokenInputSchema,
  ProfileUpdateSchema,
  SignupInputSchema,
} from "../src/index.js";

describe("shared schemas", () => {
  it("validates signup input and normalizes email", () => {
    const parsed = SignupInputSchema.parse({
      email: "  User@Example.COM ",
      password: "securepassword123",
      diet: "jain",
      allergens: ["peanut"],
      city: "Mumbai",
      address: "Bandra West, Mumbai",
    });

    expect(parsed.email).toBe("user@example.com");
    expect(parsed.diet).toBe("jain");
    expect(parsed.allergens).toEqual(["peanut"]);
  });

  it("rejects invalid diet or allergen values", () => {
    const badEval = EvalTokenInputSchema.safeParse({
      diet: "vegan",
      allergens: ["peanut"],
      city: "Delhi",
    });
    expect(badEval.success).toBe(false);

    const badAllergen = ProfileUpdateSchema.safeParse({
      allergens: ["sesame"],
    });
    expect(badAllergen.success).toBe(false);
  });
});
