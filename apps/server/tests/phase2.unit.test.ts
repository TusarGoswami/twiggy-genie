import { afterEach, describe, expect, it } from "vitest";
import {
  calculateEtaMinutes,
  getDeliverySpeedKmh,
  haversineDistanceKm,
  isRestaurantAcceptingOrders,
  isWithinOpenHours,
} from "../src/services/eta.js";
import {
  computeSimulatedStatus,
  getSimulatorStageSeconds,
} from "../src/services/orders.js";

describe("ETA and open hours", () => {
  const originalSpeed = process.env.DELIVERY_SPEED_KMH;
  const originalEnforce = process.env.ENFORCE_OPEN_HOURS;

  afterEach(() => {
    if (originalSpeed === undefined) delete process.env.DELIVERY_SPEED_KMH;
    else process.env.DELIVERY_SPEED_KMH = originalSpeed;

    if (originalEnforce === undefined) delete process.env.ENFORCE_OPEN_HOURS;
    else process.env.ENFORCE_OPEN_HOURS = originalEnforce;
  });

  it("computes ETA = prep_minutes + distance_km / speed * 60 with configurable speed", () => {
    expect(getDeliverySpeedKmh()).toBe(20);
    const dist = haversineDistanceKm(12.9716, 77.5946, 13.04221, 77.61355);
    const expectedAt20 = Math.round(15 + (dist / 20) * 60);
    expect(
      calculateEtaMinutes({
        prepMinutes: 15,
        userLat: 12.9716,
        userLng: 77.5946,
        restaurantLat: 13.04221,
        restaurantLng: 77.61355,
      }),
    ).toBe(expectedAt20);

    process.env.DELIVERY_SPEED_KMH = "40";
    expect(getDeliverySpeedKmh()).toBe(40);
    const expectedAt40 = Math.round(15 + (dist / 40) * 60);
    expect(
      calculateEtaMinutes({
        prepMinutes: 15,
        userLat: 12.9716,
        userLng: 77.5946,
        restaurantLat: 13.04221,
        restaurantLng: 77.61355,
      }),
    ).toBe(expectedAt40);
  });

  it("enforces open_hours only when ENFORCE_OPEN_HOURS=true", () => {
    // 03:00 IST = 21:30 UTC previous day
    const outsideHours = new Date("2026-05-01T21:30:00Z");
    expect(isWithinOpenHours("10:00-23:00", outsideHours)).toBe(false);

    delete process.env.ENFORCE_OPEN_HOURS;
    expect(
      isRestaurantAcceptingOrders(
        { isOpen: true, openHours: "10:00-23:00" },
        outsideHours,
      ),
    ).toBe(true);

    process.env.ENFORCE_OPEN_HOURS = "true";
    expect(
      isRestaurantAcceptingOrders(
        { isOpen: true, openHours: "10:00-23:00" },
        outsideHours,
      ),
    ).toBe(false);
  });
});

describe("Order status simulator", () => {
  const originalStage = process.env.SIMULATOR_STAGE_SECONDS;

  afterEach(() => {
    if (originalStage === undefined) delete process.env.SIMULATOR_STAGE_SECONDS;
    else process.env.SIMULATOR_STAGE_SECONDS = originalStage;
  });

  it("advances through all 5 stages based on elapsed timestamps", () => {
    expect(getSimulatorStageSeconds()).toBe(30);
    const placedAt = new Date("2026-05-01T10:00:00Z");

    expect(
      computeSimulatedStatus("PLACED", placedAt, new Date("2026-05-01T10:00:10Z"), 30),
    ).toBe("PLACED");
    expect(
      computeSimulatedStatus("PLACED", placedAt, new Date("2026-05-01T10:00:35Z"), 30),
    ).toBe("ACCEPTED");
    expect(
      computeSimulatedStatus("ACCEPTED", placedAt, new Date("2026-05-01T10:01:05Z"), 30),
    ).toBe("PREPARING");
    expect(
      computeSimulatedStatus("PREPARING", placedAt, new Date("2026-05-01T10:01:35Z"), 30),
    ).toBe("OUT_FOR_DELIVERY");
    expect(
      computeSimulatedStatus("OUT_FOR_DELIVERY", placedAt, new Date("2026-05-01T10:02:05Z"), 30),
    ).toBe("DELIVERED");
  });

  it("never moves a CANCELLED order", () => {
    const placedAt = new Date("2026-05-01T10:00:00Z");
    expect(
      computeSimulatedStatus("CANCELLED", placedAt, new Date("2026-05-01T12:00:00Z"), 30),
    ).toBe("CANCELLED");
  });
});
