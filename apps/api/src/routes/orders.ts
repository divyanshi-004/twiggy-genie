import { Router } from "express";
import { createHash, randomUUID } from "node:crypto";
import mongoose from "mongoose";
import { z } from "zod";

import { authenticate } from "../middleware/authenticate.js";
import { User } from "../models/User.js";
import { Cart } from "../models/Cart.js";
import { Dish } from "../models/Dish.js";
import { Restaurant } from "../models/Restaurant.js";
import { Order } from "../models/Order.js";
import { OrderConfirmation } from "../models/OrderConfirmation.js";

import {
  isDishAllowed,
  getUserCoordinates,
  haversineDistanceKm,
  calculateDeliveryETA,
  calculateSubtotal
} from "../services/commerceRules.js";

const router = Router();
router.use(authenticate);

const previewExpiryMs = 10 * 60 * 1000;
const highValueThreshold = 2000;

class OrderFlowError extends Error {
  constructor(
    message: string,
    public statusCode: number
  ) {
    super(message);
    this.name = "OrderFlowError";
  }
}

const confirmationSchema = z.object({
  confirmation_id: z.string().uuid()
}).strict();

const highValueSchema = confirmationSchema.extend({
  confirmed: z.boolean()
}).strict();

function getCartItems(cart: any): any[] {
  return (cart.items ?? []).map((item: any) => {
    if (
      typeof item.dish_id !== "string" ||
      typeof item.restaurant_id !== "string" ||
      !Number.isInteger(item.quantity) ||
      item.quantity < 1 ||
      item.quantity > 20 ||
      typeof item.unit_price !== "number" ||
      !Number.isFinite(item.unit_price) ||
      item.unit_price < 0
    ) {
      throw new OrderFlowError(
        "Your cart contains an invalid or unsafe item.",
        400
      );
    }

    return {
      dish_id: item.dish_id,
      restaurant_id: item.restaurant_id,
      quantity: item.quantity,
      unit_price: item.unit_price
    };
  });
}

function publicOrder(order: any): any {
  const record = order?.toObject?.() ?? order;

  if (!record || typeof record !== "object") {
    return record;
  }

  const {
    user_id: _userId,
    __v: _version,
    password_hash: _passwordHash,
    ...safeOrder
  } = record;

  return safeOrder;
}

function createCartHash(userId: string, items: any[]): string {
  const canonical = {
    user_id: userId,
    items
  };

  return createHash("sha256")
    .update(JSON.stringify(canonical))
    .digest("hex");
}

