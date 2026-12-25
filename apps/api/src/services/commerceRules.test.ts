import { describe, expect, it } from "vitest";

import {
  isDishAllowed,
  haversineDistanceKm,
  getUserCoordinates,
  calculateDeliveryETA,
  calculateSubtotal,
  type UserFoodProfile,
  type FoodItem
} from "./commerceRules.js";

const makeProfile = (
  diet: string,
  allergens: string[] = []
): UserFoodProfile => ({
  diet,
  allergens
});

const makeDish = (
  veg_type = "veg",
  jain_friendly = false,
  allergens: string[] = []
): FoodItem => ({
  veg_type,
  jain_friendly,
  allergens
});

describe("isDishAllowed", () => {
  it("allows vegetarian users to eat vegetarian food", () => {
    expect(
      isDishAllowed(makeProfile("veg"), makeDish("veg"))
    ).toBe(true);
  });

  it("blocks egg dishes for vegetarian users", () => {
    expect(
      isDishAllowed(makeProfile("veg"), makeDish("egg"))
    ).toBe(false);
  });

  it("blocks non-vegetarian dishes for vegetarian users", () => {
    expect(
      isDishAllowed(makeProfile("veg"), makeDish("nonveg"))
    ).toBe(false);
  });

  it("allows Jain users to eat Jain-friendly vegetarian food", () => {
    expect(
      isDishAllowed(
        makeProfile("jain"),
        makeDish("veg", true)
      )
    ).toBe(true);
  });

  it("blocks non-Jain-friendly food for Jain users", () => {
    expect(
      isDishAllowed(
        makeProfile("jain"),
        makeDish("veg", false)
      )
    ).toBe(false);
  });

  it("blocks non-vegetarian food for Jain users", () => {
    expect(
      isDishAllowed(
        makeProfile("jain"),
        makeDish("nonveg", true)
      )
    ).toBe(false);
  });

  it("allows eggetarians to eat egg dishes", () => {
    expect(
      isDishAllowed(makeProfile("eggetarian"), makeDish("egg"))
    ).toBe(true);
  });

  it("blocks non-vegetarian dishes for eggetarians", () => {
    expect(
      isDishAllowed(
        makeProfile("eggetarian"),
        makeDish("nonveg")
      )
    ).toBe(false);
  });

  it("allows non-vegetarians all three supported dish categories", () => {
    for (const type of ["veg", "egg", "nonveg"]) {
      expect(
        isDishAllowed(makeProfile("nonveg"), makeDish(type))
      ).toBe(true);
    }
  });

  it("blocks dishes containing a user's restricted allergens", () => {
    expect(
      isDishAllowed(
        makeProfile("veg", ["peanut"]),
        makeDish("veg", false, ["peanut"])
      )
    ).toBe(false);
  });

  it("allows dishes without restricted allergens", () => {
    expect(
      isDishAllowed(
        makeProfile("veg", ["peanut"]),
        makeDish("veg", false, ["dairy"])
      )
    ).toBe(true);
  });

  it("rejects unsupported dietary profiles", () => {
    expect(
      isDishAllowed(makeProfile("unknown"), makeDish("veg"))
    ).toBe(false);
  });
});

describe("haversineDistanceKm", () => {
  it("returns zero for identical coordinates", () => {
    expect(
      haversineDistanceKm(28.6139, 77.209, 28.6139, 77.209)
    ).toBe(0);
  });

  it("calculates the approximate distance of one degree latitude", () => {
    expect(
      haversineDistanceKm(0, 0, 1, 0)
    ).toBeCloseTo(111.2, 1);
  });

  it("returns the same distance in either direction", () => {
    const forward = haversineDistanceKm(28.6, 77.2, 19.0, 72.8);
    const backward = haversineDistanceKm(19.0, 72.8, 28.6, 77.2);

    expect(forward).toBeCloseTo(backward, 8);
  });
});

describe("getUserCoordinates", () => {
  const restaurants = [
    { lat: 28, lng: 77, city: "Delhi" },
    { lat: 30, lng: 79, city: "Delhi" },
    { lat: 19, lng: 72, city: "Mumbai" }
  ];

  it("prefers saved user coordinates", () => {
    expect(
      getUserCoordinates(
        {
          city: "Delhi",
          address: { lat: 26.8, lng: 80.9 }
        },
        restaurants
      )
    ).toEqual({ lat: 26.8, lng: 80.9 });
  });

  it("calculates the restaurant-coordinate centroid for the user's city", () => {
    expect(
      getUserCoordinates({ city: "Delhi" }, restaurants)
    ).toEqual({ lat: 29, lng: 78 });
  });

  it("ignores restaurants belonging to other cities", () => {
    expect(
      getUserCoordinates({ city: "Mumbai" }, restaurants)
    ).toEqual({ lat: 19, lng: 72 });
  });

  it("returns null when no restaurant coordinates are available", () => {
    expect(
      getUserCoordinates({ city: "Jaipur" }, restaurants)
    ).toBeNull();
  });

  it("uses the city fallback when saved coordinates are incomplete", () => {
    expect(
      getUserCoordinates(
        {
          city: "Delhi",
          address: { lat: 26.8 }
        },
        restaurants
      )
    ).toEqual({ lat: 29, lng: 78 });
  });
});

describe("calculateDeliveryETA", () => {
  it("calculates travel and total delivery time", () => {
    expect(calculateDeliveryETA(20, 5)).toEqual({
      prep_minutes: 20,
      distance_km: 5,
      travel_minutes: 12,
      total_minutes: 32
    });
  });

  it("enforces a minimum travel estimate of one minute", () => {
    expect(calculateDeliveryETA(10, 0).travel_minutes).toBe(1);
  });

  it("rounds the displayed distance to two decimal places", () => {
    expect(calculateDeliveryETA(15, 5.126).distance_km).toBe(5.13);
  });
});

describe("calculateSubtotal", () => {
  it("calculates the subtotal across multiple cart items", () => {
    expect(
      calculateSubtotal([
        { unit_price: 100, quantity: 2 },
        { unit_price: 50, quantity: 1 }
      ])
    ).toBe(250);
  });

  it("returns zero for an empty cart", () => {
    expect(calculateSubtotal([])).toBe(0);
  });
});