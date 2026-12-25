import express from "express";
import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  userFindById: vi.fn(),
  restaurantFindOne: vi.fn(),
  restaurantFind: vi.fn(),
  dishFindOne: vi.fn(),
  dishFind: vi.fn(),
  cartFindOneAndUpdate: vi.fn()
}));

vi.mock("../models/User.js", () => ({
  User: {
    findById: mocks.userFindById
  }
}));

vi.mock("../models/Restaurant.js", () => ({
  Restaurant: {
    findOne: mocks.restaurantFindOne,
    find: mocks.restaurantFind
  }
}));

vi.mock("../models/Dish.js", () => ({
  Dish: {
    findOne: mocks.dishFindOne,
    find: mocks.dishFind
  }
}));

vi.mock("../models/Cart.js", () => ({
  Cart: {
    findOneAndUpdate: mocks.cartFindOneAndUpdate
  }
}));

import commerceRoutes from "./commerce.js";
import { issueAccessToken } from "../services/tokens.js";

process.env.JWT_SECRET =
  "twiggy-commerce-integration-test-secret-at-least-32-characters";

const app = express();
app.use(express.json());
app.use(commerceRoutes);

const USER_ID = "65a000000000000000000002";

function makeUser() {
  return {
    _id: {
      toString: () => USER_ID
    },
    name: "Commerce Test User",
    email: "commerce@example.com",
    diet: "veg",
    allergens: ["peanut"],
    city: "Delhi",
    default_budget: 500,
    address: {
      label: "Home",
      line1: "Test Road",
      lat: 28.6139,
      lng: 77.209
    },
    is_active: true
  };
}

function makeDish(overrides: Record<string, unknown> = {}) {
  return {
    id: "D0001",
    restaurant_id: "R0001",
    name: "Test Paneer Bowl",
    veg_type: "veg",
    jain_friendly: true,
    allergens: [],
    price: 120,
    prep_minutes: 15,
    spice_level: 2,
    ...overrides
  };
}

function makeRestaurant(overrides: Record<string, unknown> = {}) {
  return {
    id: "R0001",
    name: "Test Restaurant",
    city: "Delhi",
    cuisine: "Indian",
    rating: 4.5,
    is_open: true,
    lat: 28.62,
    lng: 77.21,
    ...overrides
  };
}

function leanResult(value: unknown) {
  return {
    lean: vi.fn().mockResolvedValue(value)
  };
}

