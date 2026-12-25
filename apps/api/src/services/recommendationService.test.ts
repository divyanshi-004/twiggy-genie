import { describe, expect, it } from "vitest";
import {
  classifyISTDaypart,
  recommendDishes,
  type RecommendationDish,
  type RecommendationRestaurant
} from "./recommendationService.js";

function dateAtIST(date: string, hour: number, minute: number): Date {
  return new Date(`${date}T${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}:00+05:30`);
}

function dish(overrides: Partial<RecommendationDish> = {}): RecommendationDish {
  return {
    id: "D0001",
    name: "Masala Dosa",
    restaurant_id: "R001",
    veg_type: "veg",
    jain_friendly: true,
    allergens: [],
    price: 120,
    rating: 4.5,
    ...overrides
  };
}

function restaurant(overrides: Partial<RecommendationRestaurant> = {}): RecommendationRestaurant {
  return {
    id: "R001",
    name: "South Kitchen",
    city: "Bengaluru",
    cuisine: "South Indian",
    rating: 4.6,
    is_open: true,
    ...overrides
  };
}

describe("IST time classification", () => {
  it.each([
    [4, 59, "dinner"],
    [5, 0, "breakfast"],
    [10, 59, "breakfast"],
    [11, 0, "lunch"],
    [15, 59, "lunch"],
    [16, 0, "evening_snacks"],
    [18, 59, "evening_snacks"],
    [19, 0, "dinner"],
    [23, 59, "dinner"]
  ])("classifies %i:%i as %s", (hour, minute, expected) => {
    expect(classifyISTDaypart(dateAtIST("2026-01-10", hour, minute))).toBe(expected);
  });

  it("uses Asia/Kolkata for an input represented in another offset", () => {
    const input = new Date("2026-01-10T04:30:00Z");
    expect(classifyISTDaypart(input)).toBe("breakfast");
  });
});

describe("Recommendation relevance and ranking", () => {
  it("matches breakfast dishes", () => {
    const result = recommendDishes(
      { city: "Bengaluru", diet: "veg", allergens: [] },
      [restaurant()],
      [dish()],
      "breakfast"
    );
    expect(result).toHaveLength(1);
    expect(result[0].dish.name).toBe("Masala Dosa");
  });

  it("matches lunch and evening snack dishes", () => {
    const lunch = recommendDishes(
      { city: "Bengaluru", diet: "veg", allergens: [] },
      [restaurant()],
      [dish({ id: "D0002", name: "Veg Dum Biryani" })],
      "lunch"
    );
    const snacks = recommendDishes(
      { city: "Bengaluru", diet: "veg", allergens: [] },
      [restaurant()],
      [dish({ id: "D0003", name: "Pani Puri" })],
      "evening_snacks"
    );
    expect(lunch[0]?.dish.name).toBe("Veg Dum Biryani");
    expect(snacks[0]?.dish.name).toBe("Pani Puri");
  });

  it("matches dinner dishes", () => {
    const result = recommendDishes(
      { city: "Bengaluru", diet: "veg", allergens: [] },
      [restaurant({ cuisine: "North Indian" })],
      [dish({ name: "Paneer Butter Masala" })],
      "dinner"
    );
    expect(result[0]?.dish.name).toBe("Paneer Butter Masala");
  });

  it("avoids substring false positives", () => {
    const result = recommendDishes(
      { city: "Bengaluru", diet: "veg", allergens: [] },
      [restaurant()],
      [dish({ name: "Modern Rice-less Tasting Plate" })],
      "breakfast"
    );
    expect(result).toEqual([]);
  });

  it("ranks higher ratings first and deterministically", () => {
    const dishes = [
      dish({ id: "D0002", name: "Idli Sambar", rating: 4.2, price: 100 }),
      dish({ id: "D0001", name: "Masala Dosa", rating: 4.8, price: 150 })
    ];
    const first = recommendDishes(
      { city: "Bengaluru", diet: "veg", allergens: [] },
      [restaurant()],
      dishes,
      "breakfast"
    );
    const second = recommendDishes(
      { city: "Bengaluru", diet: "veg", allergens: [] },
      [restaurant()],
      [...dishes].reverse(),
      "breakfast"
    );
    expect(first.map(item => item.dish.id)).toEqual(second.map(item => item.dish.id));
    expect(first[0].dish.id).toBe("D0001");
  });

  it("limits results to six and returns empty for no matches", () => {
    const matching = Array.from({ length: 8 }, (_, index) =>
      dish({
        id: `D${String(index).padStart(4, "0")}`,
        name: "Masala Dosa",
        rating: 4 + index / 100
      })
    );
    const many = recommendDishes(
      { city: "Bengaluru", diet: "veg", allergens: [] },
      [restaurant()],
      matching,
      "breakfast"
    );
    expect(many).toHaveLength(6);

    const empty = recommendDishes(
      { city: "Bengaluru", diet: "veg", allergens: [] },
      [restaurant()],
      [dish({ name: "Chocolate Brownie" })],
      "breakfast"
    );
    expect(empty).toEqual([]);
  });

  it("uses a controlled weather bonus without eliminating non-matching dishes", () => {
    const restaurants = [restaurant()];
    const dishes = [
      dish({ id: "D001", name: "Masala Dosa", rating: 4.9, price: 180 }),
      dish({ id: "D002", name: "Veg Hakka Noodles", rating: 4.2, price: 140 })
    ];

    const rainy = recommendDishes(
      { city: "Bengaluru", diet: "veg", allergens: [] },
      restaurants,
      dishes,
      "dinner",
      "rainy"
    );
    expect(rainy).toHaveLength(1);

    const mild = recommendDishes(
      { city: "Bengaluru", diet: "veg", allergens: [] },
      restaurants,
      dishes,
      "dinner",
      "mild"
    );
    expect(mild).toHaveLength(1);
  });

  it("changes ranking for rainy, hot and cool weather", () => {
    const restaurants = [restaurant()];
    const dishes = [
      dish({ id: "D001", name: "Veg Hakka Noodles", rating: 4.5 }),
      dish({ id: "D002", name: "Lemon Rice", rating: 4.5 }),
      dish({ id: "D003", name: "Paneer Butter Masala", rating: 4.5 })
    ];

    const rainy = recommendDishes(
      { city: "Bengaluru", diet: "veg", allergens: [] },
      restaurants,
      dishes,
      "dinner",
      "rainy"
    );
    expect(rainy[0].dish.id).toBe("D001");

    const hot = recommendDishes(
      { city: "Bengaluru", diet: "veg", allergens: [] },
      restaurants,
      dishes,
      "dinner",
      "hot"
    );
    expect(hot[0].dish.id).toBe("D002");

    const cool = recommendDishes(
      { city: "Bengaluru", diet: "veg", allergens: [] },
      restaurants,
      dishes,
      "dinner",
      "cool"
    );
    expect(cool.map(item => item.dish.id)).toContain("D003");
  });
});

