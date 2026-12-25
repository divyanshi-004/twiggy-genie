
import { Router } from "express";
import { z } from "zod";

import { authenticate } from "../middleware/authenticate.js";
import { Restaurant } from "../models/Restaurant.js";
import { Dish } from "../models/Dish.js";
import { User } from "../models/User.js";
import { Cart } from "../models/Cart.js";

import {
  isDishAllowed,
  haversineDistanceKm,
  getUserCoordinates,
  calculateDeliveryETA,
  calculateSubtotal
} from "../services/commerceRules.js";

const router = Router();

type CartItemRecord = {
  dish_id: string;
  restaurant_id: string;
  name: string;
  veg_type: "veg" | "egg" | "nonveg";
  jain_friendly: boolean;
  allergens: string[];
  unit_price: number;
  prep_minutes: number;
  quantity: number;
};

router.use(authenticate);

const cities = [
  "Bengaluru", "Mumbai", "Delhi",
  "Hyderabad", "Chennai", "Pune"
] as const;

const addItemSchema = z.object({
  dish_id: z.string().regex(/^D\d{4}$/),
  quantity: z.number().int().min(1).max(20).default(1)
}).strict();

const quantitySchema = z.object({
  quantity: z.number().int().min(1).max(20)
}).strict();

async function getCurrentUser(userId: string) {
  const user = await User.findById(userId);

  if (!user || !user.is_active) {
    throw new Error("USER_UNAVAILABLE");
  }

  return user;
}

async function getUserCart(userId: string) {
  const cart = await Cart.findOneAndUpdate(
    { user_id: userId },
    { $setOnInsert: { user_id: userId, items: [] } },
    { upsert: true, returnDocument: "after", setDefaultsOnInsert: true }
  );

  return cart;
}

function queryNumber(value: unknown): number | undefined {
  if (typeof value !== "string" || value.trim() === "") {
    return undefined;
  }

  const number = Number(value);

  return Number.isFinite(number) ? number : undefined;
}

function queryBoolean(value: unknown): boolean | undefined {
  if (value === "true") return true;
  if (value === "false") return false;
  return undefined;
}

function profileFor(user: any) {
  return {
    diet: user.diet,
    allergens: user.allergens ?? []
  };
}

function dishIsSafe(user: any, dish: any): boolean {
  return isDishAllowed(profileFor(user), {
    veg_type: dish.veg_type,
    jain_friendly: dish.jain_friendly,
    allergens: dish.allergens ?? []
  });
}

function cartViolations(user: any, items: any[]) {
  const violations: Array<{
    dish_id: string;
    reason: string;
  }> = [];

  for (const item of items) {
    if (!dishIsSafe(user, item)) {
      violations.push({
        dish_id: item.dish_id,
        reason: "Dish violates the current dietary or allergen profile."
      });
    }
  }

  return violations;
}

async function buildCartSummary(user: any, cart: any) {
  const items = cart?.items ?? [];
  const subtotal = calculateSubtotal(items);

  if (items.length === 0) {
    return {
      items: [],
      subtotal: 0,
      delivery_fee: 0,
      total: 0,
      estimated_delivery: null,
      violations: []
    };
  }

  const restaurantId = items[0].restaurant_id;

  const restaurant = await Restaurant.findOne({
    id: restaurantId
  }).lean();

  const cityRestaurants = await Restaurant.find({
    city: user.city
  }).select("city lat lng").lean();

  let eta = null;

  if (restaurant) {
    const origin = getUserCoordinates(
      user,
      cityRestaurants
    );

    if (origin) {
      const distance = haversineDistanceKm(
        restaurant.lat,
        restaurant.lng,
        origin.lat,
        origin.lng
      );

      const prepMinutes = Math.max(
        ...items.map((item: any) => item.prep_minutes)
      );

      eta = calculateDeliveryETA(prepMinutes, distance);
    }
  }

  return {
    restaurant: restaurant
      ? {
          id: restaurant.id,
          name: restaurant.name,
          city: restaurant.city,
          is_open: restaurant.is_open
        }
      : null,
    items,
    subtotal,
    // The supplied dataset does not specify a delivery-fee schedule.
    delivery_fee: 0,
    total: subtotal,
    estimated_delivery: eta,
    violations: cartViolations(user, items)
  };
}