async function getOrderContext(
  userId: string,
  session?: mongoose.ClientSession
): Promise<any> {
  let userQuery = User.findById(userId);
  let cartQuery = Cart.findOne({ user_id: userId });

  if (session) {
    userQuery = userQuery.session(session);
    cartQuery = cartQuery.session(session);
  }

  const [user, cart] = await Promise.all([
    userQuery,
    cartQuery
  ]);

  if (!user || !user.is_active) {
    throw new OrderFlowError("User account is unavailable.", 401);
  }

  if (!cart || cart.items.length === 0) {
    throw new OrderFlowError("Your cart is empty.", 400);
  }

  const itemSnapshots = getCartItems(cart);
  const restaurantIds = [
    ...new Set(itemSnapshots.map(item => item.restaurant_id))
  ];

  if (restaurantIds.length !== 1) {
    throw new OrderFlowError(
      "An order can contain items from only one restaurant.",
      400
    );
  }

  const restaurantId = restaurantIds[0];

  let restaurantQuery = Restaurant.findOne({
    id: restaurantId,
    city: user.city
  });

  let dishQuery = Dish.find({
    id: { $in: itemSnapshots.map(item => item.dish_id) }
  });

  let cityRestaurantsQuery = Restaurant.find({
    city: user.city
  }).select("city lat lng").lean();

  if (session) {
    restaurantQuery = restaurantQuery.session(session);
    dishQuery = dishQuery.session(session);
    cityRestaurantsQuery = cityRestaurantsQuery.session(session);
  }

  const [restaurant, dishes, cityRestaurants] = await Promise.all([
    restaurantQuery,
    dishQuery,
    cityRestaurantsQuery
  ]);

  if (!restaurant) {
    throw new OrderFlowError(
      "Restaurant is unavailable in your city.",
      409
    );
  }

  if (!restaurant.is_open) {
    throw new OrderFlowError(
      "This restaurant is closed and cannot accept orders.",
      409
    );
  }

  const dishMap = new Map(
    dishes.map(dish => [dish.id, dish])
  );

  const orderItems = [];

  for (const snapshot of itemSnapshots) {
    const dish = dishMap.get(snapshot.dish_id);

    if (!dish || dish.restaurant_id !== restaurant.id) {
      throw new OrderFlowError(
        `Dish ${snapshot.dish_id} is no longer available.`,
        409
      );
    }

    if (!isDishAllowed(
      {
        diet: user.diet,
        allergens: user.allergens ?? []
      },
      {
        veg_type: dish.veg_type,
        jain_friendly: dish.jain_friendly,
        allergens: dish.allergens ?? []
      }
    )) {
      throw new OrderFlowError(
        `Dish ${dish.id} violates your current dietary or allergen restrictions.`,
        403
      );
    }

    if (dish.price !== snapshot.unit_price) {
      throw new OrderFlowError(
        `The price of ${dish.name} has changed. Please refresh your cart.`,
        409
      );
    }

    orderItems.push({
      dish_id: dish.id,
      restaurant_id: restaurant.id,
      name: dish.name,
      veg_type: dish.veg_type,
      jain_friendly: dish.jain_friendly,
      allergens: dish.allergens ?? [],
      unit_price: dish.price,
      prep_minutes: dish.prep_minutes,
      quantity: snapshot.quantity
    });
  }

  const subtotal = calculateSubtotal(orderItems);

  if (!Number.isFinite(subtotal) || subtotal <= 0) {
    throw new OrderFlowError("Invalid order total.", 400);
  }

  const origin = getUserCoordinates(
    user,
    cityRestaurants as any
  );

  if (!origin) {
    throw new OrderFlowError(
      "Could not determine delivery coordinates for your city.",
      422
    );
  }

  const distance = haversineDistanceKm(
    restaurant.lat,
    restaurant.lng,
    origin.lat,
    origin.lng
  );

  const prepMinutes = Math.max(
    ...orderItems.map(item => item.prep_minutes)
  );

  const eta = calculateDeliveryETA(prepMinutes, distance);

  const deliveryAddress = user.address
    ? user.address.toObject?.() ?? user.address
    : {
        label: "City-centre estimate",
        line1: user.city,
        lat: origin.lat,
        lng: origin.lng,
        source: "evaluation_profile_fallback"
      };

  return {
    user,
    cart,
    restaurant,
    orderItems,
    subtotal,
    eta,
    deliveryAddress,
    cartUpdatedAt: cart.updatedAt
  };
}

// PREVIEW ORDER
router.post("/orders/preview", async (_req, res) => {
  try {
    const userId = String(res.locals.userId);
    const context = await getOrderContext(userId);

    const cartItems = getCartItems(context.cart);
    const cartHash = createCartHash(userId, cartItems);

    // Only one active preview per user.
    await OrderConfirmation.updateMany(
      { user_id: userId, status: "PENDING" },
      { $set: { status: "INVALIDATED" } }
    );

    const confirmationId = randomUUID();
    const expiry = new Date(Date.now() + previewExpiryMs);

    const requiresHighValueConfirmation =
      context.subtotal > highValueThreshold;

    await OrderConfirmation.create({
      confirmation_id: confirmationId,
      user_id: context.user._id,
      cart_hash: cartHash,
      cart_updated_at: context.cartUpdatedAt,
      subtotal: context.subtotal,
      requires_high_value_confirmation:
        requiresHighValueConfirmation,
      high_value_confirmed: false,
      expires_at: expiry,
      status: "PENDING"
    });

    return res.status(200).json({
      confirmation_id: confirmationId,
      expires_at: expiry,
      restaurant: {
        id: context.restaurant.id,
        name: context.restaurant.name
      },
      items: context.orderItems,
      subtotal: context.subtotal,
      delivery_fee: 0,
      total: context.subtotal,
      estimated_delivery: context.eta,
      requires_high_value_confirmation:
        requiresHighValueConfirmation,
      high_value_confirmation_message:
        requiresHighValueConfirmation
          ? "Your order exceeds INR 2,000. A separate explicit confirmation is required."
          : null,
      requires_user_confirmation: true
    });
  } catch (error) {
    if (error instanceof OrderFlowError) {
      return res.status(error.statusCode).json({
        error: error.message
      });
    }

    console.error("Order preview failed:", error);

    return res.status(500).json({
      error: "Could not preview order."
    });
  }
});

