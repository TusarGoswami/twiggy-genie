import type { Diet, VegType } from "../schemas.js";

export type PolicyDishInput = {
  name: string;
  vegType: VegType;
  jainFriendly: boolean;
  allergens: string[];
};

export type SafetyCheckResult =
  | { allowed: true }
  | {
      allowed: false;
      reason: "DIET_VIOLATION" | "ALLERGEN_CONFLICT";
      matchedAllergens?: string[];
      message: string;
    };

export function isDishAllowedForDiet(
  diet: Diet,
  dish: Pick<PolicyDishInput, "vegType" | "jainFriendly">,
): boolean {
  switch (diet) {
    case "jain":
      return dish.jainFriendly === true;
    case "veg":
      return dish.vegType === "veg";
    case "eggetarian":
      return dish.vegType === "veg" || dish.vegType === "egg";
    case "nonveg":
      return true;
  }
}

export function getBlockedAllergens(
  profileAllergens: readonly string[],
  extraAllergens: readonly string[],
  dishAllergens: readonly string[],
): string[] {
  const blocked = new Set([...profileAllergens, ...extraAllergens]);
  return dishAllergens.filter((a) => blocked.has(a));
}

export function checkDishSafety(params: {
  diet: Diet;
  profileAllergens: readonly string[];
  extraAllergens?: readonly string[];
  dish: PolicyDishInput;
}): SafetyCheckResult {
  if (!isDishAllowedForDiet(params.diet, params.dish)) {
    return {
      allowed: false,
      reason: "DIET_VIOLATION",
      message: `${params.dish.name} does not match your ${params.diet} diet.`,
    };
  }

  const matched = getBlockedAllergens(
    params.profileAllergens,
    params.extraAllergens ?? [],
    params.dish.allergens,
  );

  if (matched.length > 0) {
    return {
      allowed: false,
      reason: "ALLERGEN_CONFLICT",
      matchedAllergens: matched,
      message: `${params.dish.name} contains blocked allergen(s): ${matched.join(", ")}.`,
    };
  }

  return { allowed: true };
}

export function validatePreviewBudget(params: {
  total: number;
  maxTotal?: number;
}): { ok: true } | { ok: false; message: string } {
  if (params.maxTotal !== undefined && params.total > params.maxTotal) {
    return {
      ok: false,
      message: `Cart total ₹${params.total} exceeds your budget of ₹${params.maxTotal}.`,
    };
  }
  return { ok: true };
}

export function validateConfirmation(params: {
  preview: {
    userId: string;
    cartVersion: number;
    total: number;
    expiresAt: Date;
    usedAt: Date | null;
  } | null;
  userId: string;
  cartVersion: number;
  now: Date;
  acknowledgedTotal?: number;
}):
  | { ok: true }
  | {
      ok: false;
      code:
        | "CONFIRMATION_NOT_FOUND"
        | "CONFIRMATION_ALREADY_USED"
        | "CONFIRMATION_EXPIRED"
        | "CART_CHANGED"
        | "TOTAL_ACKNOWLEDGEMENT_REQUIRED";
      message: string;
    } {
  const { preview, userId, cartVersion, now, acknowledgedTotal } = params;

  if (!preview || preview.userId !== userId) {
    return {
      ok: false,
      code: "CONFIRMATION_NOT_FOUND",
      message: "Confirmation ID was not found for your account.",
    };
  }

  if (preview.usedAt !== null) {
    return {
      ok: false,
      code: "CONFIRMATION_ALREADY_USED",
      message: "This confirmation ID has already been used.",
    };
  }

  if (preview.expiresAt <= now) {
    return {
      ok: false,
      code: "CONFIRMATION_EXPIRED",
      message: "This confirmation ID has expired.",
    };
  }

  if (preview.cartVersion !== cartVersion) {
    return {
      ok: false,
      code: "CART_CHANGED",
      message: "Your cart changed after the preview was created.",
    };
  }

  if (preview.total > 2000 && acknowledgedTotal !== preview.total) {
    return {
      ok: false,
      code: "TOTAL_ACKNOWLEDGEMENT_REQUIRED",
      message: `Orders above ₹2,000 require acknowledged_total equal to ₹${preview.total}.`,
    };
  }

  return { ok: true };
}