// RESTAURANT SEARCH
router.get("/restaurants", async (req, res) => {
  try {
    const user = await getCurrentUser(String(res.locals.userId));

    const requestedCity =
      typeof req.query.city === "string"
        ? req.query.city
        : user.city;

    if (!cities.includes(requestedCity as typeof cities[number])) {
      return res.status(400).json({
        error: "Unsupported city."
      });
    }

    if (requestedCity !== user.city) {
      return res.status(403).json({
        error: "Restaurant search is restricted to your profile city."
      });
    }

    const cuisine =
      typeof req.query.cuisine === "string"
        ? req.query.cuisine.trim()
        : undefined;

    const minRating = queryNumber(req.query.min_rating);
    const maxPrice = queryNumber(req.query.max_price);
    const maxETA = queryNumber(req.query.max_eta_minutes);
    const openOnly = queryBoolean(req.query.open_only);
    const vegOnly = queryBoolean(req.query.veg_only);

    if (
      minRating !== undefined &&
      (minRating < 0 || minRating > 5)
    ) {
      return res.status(400).json({
        error: "min_rating must be between 0 and 5."
      });
    }

    if (maxPrice !== undefined && maxPrice <= 0) {
      return res.status(400).json({
        error: "max_price must be positive."
      });
    }

    if (maxETA !== undefined && maxETA <= 0) {
      return res.status(400).json({
        error: "max_eta_minutes must be positive."
      });
    }

    if (openOnly === undefined && req.query.open_only !== undefined) {
      return res.status(400).json({
        error: "open_only must be true or false."
      });
    }

    if (vegOnly === undefined && req.query.veg_only !== undefined) {
      return res.status(400).json({
        error: "veg_only must be true or false."
      });
    }

    const restaurantFilter: Record<string, unknown> = {
      city: user.city
    };

    // Case-insensitive exact cuisine matching.
    // Example: "south indian" matches "South Indian".
    if (cuisine) {
      const escapedCuisine = cuisine.replace(
        /[.*+?^${}()|[\]\\]/g,
        "\\$&"
      );

      restaurantFilter.cuisine = {
        $regex: `^${escapedCuisine}$`,
        $options: "i"
      };
    }

    if (minRating !== undefined) {
      restaurantFilter.rating = { $gte: minRating };
    }

    if (openOnly === true) {
      restaurantFilter.is_open = true;
    }

    const restaurants = await Restaurant.find(
      restaurantFilter
    ).lean();

    if (restaurants.length === 0) {
      return res.status(200).json({
        count: 0,
        city: user.city,
        restaurants: []
      });
    }

    const cityRestaurants = await Restaurant.find({
      city: user.city
    }).select("city lat lng").lean();

    const origin = getUserCoordinates(user, cityRestaurants);

    const restaurantIds = restaurants.map(item => item.id);

    const dishFilter: Record<string, unknown> = {
      restaurant_id: { $in: restaurantIds }
    };

    if (maxPrice !== undefined) {
      dishFilter.price = { $lte: maxPrice };
    }

    const dishes = await Dish.find(dishFilter).lean();

    const grouped = new Map<string, any[]>();

    for (const dish of dishes) {
      if (!dishIsSafe(user, dish)) continue;
      if (vegOnly === true && dish.veg_type !== "veg") continue;

      const existing = grouped.get(dish.restaurant_id) ?? [];
      existing.push(dish);
      grouped.set(dish.restaurant_id, existing);
    }

    const results = [];

    for (const restaurant of restaurants) {
      const matchingDishes = grouped.get(restaurant.id) ?? [];

      if (matchingDishes.length === 0) continue;

      const minPrep = Math.min(
        ...matchingDishes.map(dish => dish.prep_minutes)
      );

      let eta = null;

      if (origin) {
        const distance = haversineDistanceKm(
          restaurant.lat,
          restaurant.lng,
          origin.lat,
          origin.lng
        );

        eta = calculateDeliveryETA(minPrep, distance);
      }

      if (
        maxETA !== undefined &&
        (!eta || eta.total_minutes > maxETA)
      ) {
        continue;
      }

      results.push({
        ...restaurant,
        available_dish_count: matchingDishes.length,
        min_dish_price: Math.min(
          ...matchingDishes.map(dish => dish.price)
        ),
        max_dish_price: Math.max(
          ...matchingDishes.map(dish => dish.price)
        ),
        estimated_delivery: eta
      });
    }

    return res.status(200).json({
      count: results.length,
      city: user.city,
      restaurants: results
    });
  } catch (error) {
    console.error("Restaurant search failed:", error);

    return res.status(500).json({
      error: "Restaurant search failed."
    });
  }
});