// ADDITIONAL EXPLICIT CONFIRMATION FOR ORDERS ABOVE INR 2,000
router.post("/orders/confirm-high-value", async (req, res) => {
  const parsed = highValueSchema.safeParse(req.body);

  if (!parsed.success) {
    return res.status(400).json({
      error: "Invalid high-value confirmation.",
      details: parsed.error.issues
    });
  }

  try {
    const userId = String(res.locals.userId);

    const confirmation = await OrderConfirmation.findOne({
      confirmation_id: parsed.data.confirmation_id,
      user_id: userId,
      status: "PENDING",
      expires_at: { $gt: new Date() }
    });

    if (!confirmation) {
      return res.status(409).json({
        error: "Confirmation ID is invalid or expired."
      });
    }

    if (!confirmation.requires_high_value_confirmation) {
      return res.status(400).json({
        error: "This order does not require additional confirmation."
      });
    }

    if (!parsed.data.confirmed) {
      await OrderConfirmation.updateOne(
        { _id: confirmation._id, status: "PENDING" },
        { $set: { status: "INVALIDATED" } }
      );

      return res.status(409).json({
        error: "High-value order was not confirmed."
      });
    }

    const updated = await OrderConfirmation.findOneAndUpdate(
      {
        _id: confirmation._id,
        user_id: userId,
        status: "PENDING",
        expires_at: { $gt: new Date() },
        high_value_confirmed: false
      },
      { $set: { high_value_confirmed: true } },
      { returnDocument: "after" }
    );

    if (!updated) {
      return res.status(409).json({
        error: "Confirmation could not be accepted."
      });
    }

    return res.status(200).json({
      message: "Additional high-value confirmation recorded.",
      confirmation_id: updated.confirmation_id,
      ready_for_placement: true
    });
  } catch (error) {
    console.error("High-value confirmation failed:", error);

    return res.status(500).json({
      error: "Could not record additional confirmation."
    });
  }
});

// PLACE ORDER � VALID CONFIRMATION REQUIRED
router.post("/orders", async (req, res) => {
  const parsed = confirmationSchema.safeParse(req.body);

  if (!parsed.success) {
    return res.status(400).json({
      error: "A valid confirmation_id is required.",
      details: parsed.error.issues
    });
  }

  const userId = String(res.locals.userId);
  const session = await mongoose.startSession();

  try {
    let createdOrder: any = null;

    await session.withTransaction(async () => {
      const confirmation = await OrderConfirmation.findOne({
        confirmation_id: parsed.data.confirmation_id,
        user_id: userId,
        status: "PENDING",
        expires_at: { $gt: new Date() }
      }).session(session);

      if (!confirmation) {
        throw new OrderFlowError(
          "Confirmation is invalid, expired, already used or belongs to another user.",
          409
        );
      }

      const context = await getOrderContext(userId, session);

      const cartItems = getCartItems(context.cart);
      const currentHash = createCartHash(userId, cartItems);

      if (
        currentHash !== confirmation.cart_hash ||
        context.cartUpdatedAt?.getTime() !==
          confirmation.cart_updated_at.getTime()
      ) {
        throw new OrderFlowError(
          "Your cart has changed since preview. Please preview the order again.",
          409
        );
      }

      if (context.subtotal !== confirmation.subtotal) {
        throw new OrderFlowError(
          "Order total changed. Please preview the order again.",
          409
        );
      }

      if (
        confirmation.requires_high_value_confirmation &&
        !confirmation.high_value_confirmed
      ) {
        throw new OrderFlowError(
          "Additional explicit confirmation is required for orders above INR 2,000.",
          409
        );
      }

      // Atomic claim: the same confirmation cannot be consumed twice.
      const claimed = await OrderConfirmation.findOneAndUpdate(
        {
          _id: confirmation._id,
          user_id: userId,
          status: "PENDING",
          expires_at: { $gt: new Date() }
        },
        {
          $set: {
            status: "CONSUMED",
            consumed_at: new Date()
          }
        },
        {
          returnDocument: "after",
          session
        }
      );

      if (!claimed) {
        throw new OrderFlowError(
          "Confirmation has already been used.",
          409
        );
      }

      const orderNumber =
        `TWG-${Date.now()}-${randomUUID().slice(0, 8).toUpperCase()}`;

      const [order] = await Order.create([{
        order_number: orderNumber,
        user_id: context.user._id,
        restaurant_id: context.restaurant.id,
        restaurant_name: context.restaurant.name,
        items: context.orderItems,
        subtotal: context.subtotal,
        delivery_fee: 0,
        total: context.subtotal,
        estimated_delivery_minutes:
          context.eta.total_minutes,
        delivery_address: context.deliveryAddress,
        status: "PLACED",
        status_history: [{
          status: "PLACED",
          at: new Date(),
          note: "Order placed after valid user confirmation."
        }]
      }], { session });

      const cleared = await Cart.updateOne(
        { _id: context.cart._id, user_id: userId },
        { $set: { items: [] } },
        { session }
      );

      if (cleared.matchedCount !== 1) {
        throw new OrderFlowError(
          "Cart could not be cleared safely.",
          409
        );
      }

      createdOrder = order;
    });

    return res.status(201).json({
      message: "Order placed successfully.",
      order: {
        id: createdOrder._id.toString(),
        order_number: createdOrder.order_number,
        restaurant_name: createdOrder.restaurant_name,
        total: createdOrder.total,
        status: createdOrder.status,
        estimated_delivery_minutes:
          createdOrder.estimated_delivery_minutes
      }
    });
  } catch (error) {
    if (error instanceof OrderFlowError) {
      return res.status(error.statusCode).json({
        error: error.message
      });
    }

    console.error("Order placement failed:", error);

    return res.status(500).json({
      error: "Could not place order."
    });
  } finally {
    await session.endSession();
  }
});

