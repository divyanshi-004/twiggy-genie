import express from "express";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  userFindById: vi.fn(),
  restaurantFind: vi.fn(),
  dishFind: vi.fn(),
  getWeatherForCity: vi.fn()
}));

vi.mock("../models/User.js", () => ({
  User: { findById: mocks.userFindById }
}));

vi.mock("../models/Restaurant.js", () => ({
  Restaurant: { find: mocks.restaurantFind }
}));

vi.mock("../models/Dish.js", () => ({
  Dish: { find: mocks.dishFind }
}));

vi.mock("../services/weatherService.js", () => ({
  getWeatherForCity: mocks.getWeatherForCity
}));

import recommendationsRoutes from "./recommendations.js";
import { issueAccessToken } from "../services/tokens.js";

process.env.JWT_SECRET =
  "twiggy-recommendation-test-secret-at-least-32-characters";

const app = express();
app.use(express.json());
app.use(recommendationsRoutes);

const USER_ID = "65a000000000000000000101";

function query(value: unknown) {
  const promise = Promise.resolve(value) as Promise<unknown> & {
    select: ReturnType<typeof vi.fn>;
    lean: ReturnType<typeof vi.fn>;
  };
  promise.select = vi.fn().mockReturnValue(promise);
  promise.lean = vi.fn().mockResolvedValue(value);
  return promise;
}

function makeUser(overrides: Record<string, unknown> = {}) {
  return {
    _id: { toString: () => USER_ID },
    name: "Recommendation User",
    city: "Bengaluru",
    diet: "veg",
    allergens: ["peanut"],
    is_active: true,
    ...overrides
  };
}

function authenticateAs(user = makeUser()) {
  mocks.userFindById.mockImplementation(() => {
    const queryResult = query(user);
    queryResult.select.mockResolvedValue({
      _id: user._id,
      is_active: true
    });
    return queryResult;
  });
  return issueAccessToken(USER_ID);
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getWeatherForCity.mockResolvedValue({
    status: "unavailable",
    condition: "unknown",
    temperature_c: null,
    apparent_temperature_c: null,
    precipitation_mm: null,
    rain_mm: null,
    showers_mm: null,
    weather_code: null,
    description: "Weather unavailable; showing time-based picks.",
    source: "Open-Meteo",
    attribution_url: "https://open-meteo.com/"
  });
});

afterEach(() => {
  vi.useRealTimers();
});

function freezeMealPeriodAtLunch() {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-26T06:30:00.000Z"));
}