// RESTAURANT DETAILS
router.get("/restaurants/:id", async (req, res) => {
  try {
    const user = await getCurrentUser(String(res.locals.userId));

    const restaurant = await Restaurant.findOne({
      id: req.params.id,
      city: user.city
    }).lean();

    if (!restaurant) {
      return res.status(404).json({
        error: "Restaurant not found in your city."
      });
    }

    const dishes = await Dish.find({
      restaurant_id: restaurant.id
    }).lean();

    const safeCount = dishes.filter(
      dish => dishIsSafe(user, dish)
    ).length;

    return res.status(200).json({
      restaurant,
      safe_dish_count: safeCount
    });
  } catch (error) {
    console.error("Restaurant retrieval failed:", error);

    return res.status(500).json({
      error: "Could not retrieve restaurant."
    });
  }
});

// MENU RETRIEVAL
router.get("/restaurants/:id/menu", async (req, res) => {
  try {
    const user = await getCurrentUser(String(res.locals.userId));

    const restaurant = await Restaurant.findOne({
      id: req.params.id,
      city: user.city
    }).lean();

    if (!restaurant) {
      return res.status(404).json({
        error: "Restaurant not found in your city."
      });
    }

    const maxPrice = queryNumber(req.query.max_price);
    const maxSpice = queryNumber(req.query.max_spice_level);
    const vegOnly = queryBoolean(req.query.veg_only);
    const jainOnly = queryBoolean(req.query.jain_only);

    if (maxPrice !== undefined && maxPrice <= 0) {
      return res.status(400).json({
        error: "max_price must be positive."
      });
    }

    if (
      maxSpice !== undefined &&
      (maxSpice < 0 || maxSpice > 5)
    ) {
      return res.status(400).json({
        error: "max_spice_level must be between 0 and 5."
      });
    }

    if (
      vegOnly === undefined &&
      req.query.veg_only !== undefined
    ) {
      return res.status(400).json({
        error: "veg_only must be true or false."
      });
    }

    if (
      jainOnly === undefined &&
      req.query.jain_only !== undefined
    ) {
      return res.status(400).json({
        error: "jain_only must be true or false."
      });
    }

    const dishes = await Dish.find({
      restaurant_id: restaurant.id
    }).lean();

    const filtered = dishes.filter(dish => {
      if (!dishIsSafe(user, dish)) return false;
      if (maxPrice !== undefined && dish.price > maxPrice) return false;
      if (maxSpice !== undefined && dish.spice_level > maxSpice) return false;
      if (vegOnly === true && dish.veg_type !== "veg") return false;
      if (jainOnly === true && !dish.jain_friendly) return false;
      return true;
    });

    return res.status(200).json({
      restaurant: {
        id: restaurant.id,
        name: restaurant.name,
        city: restaurant.city,
        cuisine: restaurant.cuisine,
        rating: restaurant.rating,
        is_open: restaurant.is_open
      },
      count: filtered.length,
      dishes: filtered
    });
  } catch (error) {
    console.error("Menu retrieval failed:", error);

    return res.status(500).json({
      error: "Could not retrieve menu."
    });
  }
});

// VIEW CURRENT USER'S CART
router.get("/cart", async (_req, res) => {
  try {
    const user = await getCurrentUser(String(res.locals.userId));
    const cart = await getUserCart(user._id.toString());
    const summary = await buildCartSummary(user, cart);

    return res.status(200).json({
      cart: summary
    });
  } catch (error) {
    console.error("Cart retrieval failed:", error);

    return res.status(500).json({
      error: "Could not retrieve cart."
    });
  }
});