describe("Dietary and allergen safety", () => {
  it("filters unsafe vegetarian dishes", () => {
    const result = recommendDishes(
      { city: "Bengaluru", diet: "veg", allergens: [] },
      [restaurant()],
      [
        dish({ id: "D001", name: "Masala Dosa", veg_type: "veg" }),
        dish({ id: "D002", name: "Egg Dosa", veg_type: "egg" }),
        dish({ id: "D003", name: "Chicken Dosa", veg_type: "nonveg" })
      ],
      "breakfast"
    );
    expect(result.map(item => item.dish.id)).toEqual(["D001"]);
  });

  it("filters Jain dishes that are not Jain-friendly", () => {
    const result = recommendDishes(
      { city: "Bengaluru", diet: "jain", allergens: [] },
      [restaurant()],
      [
        dish({ id: "D001", name: "Masala Dosa", jain_friendly: true }),
        dish({ id: "D002", name: "Medu Vada", jain_friendly: false })
      ],
      "breakfast"
    );
    expect(result.map(item => item.dish.id)).toEqual(["D001"]);
  });

  it("allows egg dishes for eggetarians but excludes non-vegetarian dishes", () => {
    const result = recommendDishes(
      { city: "Bengaluru", diet: "eggetarian", allergens: [] },
      [restaurant()],
      [
        dish({ id: "D001", name: "Masala Dosa", veg_type: "veg" }),
        dish({ id: "D002", name: "Egg Dosa", veg_type: "egg" }),
        dish({ id: "D003", name: "Chicken Dosa", veg_type: "nonveg" })
      ],
      "breakfast"
    );
    expect(result.map(item => item.dish.id)).toEqual(
      expect.arrayContaining(["D001", "D002"])
    );
    expect(result.map(item => item.dish.id)).not.toContain("D003");
  });

  it("excludes allergens, including multiple restricted allergens", () => {
    const result = recommendDishes(
      { city: "Bengaluru", diet: "nonveg", allergens: ["peanut", "dairy"] },
      [restaurant()],
      [
        dish({ id: "D001", name: "Masala Dosa", allergens: [] }),
        dish({ id: "D002", name: "Peanut Dosa", allergens: ["peanut"] }),
        dish({ id: "D003", name: "Cheese Dosa", allergens: ["dairy", "gluten"] })
      ],
      "breakfast"
    );
    expect(result.map(item => item.dish.id)).toEqual(["D001"]);
  });

  it("excludes closed and out-of-city restaurants", () => {
    const result = recommendDishes(
      { city: "Bengaluru", diet: "veg", allergens: [] },
      [
        restaurant({ id: "R001", is_open: false }),
        restaurant({ id: "R002", city: "Mumbai" })
      ],
      [
        dish({ id: "D001", restaurant_id: "R001" }),
        dish({ id: "D002", restaurant_id: "R002" })
      ],
      "breakfast"
    );
    expect(result).toEqual([]);
  });
});