// LIST MY ORDERS
router.get("/orders", async (_req, res) => {
  try {
    const orders = await Order.find({
      user_id: res.locals.userId
    })
      .sort({ createdAt: -1 })
      .limit(50)
      .lean();

    return res.status(200).json({
      count: orders.length,
      orders: orders.map(publicOrder)
    });
  } catch (error) {
    console.error("Order listing failed:", error);

    return res.status(500).json({
      error: "Could not retrieve orders."
    });
  }
});

// TRACK MY ORDER
router.get("/orders/:id", async (req, res) => {
  try {
    const lookup: Record<string, unknown> = {
      user_id: res.locals.userId
    };

    if (mongoose.isValidObjectId(req.params.id)) {
      lookup._id = req.params.id;
    } else {
      lookup.order_number = req.params.id;
    }

    const order = await Order.findOne(lookup).lean();

    if (!order) {
      return res.status(404).json({
        error: "Order not found."
      });
    }

    return res.status(200).json({
      order: publicOrder(order)
    });
  } catch (error) {
    console.error("Order tracking failed:", error);

    return res.status(500).json({
      error: "Could not track order."
    });
  }
});

// CANCEL MY ORDER
router.post("/orders/:id/cancel", async (req, res) => {
  try {
    const lookup: Record<string, unknown> = {
      user_id: res.locals.userId
    };

    if (mongoose.isValidObjectId(req.params.id)) {
      lookup._id = req.params.id;
    } else {
      lookup.order_number = req.params.id;
    }

    const order = await Order.findOne(lookup);

    if (!order) {
      return res.status(404).json({
        error: "Order not found."
      });
    }

    const cancellable = [
      "PLACED",
      "ACCEPTED",
      "PREPARING"
    ];

    if (!cancellable.includes(order.status)) {
      return res.status(409).json({
        error: `Order cannot be cancelled in ${order.status} status.`
      });
    }

    const updated = await Order.findOneAndUpdate(
      {
        _id: order._id,
        user_id: res.locals.userId,
        status: { $in: cancellable }
      },
      {
        $set: { status: "CANCELLED" },
        $push: {
          status_history: {
            status: "CANCELLED",
            at: new Date(),
            note: "Cancelled by the customer."
          }
        }
      },
      { returnDocument: "after" }
    );

    if (!updated) {
      return res.status(409).json({
        error: "Order status changed; cancellation was not applied."
      });
    }

    return res.status(200).json({
      message: "Order cancelled successfully.",
      order: publicOrder(updated)
    });
  } catch (error) {
    console.error("Order cancellation failed:", error);

    return res.status(500).json({
      error: "Could not cancel order."
    });
  }
});

export default router;