// ADD DISH TO CART
router.post("/cart/items", async (req, res) => {
  const parsed = addItemSchema.safeParse(req.body);

  if (!parsed.success) {
    return res.status(400).json({
      error: "Invalid cart item.",
      details: parsed.error.issues
    });
  }

  try {
    const user = await getCurrentUser(String(res.locals.userId));

    const dish = await Dish.findOne({
      id: parsed.data.dish_id
    }).lean();

    if (!dish) {
      return res.status(404).json({
        error: "Dish not found."
      });
    }

    if (!dishIsSafe(user, dish)) {
      return res.status(403).json({
        error: "This dish violates your dietary or allergen restrictions."
      });
    }

    const restaurant = await Restaurant.findOne({
      id: dish.restaurant_id
    }).lean();

    if (!restaurant || restaurant.city !== user.city) {
      return res.status(404).json({
        error: "Restaurant is unavailable in your city."
      });
    }

    if (!restaurant.is_open) {
      return res.status(409).json({
        error: "This restaurant is closed and cannot accept orders."
      });
    }

    const cart = await getUserCart(user._id.toString());

    if (
      cart.items.length > 0 &&
      cart.items[0].restaurant_id !== restaurant.id
    ) {
      return res.status(409).json({
        error: "Your cart contains items from another restaurant. Remove them before switching restaurants."
      });
    }

    const existing = cart.items.find(
      (item: CartItemRecord) => item.dish_id === dish.id
    );

    if (existing) {
      if (existing.quantity + parsed.data.quantity > 20) {
        return res.status(400).json({
          error: "Maximum quantity per dish is 20."
        });
      }

      existing.quantity += parsed.data.quantity;
    } else {
      cart.items.push({
        dish_id: dish.id,
        restaurant_id: restaurant.id,
        name: dish.name,
        veg_type: dish.veg_type,
        jain_friendly: dish.jain_friendly,
        allergens: dish.allergens,
        unit_price: dish.price,
        prep_minutes: dish.prep_minutes,
        quantity: parsed.data.quantity
      } as any);
    }

    await cart.save();

    const summary = await buildCartSummary(user, cart);

    return res.status(200).json({
      message: "Dish added to cart.",
      cart: summary
    });
  } catch (error) {
    console.error("Add to cart failed:", error);

    return res.status(500).json({
      error: "Could not add dish to cart."
    });
  }
});

// UPDATE ITEM QUANTITY
router.patch("/cart/items/:dishId", async (req, res) => {
  const parsed = quantitySchema.safeParse(req.body);

  if (!parsed.success) {
    return res.status(400).json({
      error: "Quantity must be an integer between 1 and 20."
    });
  }

  try {
    const user = await getCurrentUser(String(res.locals.userId));
    const cart = await getUserCart(user._id.toString());

    const item = cart.items.find(
      (entry: CartItemRecord) => entry.dish_id === req.params.dishId
    );

    if (!item) {
      return res.status(404).json({
        error: "Dish not found in your cart."
      });
    }

    item.quantity = parsed.data.quantity;

    await cart.save();

    return res.status(200).json({
      message: "Cart quantity updated.",
      cart: await buildCartSummary(user, cart)
    });
  } catch (error) {
    console.error("Cart update failed:", error);

    return res.status(500).json({
      error: "Could not update cart."
    });
  }
});

// REMOVE ITEM
router.delete("/cart/items/:dishId", async (req, res) => {
  try {
    const user = await getCurrentUser(String(res.locals.userId));
    const cart = await getUserCart(user._id.toString());

    const previousLength = cart.items.length;

    cart.items = cart.items.filter(
      (item: CartItemRecord) => item.dish_id !== req.params.dishId
    ) as any;

    if (cart.items.length === previousLength) {
      return res.status(404).json({
        error: "Dish not found in your cart."
      });
    }

    await cart.save();

    return res.status(200).json({
      message: "Dish removed from cart.",
      cart: await buildCartSummary(user, cart)
    });
  } catch (error) {
    console.error("Remove from cart failed:", error);

    return res.status(500).json({
      error: "Could not remove dish from cart."
    });
  }
});

export default router;
