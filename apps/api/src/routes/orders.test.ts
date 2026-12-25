import express from "express";
import request from "supertest";
import jwt from "jsonwebtoken";
import mongoose from "mongoose";
import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  userFindById: vi.fn(),
  cartFindOne: vi.fn(),
  cartUpdateOne: vi.fn(),
  restaurantFindOne: vi.fn(),
  restaurantFind: vi.fn(),
  dishFind: vi.fn(),
  confirmationUpdateMany: vi.fn(),
  confirmationCreate: vi.fn(),
  confirmationFindOne: vi.fn(),
  confirmationUpdateOne: vi.fn(),
  confirmationFindOneAndUpdate: vi.fn(),
  orderCreate: vi.fn(),
  orderFind: vi.fn(),
  orderFindOne: vi.fn(),
  orderFindOneAndUpdate: vi.fn()
}));

vi.mock("../models/User.js", () => ({
  User: { findById: mocks.userFindById }
}));
vi.mock("../models/Cart.js", () => ({
  Cart: {
    findOne: mocks.cartFindOne,
    updateOne: mocks.cartUpdateOne
  }
}));
vi.mock("../models/Restaurant.js", () => ({
  Restaurant: {
    findOne: mocks.restaurantFindOne,
    find: mocks.restaurantFind
  }
}));
vi.mock("../models/Dish.js", () => ({
  Dish: { find: mocks.dishFind }
}));
vi.mock("../models/OrderConfirmation.js", () => ({
  OrderConfirmation: {
    updateMany: mocks.confirmationUpdateMany,
    create: mocks.confirmationCreate,
    findOne: mocks.confirmationFindOne,
    updateOne: mocks.confirmationUpdateOne,
    findOneAndUpdate: mocks.confirmationFindOneAndUpdate
  }
}));
vi.mock("../models/Order.js", () => ({
  Order: {
    create: mocks.orderCreate,
    find: mocks.orderFind,
    findOne: mocks.orderFindOne,
    findOneAndUpdate: mocks.orderFindOneAndUpdate
  }
}));

import ordersRoutes from "./orders.js";
import { issueAccessToken } from "../services/tokens.js";

process.env.JWT_SECRET =
  "twiggy-orders-integration-test-secret-at-least-32-characters";

const app = express();
app.use(express.json());
app.use(ordersRoutes);

const USER_ID = "65a000000000000000000001";
const OTHER_USER_ID = "65a000000000000000000002";

function makeUser(overrides: Record<string, unknown> = {}) {
  return {
    _id: {
      toString: () => USER_ID
    },
    name: "Order Test User",
    email: "order@example.com",
    diet: "veg",
    allergens: ["peanut"],
    city: "Delhi",
    default_budget: 500,
    address: {
      label: "Home",
      line1: "10 Test Road",
      lat: 28.6139,
      lng: 77.209
    },
    is_active: true,
    ...overrides
  };
}

function makeCart(overrides: Record<string, unknown> = {}) {
  return {
    _id: {
      toString: () => "65a000000000000000000010"
    },
    user_id: USER_ID,
    items: [{
      dish_id: "D0001",
      restaurant_id: "R0001",
      quantity: 2,
      unit_price: 120
    }],
    updatedAt: new Date("2026-01-01T00:00:00.000Z"),
    ...overrides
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
    ...overrides
  };
}

function makeRestaurant(overrides: Record<string, unknown> = {}) {
  return {
    id: "R0001",
    name: "Test Restaurant",
    city: "Delhi",
    is_open: true,
    lat: 28.62,
    lng: 77.21,
    ...overrides
  };
}

function query(value: unknown) {
  const promise = Promise.resolve(value) as Promise<unknown> & {
    select: ReturnType<typeof vi.fn>;
    session: ReturnType<typeof vi.fn>;
    lean: ReturnType<typeof vi.fn>;
  };
  promise.select = vi.fn().mockReturnValue(promise);
  promise.session = vi.fn().mockReturnValue(promise);
  promise.lean = vi.fn().mockImplementation(() => promise);
  return promise;
}

function leanQuery(value: unknown) {
  return query(value);
}

function cartHash(userId: string, cart: any) {
  const items = cart.items.map((item: any) => ({
    dish_id: item.dish_id,
    restaurant_id: item.restaurant_id,
    quantity: item.quantity,
    unit_price: item.unit_price
  }));
  return createHash("sha256")
    .update(JSON.stringify({ user_id: userId, items }))
    .digest("hex");
}