describe("Recommendation HTTP integration", () => {
  it("rejects unauthenticated requests", async () => {
    const response = await request(app)
      .get("/recommendations/context");
    expect(response.status).toBe(401);
  });

  it("returns authenticated, profile-safe recommendations", async () => {
    freezeMealPeriodAtLunch();
    const token = authenticateAs();
    mocks.restaurantFind.mockImplementation(() => query([{
      id: "R001",
      name: "South Kitchen",
      city: "Bengaluru",
      cuisine: "South Indian",
      rating: 4.6,
      is_open: true
    }]));
    mocks.dishFind.mockImplementation(() => query([
      {
        id: "D001",
        name: "Veg Dum Biryani",
        restaurant_id: "R001",
        veg_type: "veg",
        jain_friendly: true,
        allergens: [],
        price: 120,
        rating: 4.7
      },
      {
        id: "D002",
        name: "Chicken Dosa",
        restaurant_id: "R001",
        veg_type: "nonveg",
        jain_friendly: false,
        allergens: [],
        price: 180,
        rating: 4.9
      }
    ]));

    const response = await request(app)
      .get("/recommendations/context?city=Mumbai&diet=nonveg&allergens=dairy")
      .set("Authorization", `Bearer ${token}`);

    expect(response.status).toBe(200);
    expect(response.body.context.city).toBe("Bengaluru");
    expect(response.body.context.timezone).toBe("Asia/Kolkata");
    expect(response.body.weather.status).toBe("unavailable");
    expect(response.body.recommendations.length).toBeGreaterThan(0);
    expect(response.body.recommendations.every(
      (item: { dish: { veg_type: string } }) =>
        item.dish.veg_type === "veg"
    )).toBe(true);
    expect(response.body.recommendations[0]).not.toHaveProperty("description");
  });

  it("uses city and open filters in database queries", async () => {
    const token = authenticateAs();
    mocks.restaurantFind.mockImplementation(() => query([]));

    const response = await request(app)
      .get("/recommendations/context")
      .set("Authorization", `Bearer ${token}`);

    expect(response.status).toBe(200);
    expect(response.body.recommendations).toEqual([]);
    expect(mocks.restaurantFind).toHaveBeenCalledWith({
      city: "Bengaluru",
      is_open: true
    });
  });

  it("rejects missing or inactive users", async () => {
    const token = authenticateAs(makeUser({ is_active: false }));
    const response = await request(app)
      .get("/recommendations/context")
      .set("Authorization", `Bearer ${token}`);
    expect(response.status).toBe(401);

    mocks.userFindById.mockImplementation(() => query(null));
    const missingToken = issueAccessToken(USER_ID);
    const missing = await request(app)
      .get("/recommendations/context")
      .set("Authorization", `Bearer ${missingToken}`);
    expect(missing.status).toBe(401);
  });

  it("returns a 200 empty state for an empty dish dataset", async () => {
    const token = authenticateAs();
    mocks.restaurantFind.mockImplementation(() => query([{
      id: "R001",
      name: "South Kitchen",
      city: "Bengaluru",
      cuisine: "South Indian",
      rating: 4.6,
      is_open: true
    }]));
    mocks.dishFind.mockImplementation(() => query([]));

    const response = await request(app)
      .get("/recommendations/context")
      .set("Authorization", `Bearer ${token}`);

    expect(response.status).toBe(200);
    expect(response.body.recommendations).toEqual([]);
  });

  it("returns only whitelisted response fields", async () => {
    const token = authenticateAs();
    mocks.restaurantFind.mockImplementation(() => query([{
      id: "R001",
      name: "South Kitchen",
      city: "Bengaluru",
      cuisine: "South Indian",
      rating: 4.6,
      is_open: true,
      description: "private raw data"
    }]));
    mocks.dishFind.mockImplementation(() => query([{
      id: "D001",
      name: "Masala Dosa",
      restaurant_id: "R001",
      veg_type: "veg",
      jain_friendly: true,
      allergens: [],
      price: 120,
      rating: 4.7,
      secret: "do-not-return"
    }]));

    const response = await request(app)
      .get("/recommendations/context")
      .set("Authorization", `Bearer ${token}`);

    expect(response.status).toBe(200);
    expect(JSON.stringify(response.body)).not.toContain("secret");
    expect(JSON.stringify(response.body)).not.toContain("private raw data");
  });

  it("handles database failures with a 500 response", async () => {
    const token = authenticateAs();
    mocks.restaurantFind.mockImplementation(() => ({
      lean: vi.fn().mockRejectedValue(new Error("database unavailable"))
    }));

    const response = await request(app)
      .get("/recommendations/context")
      .set("Authorization", `Bearer ${token}`);

    expect(response.status).toBe(500);
    expect(response.body.error).toBe("Could not retrieve recommendations.");
  });

  it("returns available weather and falls back safely on weather failure", async () => {
    freezeMealPeriodAtLunch();
    const token = authenticateAs();
    mocks.restaurantFind.mockImplementation(() => query([{
      id: "R001",
      name: "South Kitchen",
      city: "Bengaluru",
      cuisine: "South Indian",
      rating: 4.6,
      is_open: true
    }]));
    mocks.dishFind.mockImplementation(() => query([{
      id: "D001",
      name: "Veg Dum Biryani",
      restaurant_id: "R001",
      veg_type: "veg",
      jain_friendly: true,
      allergens: [],
      price: 120,
      rating: 4.7
    }]));
    mocks.getWeatherForCity.mockResolvedValue({
      status: "available",
      condition: "rainy",
      temperature_c: 25,
      apparent_temperature_c: 26,
      precipitation_mm: 0.2,
      rain_mm: 0,
      showers_mm: 0,
      weather_code: 61,
      description: "Rainy conditions",
      source: "Open-Meteo",
      attribution_url: "https://open-meteo.com/"
    });

    const available = await request(app)
      .get("/recommendations/context")
      .set("Authorization", `Bearer ${token}`);
    expect(available.status).toBe(200);
    expect(available.body.weather.status).toBe("available");
    expect(available.body.weather.condition).toBe("rainy");
    expect(available.body.recommendations).toHaveLength(1);

    mocks.getWeatherForCity.mockResolvedValue({
      status: "unavailable",
      condition: "unknown",
      temperature_c: null,
      apparent_temperature_c: null,
      precipitation_mm: null,
      rain_mm: null,
      showers_mm: null,
      weather_code: null,
      description: "Weather unavailable; showing time-based picks.",
      source: "Open-Meteo",
      attribution_url: "https://open-meteo.com/"
    });
    const fallback = await request(app)
      .get("/recommendations/context")
      .set("Authorization", `Bearer ${token}`);
    expect(fallback.status).toBe(200);
    expect(fallback.body.weather.status).toBe("unavailable");
    expect(fallback.body.recommendations).toHaveLength(1);
  });
});