function authenticateAsTestUser() {
  const user = makeUser();

  mocks.userFindById.mockImplementation(() => {
    const query = Promise.resolve(user) as Promise<typeof user> & {
      select: ReturnType<typeof vi.fn>;
    };

    query.select = vi.fn().mockResolvedValue({
      _id: user._id,
      is_active: true
    });

    return query;
  });

  return issueAccessToken(USER_ID);
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("Commerce HTTP integration", () => {
  it("rejects cart access without an authentication token", async () => {
    const response = await request(app).get("/cart");

    expect(response.status).toBe(401);
    expect(response.body.error).toBe(
      "Authentication required."
    );
    expect(mocks.userFindById).not.toHaveBeenCalled();
  });

  it("rejects malformed add-to-cart payloads", async () => {
    const token = authenticateAsTestUser();

    const response = await request(app)
      .post("/cart/items")
      .set("Authorization", `Bearer ${token}`)
      .send({
        dish_id: "INVALID",
        quantity: 25
      });

    expect(response.status).toBe(400);
    expect(response.body.error).toBe("Invalid cart item.");
    expect(mocks.dishFindOne).not.toHaveBeenCalled();
  });

  it("filters unsafe dishes from restaurant menus", async () => {
    const token = authenticateAsTestUser();

    const restaurant = makeRestaurant();

    mocks.restaurantFindOne.mockReturnValue(
      leanResult(restaurant)
    );

    mocks.dishFind.mockReturnValue(
      leanResult([
        makeDish(),
        makeDish({
          id: "D0002",
          name: "Peanut Paneer",
          allergens: ["peanut"]
        }),
        makeDish({
          id: "D0003",
          name: "Chicken Bowl",
          veg_type: "nonveg"
        })
      ])
    );

    const response = await request(app)
      .get("/restaurants/R0001/menu")
      .set("Authorization", `Bearer ${token}`);

    expect(response.status).toBe(200);
    expect(response.body.count).toBe(1);
    expect(response.body.dishes.map(
      (dish: { id: string }) => dish.id
    )).toEqual(["D0001"]);
  });

  it("rejects adding a dish containing a restricted allergen", async () => {
    const token = authenticateAsTestUser();

    mocks.dishFindOne.mockReturnValue(
      leanResult(makeDish({
        allergens: ["peanut"]
      }))
    );

    const response = await request(app)
      .post("/cart/items")
      .set("Authorization", `Bearer ${token}`)
      .send({
        dish_id: "D0001",
        quantity: 1
      });

    expect(response.status).toBe(403);
    expect(response.body.error).toMatch(/dietary or allergen/i);
    expect(mocks.cartFindOneAndUpdate).not.toHaveBeenCalled();
  });

  it("rejects adding dishes from a closed restaurant", async () => {
    const token = authenticateAsTestUser();

    mocks.dishFindOne.mockReturnValue(
      leanResult(makeDish())
    );

    mocks.restaurantFindOne.mockReturnValue(
      leanResult(makeRestaurant({
        is_open: false
      }))
    );

    const response = await request(app)
      .post("/cart/items")
      .set("Authorization", `Bearer ${token}`)
      .send({
        dish_id: "D0001",
        quantity: 1
      });

    expect(response.status).toBe(409);
    expect(response.body.error).toMatch(/restaurant is closed/i);
    expect(mocks.cartFindOneAndUpdate).not.toHaveBeenCalled();
  });

  it("prevents mixing items from different restaurants", async () => {
    const token = authenticateAsTestUser();

    mocks.dishFindOne.mockReturnValue(
      leanResult(makeDish())
    );

    mocks.restaurantFindOne.mockReturnValue(
      leanResult(makeRestaurant())
    );

    mocks.cartFindOneAndUpdate.mockResolvedValue({
      items: [
        {
          dish_id: "D0099",
          restaurant_id: "R0099",
          quantity: 1
        }
      ]
    });

    const response = await request(app)
      .post("/cart/items")
      .set("Authorization", `Bearer ${token}`)
      .send({
        dish_id: "D0001",
        quantity: 1
      });

    expect(response.status).toBe(409);
    expect(response.body.error).toMatch(/another restaurant/i);
  });

  it("prevents adding a quantity that exceeds the per-dish maximum", async () => {
    const token = authenticateAsTestUser();

    mocks.dishFindOne.mockReturnValue(
      leanResult(makeDish())
    );

    mocks.restaurantFindOne.mockReturnValue(
      leanResult(makeRestaurant())
    );

    const save = vi.fn();

    mocks.cartFindOneAndUpdate.mockResolvedValue({
      items: [
        {
          dish_id: "D0001",
          restaurant_id: "R0001",
          quantity: 19
        }
      ],
      save
    });

    const response = await request(app)
      .post("/cart/items")
      .set("Authorization", `Bearer ${token}`)
      .send({
        dish_id: "D0001",
        quantity: 2
      });

    expect(response.status).toBe(400);
    expect(response.body.error).toMatch(/maximum quantity/i);
    expect(save).not.toHaveBeenCalled();
  });

  it("rejects cart quantity updates above 20", async () => {
    const token = authenticateAsTestUser();

    const response = await request(app)
      .patch("/cart/items/D0001")
      .set("Authorization", `Bearer ${token}`)
      .send({
        quantity: 21
      });

    expect(response.status).toBe(400);
    expect(response.body.error).toMatch(/between 1 and 20/i);
    expect(mocks.cartFindOneAndUpdate).not.toHaveBeenCalled();
  });
});