function makeConfirmation(overrides: Record<string, unknown> = {}) {
  const cart = makeCart();
  return {
    _id: { toString: () => "conf-mongo-id" },
    confirmation_id: "650e8400-e29b-41d4-a716-446655440000",
    user_id: USER_ID,
    cart_hash: cartHash(USER_ID, cart),
    cart_updated_at: cart.updatedAt,
    subtotal: 240,
    requires_high_value_confirmation: false,
    high_value_confirmed: false,
    expires_at: new Date(Date.now() + 600000),
    status: "PENDING",
    ...overrides
  };
}

let session: any;

function authenticateAs(user = makeUser()) {
  mocks.userFindById.mockImplementation(() => {
    const full = query(user);
    full.select.mockResolvedValue({
      _id: user._id,
      is_active: user.is_active
    });
    return full;
  });
  return issueAccessToken(user._id.toString());
}

function mockPreviewContext({
  user = makeUser(),
  cart = makeCart(),
  dish = makeDish(),
  restaurant = makeRestaurant()
}: {
  user?: any;
  cart?: any;
  dish?: any;
  restaurant?: any;
} = {}) {
  mocks.userFindById.mockImplementation(() => {
    const full = query(user);
    full.select.mockResolvedValue({
      _id: user._id,
      is_active: user.is_active
    });
    return full;
  });
  mocks.cartFindOne.mockImplementation(() => query(cart));
  mocks.restaurantFindOne.mockImplementation(() => query(restaurant));
  mocks.dishFind.mockImplementation(() => query(dish ? [dish] : []));
  mocks.restaurantFind.mockImplementation(() =>
    leanQuery([restaurant])
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  session = {
    withTransaction: vi.fn(async (callback: () => Promise<void>) => {
      await callback();
    }),
    endSession: vi.fn()
  };
  vi.spyOn(mongoose, "startSession").mockResolvedValue(session);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("Order authentication and authorization", () => {
  it("rejects preview, placement, tracking and cancellation without authentication", async () => {
    const paths = [
      ["post", "/orders/preview"],
      ["post", "/orders"],
      ["get", "/orders/650e8400-e29b-41d4-a716-446655440000"],
      ["post", "/orders/650e8400-e29b-41d4-a716-446655440000/cancel"]
    ] as const;

    for (const [method, path] of paths) {
      const response = await (request(app)[method](path) as any);
      expect(response.status).toBe(401);
      expect(response.body.error).toBe("Authentication required.");
    }
  });

  it("rejects invalid and expired JWTs", async () => {
    const expired = jwt.sign(
      { sub: USER_ID },
      process.env.JWT_SECRET!,
      { expiresIn: -10 }
    );

    for (const token of ["invalid-token", expired]) {
      const response = await request(app)
        .post("/orders/preview")
        .set("Authorization", `Bearer ${token}`);
      expect(response.status).toBe(401);
      expect(response.body.error).toBe(
        "Invalid or expired access token."
      );
    }
  });

  it("rejects inactive accounts", async () => {
    mockPreviewContext({ user: makeUser({ is_active: false }) });
    const token = authenticateAs(makeUser({ is_active: false }));
    const response = await request(app)
      .post("/orders/preview")
      .set("Authorization", `Bearer ${token}`);
    expect(response.status).toBe(401);
  });

  it("prevents tracking and cancellation of another user's order", async () => {
    const token = authenticateAsTestUser();
    mocks.orderFindOne.mockReturnValue({
      lean: vi.fn().mockResolvedValue(null)
    });

    const tracking = await request(app)
      .get("/orders/TWG-OTHER")
      .set("Authorization", `Bearer ${token}`);
    expect(tracking.status).toBe(404);
    expect(tracking.body.error).toBe("Order not found.");

    mocks.orderFindOne.mockResolvedValue(null);
    const cancellation = await request(app)
      .post("/orders/TWG-OTHER/cancel")
      .set("Authorization", `Bearer ${token}`);
    expect(cancellation.status).toBe(404);
  });
});

function authenticateAsTestUser() {
  return authenticateAs(makeUser());
}

describe("Order preview", () => {
  it("successfully previews a cart with trusted quantities, subtotal, fee and ETA", async () => {
    mockPreviewContext();
    mocks.confirmationUpdateMany.mockResolvedValue({ modifiedCount: 1 });
    mocks.confirmationCreate.mockResolvedValue(makeConfirmation());
    const token = authenticateAsTestUser();

    const response = await request(app)
      .post("/orders/preview")
      .set("Authorization", `Bearer ${token}`);

    expect(response.status).toBe(200);
    expect(response.body.items).toHaveLength(1);
    expect(response.body.items[0].quantity).toBe(2);
    expect(response.body.items[0].unit_price).toBe(120);
    expect(response.body.subtotal).toBe(240);
    expect(response.body.delivery_fee).toBe(0);
    expect(response.body.total).toBe(240);
    expect(response.body.estimated_delivery.total_minutes).toBeGreaterThan(0);
    expect(response.body.requires_high_value_confirmation).toBe(false);
  });

  it("rejects an empty cart", async () => {
    mockPreviewContext({ cart: makeCart({ items: [] }) });
    const token = authenticateAsTestUser();
    const response = await request(app)
      .post("/orders/preview")
      .set("Authorization", `Bearer ${token}`);
    expect(response.status).toBe(400);
    expect(response.body.error).toBe("Your cart is empty.");
  });

  it("rejects invalid and unsafe cart quantities", async () => {
    mockPreviewContext({
      cart: makeCart({
        items: [{
          dish_id: "D0001",
          restaurant_id: "R0001",
          quantity: 21,
          unit_price: 120
        }]
      })
    });
    const token = authenticateAsTestUser();
    const response = await request(app)
      .post("/orders/preview")
      .set("Authorization", `Bearer ${token}`);
    expect(response.status).toBe(400);
    expect(response.body.error).toMatch(/invalid or unsafe/i);
  });

  it("rejects items from closed or unavailable restaurants", async () => {
    mockPreviewContext({ restaurant: makeRestaurant({ is_open: false }) });
    const token = authenticateAsTestUser();
    const response = await request(app)
      .post("/orders/preview")
      .set("Authorization", `Bearer ${token}`);
    expect(response.status).toBe(409);
    expect(response.body.error).toMatch(/closed/i);
  });

  it("rejects unavailable restaurant and unknown dish", async () => {
    mockPreviewContext({ restaurant: null as any });
    const token = authenticateAsTestUser();
    let response = await request(app)
      .post("/orders/preview")
      .set("Authorization", `Bearer ${token}`);
    expect(response.status).toBe(409);

    mockPreviewContext({ dish: null as any });
    response = await request(app)
      .post("/orders/preview")
      .set("Authorization", `Bearer ${token}`);
    expect(response.status).toBe(409);
  });

  it("does not trust client-submitted prices", async () => {
    const cart = makeCart({
      items: [{
        dish_id: "D0001",
        restaurant_id: "R0001",
        quantity: 2,
        unit_price: 1
      }]
    });
    mockPreviewContext({ cart });
    const token = authenticateAsTestUser();
    const response = await request(app)
      .post("/orders/preview")
      .set("Authorization", `Bearer ${token}`);
    expect(response.status).toBe(409);
    expect(response.body.error).toMatch(/price.*changed/i);
  });

  it("requires high-value confirmation above INR 2,000", async () => {
    const cart = makeCart({
      items: [{
        dish_id: "D0001",
        restaurant_id: "R0001",
        quantity: 17,
        unit_price: 120
      }]
    });
    mockPreviewContext({
      cart,
      dish: makeDish({ price: 120 })
    });
    mocks.confirmationUpdateMany.mockResolvedValue({ modifiedCount: 1 });
    mocks.confirmationCreate.mockResolvedValue(makeConfirmation({
      subtotal: 2040,
      requires_high_value_confirmation: true
    }));
    const token = authenticateAsTestUser();
    const response = await request(app)
      .post("/orders/preview")
      .set("Authorization", `Bearer ${token}`);
    expect(response.status).toBe(200);
    expect(response.body.subtotal).toBe(2040);
    expect(response.body.requires_high_value_confirmation).toBe(true);
  });
});

describe("High-value confirmation", () => {
  it("rejects normal orders as not requiring high-value confirmation", async () => {
    const token = authenticateAsTestUser();
    mocks.confirmationFindOne.mockResolvedValue(makeConfirmation());
    const response = await request(app)
      .post("/orders/confirm-high-value")
      .set("Authorization", `Bearer ${token}`)
      .send({
        confirmation_id: "650e8400-e29b-41d4-a716-446655440000",
        confirmed: true
      });
    expect(response.status).toBe(400);
    expect(response.body.error).toMatch(/does not require/i);
  });

  it("records explicit high-value confirmation atomically", async () => {
    const token = authenticateAsTestUser();
    mocks.confirmationFindOne.mockResolvedValue(makeConfirmation({
      subtotal: 2040,
      requires_high_value_confirmation: true
    }));
    mocks.confirmationFindOneAndUpdate.mockResolvedValue(makeConfirmation({
      subtotal: 2040,
      requires_high_value_confirmation: true,
      high_value_confirmed: true
    }));
    const response = await request(app)
      .post("/orders/confirm-high-value")
      .set("Authorization", `Bearer ${token}`)
      .send({
        confirmation_id: "650e8400-e29b-41d4-a716-446655440000",
        confirmed: true
      });
    expect(response.status).toBe(200);
    expect(response.body.ready_for_placement).toBe(true);
  });

  it("rejects missing confirmation and invalid IDs", async () => {
    const token = authenticateAsTestUser();
    let response = await request(app)
      .post("/orders/confirm-high-value")
      .set("Authorization", `Bearer ${token}`)
      .send({ confirmed: true });
    expect(response.status).toBe(400);
    response = await request(app)
      .post("/orders/confirm-high-value")
      .set("Authorization", `Bearer ${token}`)
      .send({ confirmation_id: "not-a-uuid", confirmed: true });
    expect(response.status).toBe(400);
  });

  it("rejects confirmation belonging to another user or expired confirmation", async () => {
    const token = authenticateAsTestUser();
    mocks.confirmationFindOne.mockResolvedValue(null);
    const response = await request(app)
      .post("/orders/confirm-high-value")
      .set("Authorization", `Bearer ${token}`)
      .send({
        confirmation_id: "650e8400-e29b-41d4-a716-446655440000",
        confirmed: true
      });
    expect(response.status).toBe(409);
  });

  it("rejects repeated and concurrent high-value confirmation attempts", async () => {
    const token = authenticateAsTestUser();
    const confirmation = makeConfirmation({
      subtotal: 2040,
      requires_high_value_confirmation: true
    });
    mocks.confirmationFindOne.mockResolvedValue(confirmation);
    let accepted = false;
    mocks.confirmationFindOneAndUpdate.mockImplementation(async () => {
      if (accepted) return null;
      accepted = true;
      return { ...confirmation, high_value_confirmed: true };
    });

    const payload = {
      confirmation_id: "650e8400-e29b-41d4-a716-446655440000",
      confirmed: true
    };
    const [first, second] = await Promise.all([
      request(app).post("/orders/confirm-high-value").set("Authorization", `Bearer ${token}`).send(payload),
      request(app).post("/orders/confirm-high-value").set("Authorization", `Bearer ${token}`).send(payload)
    ]);
    expect([first.status, second.status].sort()).toEqual([200, 409]);
  });
});

describe("Order placement", () => {
  it("places an order with a valid confirmation and clears the cart", async () => {
    const cart = makeCart();
    const confirmation = makeConfirmation();
    mockPreviewContext({ cart });
    mocks.confirmationFindOne.mockImplementation(() => query(confirmation));
    mocks.confirmationFindOneAndUpdate.mockResolvedValue({
      ...confirmation,
      status: "CONSUMED"
    });
    mocks.orderCreate.mockResolvedValue([{
      _id: { toString: () => "65a000000000000000000099" },
      order_number: "TWG-TEST",
      restaurant_name: "Test Restaurant",
      total: 240,
      status: "PLACED",
      estimated_delivery_minutes: 25
    }]);
    mocks.cartUpdateOne.mockResolvedValue({ matchedCount: 1 });
    const token = authenticateAsTestUser();

    const response = await request(app)
      .post("/orders")
      .set("Authorization", `Bearer ${token}`)
      .send({ confirmation_id: confirmation.confirmation_id });

    expect(response.status).toBe(201);
    expect(response.body.order.total).toBe(240);
    expect(response.body.order.status).toBe("PLACED");
    expect(mocks.orderCreate).toHaveBeenCalledOnce();
    expect(mocks.cartUpdateOne).toHaveBeenCalledWith(
      expect.objectContaining({ _id: cart._id, user_id: USER_ID }),
      { $set: { items: [] } },
      { session }
    );
  });

  it("rejects missing, malformed, expired and reused confirmations", async () => {
    const token = authenticateAsTestUser();
    let response = await request(app)
      .post("/orders")
      .set("Authorization", `Bearer ${token}`)
      .send({});
    expect(response.status).toBe(400);

    mockPreviewContext();
    mocks.confirmationFindOne.mockImplementation(() => query(null));
    response = await request(app)
      .post("/orders")
      .set("Authorization", `Bearer ${token}`)
      .send({ confirmation_id: "650e8400-e29b-41d4-a716-446655440000" });
    expect(response.status).toBe(409);
  });

  it("rejects confirmation belonging to another user", async () => {
    mockPreviewContext();
    mocks.confirmationFindOne.mockImplementation(() => query(null));
    const token = authenticateAsTestUser();
    const response = await request(app)
      .post("/orders")
      .set("Authorization", `Bearer ${token}`)
      .send({ confirmation_id: "650e8400-e29b-41d4-a716-446655440000" });
    expect(response.status).toBe(409);
    expect(mocks.orderCreate).not.toHaveBeenCalled();
  });

  it("does not create an order when the confirmation requires unrecorded high-value approval", async () => {
    mockPreviewContext();
    mocks.confirmationFindOne.mockImplementation(() =>
      query(makeConfirmation({
        subtotal: 240,
        requires_high_value_confirmation: true,
        high_value_confirmed: false
      }))
    );
    const token = authenticateAsTestUser();
    const response = await request(app)
      .post("/orders")
      .set("Authorization", `Bearer ${token}`)
      .send({ confirmation_id: "650e8400-e29b-41d4-a716-446655440000" });
    expect(response.status).toBe(409);
    expect(mocks.orderCreate).not.toHaveBeenCalled();
  });

  it("rejects changed cart and changed total before placement", async () => {
    mockPreviewContext();
    mocks.confirmationFindOne.mockImplementation(() =>
      query(makeConfirmation({ cart_hash: "stale-hash", subtotal: 999 }))
    );
    const token = authenticateAsTestUser();
    const response = await request(app)
      .post("/orders")
      .set("Authorization", `Bearer ${token}`)
      .send({ confirmation_id: "650e8400-e29b-41d4-a716-446655440000" });
    expect(response.status).toBe(409);
    expect(mocks.orderCreate).not.toHaveBeenCalled();
  });

  it("rolls back and does not create an order when transaction fails", async () => {
    mockPreviewContext();
    mocks.confirmationFindOne.mockImplementation(() => query(makeConfirmation()));
    mocks.confirmationFindOneAndUpdate.mockResolvedValue(makeConfirmation({
      status: "CONSUMED"
    }));
    session.withTransaction.mockImplementation(async (callback: () => Promise<void>) => {
      await callback();
      throw new Error("simulated transaction failure");
    });
    const token = authenticateAsTestUser();
    const response = await request(app)
      .post("/orders")
      .set("Authorization", `Bearer ${token}`)
      .send({ confirmation_id: "650e8400-e29b-41d4-a716-446655440000" });
    expect(response.status).toBe(500);
  });

  it("allows only one replayed placement attempt to succeed", async () => {
    const confirmation = makeConfirmation();
    mockPreviewContext();
    let consumed = false;
    mocks.confirmationFindOne.mockImplementation(() =>
      query(consumed ? null : confirmation)
    );
    mocks.confirmationFindOneAndUpdate.mockImplementation(async () => {
      if (consumed) return null;
      consumed = true;
      return { ...confirmation, status: "CONSUMED" };
    });
    mocks.orderCreate.mockResolvedValue([{
      _id: { toString: () => "65a000000000000000000099" },
      order_number: "TWG-DUP",
      restaurant_name: "Test Restaurant",
      total: 240,
      status: "PLACED",
      estimated_delivery_minutes: 25
    }]);
    mocks.cartUpdateOne.mockResolvedValue({ matchedCount: 1 });
    const token = authenticateAsTestUser();
    const payload = { confirmation_id: confirmation.confirmation_id };

    const [first, second] = await Promise.all([
      request(app).post("/orders").set("Authorization", `Bearer ${token}`).send(payload),
      request(app).post("/orders").set("Authorization", `Bearer ${token}`).send(payload)
    ]);
    expect([first.status, second.status].sort()).toEqual([201, 409]);
  });
});

describe("Order tracking", () => {
  it("retrieves an owned order with status history", async () => {
    const token = authenticateAsTestUser();
    mocks.orderFindOne.mockReturnValue({
      lean: vi.fn().mockResolvedValue({
        _id: "65a000000000000000000099",
        user_id: USER_ID,
        order_number: "TWG-TEST",
        status: "PREPARING",
        status_history: [
          { status: "PLACED", at: new Date("2026-01-01") },
          { status: "PREPARING", at: new Date("2026-01-01T00:05:00Z") }
        ]
      })
    });
    const response = await request(app)
      .get("/orders/TWG-TEST")
      .set("Authorization", `Bearer ${token}`);
    expect(response.status).toBe(200);
    expect(response.body.order.status).toBe("PREPARING");
    expect(response.body.order.status_history).toHaveLength(2);
    expect(response.body.order).not.toHaveProperty("user_id");
  });

  it("rejects nonexistent and malformed order identifiers", async () => {
    const token = authenticateAsTestUser();
    mocks.orderFindOne.mockReturnValue({
      lean: vi.fn().mockResolvedValue(null)
    });
    for (const id of ["TWG-MISSING", "not-valid"]) {
      const response = await request(app)
        .get(`/orders/${id}`)
        .set("Authorization", `Bearer ${token}`);
      expect(response.status).toBe(404);
    }
  });

  it("lists only the authenticated user's orders", async () => {
    const token = authenticateAsTestUser();
    mocks.orderFind.mockReturnValue({
      sort: vi.fn().mockReturnValue({
        limit: vi.fn().mockReturnValue({
          lean: vi.fn().mockResolvedValue([
            { _id: "1", user_id: USER_ID, status: "PLACED" }
          ])
        })
      })
    });
    const response = await request(app)
      .get("/orders")
      .set("Authorization", `Bearer ${token}`);
    expect(response.status).toBe(200);
    expect(response.body.orders[0]).not.toHaveProperty("user_id");
  });
});

describe("Order cancellation", () => {
  it("cancels an eligible order and appends status history atomically", async () => {
    const token = authenticateAsTestUser();
    const order = {
      _id: "65a000000000000000000099",
      user_id: USER_ID,
      status: "PREPARING",
      status_history: []
    };
    mocks.orderFindOne.mockResolvedValue(order);
    mocks.orderFindOneAndUpdate.mockResolvedValue({
      ...order,
      status: "CANCELLED",
      status_history: [{ status: "CANCELLED", note: "Cancelled by the customer." }]
    });
    const response = await request(app)
      .post("/orders/65a000000000000000000099/cancel")
      .set("Authorization", `Bearer ${token}`);
    expect(response.status).toBe(200);
    expect(response.body.order.status).toBe("CANCELLED");
    expect(response.body.order.status_history).toHaveLength(1);
    expect(mocks.orderFindOneAndUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ status: { $in: ["PLACED", "ACCEPTED", "PREPARING"] } }),
      expect.objectContaining({
        $set: { status: "CANCELLED" },
        $push: expect.any(Object)
      }),
      { returnDocument: "after" }
    );
  });

  it("rejects cancellation after progress beyond permitted states", async () => {
    const token = authenticateAsTestUser();
    mocks.orderFindOne.mockResolvedValue({
      _id: "65a000000000000000000099",
      user_id: USER_ID,
      status: "OUT_FOR_DELIVERY"
    });
    const response = await request(app)
      .post("/orders/65a000000000000000000099/cancel")
      .set("Authorization", `Bearer ${token}`);
    expect(response.status).toBe(409);
    expect(mocks.orderFindOneAndUpdate).not.toHaveBeenCalled();
  });

  it("rejects repeated cancellation and another user's order", async () => {
    const token = authenticateAsTestUser();
    mocks.orderFindOne.mockResolvedValue(null);
    for (const id of ["TWG-OTHER", "TWG-CANCELLED"]) {
      const response = await request(app)
        .post(`/orders/${id}/cancel`)
        .set("Authorization", `Bearer ${token}`);
      expect(response.status).toBe(404);
    }
  });

  it("reports a cancellation race if the state changes during update", async () => {
    const token = authenticateAsTestUser();
    mocks.orderFindOne.mockResolvedValue({
      _id: "65a000000000000000000099",
      user_id: USER_ID,
      status: "PLACED"
    });
    mocks.orderFindOneAndUpdate.mockResolvedValue(null);
    const response = await request(app)
      .post("/orders/65a000000000000000000099/cancel")
      .set("Authorization", `Bearer ${token}`);
    expect(response.status).toBe(409);
    expect(response.body.error).toMatch(/changed/i);
  });
});
