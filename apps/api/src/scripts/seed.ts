import "dotenv/config";
import mongoose from "mongoose";
import { config as loadEnv } from "dotenv";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";

import { connectDatabase } from "../config/database.js";
import { Restaurant } from "../models/Restaurant.js";
import { Dish } from "../models/Dish.js";

const DATA_DIR = path.resolve(
  process.cwd(),
  "../../data/twiggy_genie_v1"
);

const restaurantSchema = z.object({
  id: z.string().regex(/^R\d{3}$/),
  name: z.string().min(1),
  city: z.enum([
    "Bengaluru", "Mumbai", "Delhi",
    "Hyderabad", "Chennai", "Pune"
  ]),
  cuisine: z.string(),
  description: z.string(),
  lat: z.number(),
  lng: z.number(),
  rating: z.number().min(0).max(5),
  open_hours: z.string(),
  is_open: z.boolean(),
  price_band: z.number().int().min(1).max(4)
}).strict();

const dishSchema = z.object({
  id: z.string().regex(/^D\d{4}$/),
  restaurant_id: z.string().regex(/^R\d{3}$/),
  name: z.string().min(1),
  veg_type: z.enum(["veg", "egg", "nonveg"]),
  jain_friendly: z.boolean(),
  spice_level: z.number().int().min(0).max(5),
  allergens: z.array(z.enum([
    "dairy", "egg", "gluten", "peanut",
    "shellfish", "soy", "tree_nut"
  ])),
  price: z.number().positive(),
  prep_minutes: z.number().int().positive(),
  rating: z.number().min(0).max(5)
}).strict();

function assertUnique(ids: string[], label: string): void {
  if (new Set(ids).size !== ids.length) {
    throw new Error(`Duplicate ${label} IDs detected.`);
  }
}

async function main(): Promise<void> {
  const envPath = path.resolve(process.cwd(), "../../.env");
  loadEnv({ path: envPath });

  console.log("Reading Twiggy dataset...");

  const [restaurantRaw, dishRaw] = await Promise.all([
    readFile(path.join(DATA_DIR, "restaurants.json"), "utf-8"),
    readFile(path.join(DATA_DIR, "dishes.json"), "utf-8")
  ]);

  const restaurantData: unknown = JSON.parse(restaurantRaw);
  const dishData: unknown = JSON.parse(dishRaw);

  const restaurants = z.array(restaurantSchema).parse(restaurantData);
  const dishes = z.array(dishSchema).parse(dishData);

  if (restaurants.length !== 120) {
    throw new Error(`Expected 120 restaurants, got ${restaurants.length}`);
  }

  if (dishes.length !== 3000) {
    throw new Error(`Expected 3000 dishes, got ${dishes.length}`);
  }

  assertUnique(restaurants.map(r => r.id), "restaurant");
  assertUnique(dishes.map(d => d.id), "dish");

  const restaurantIds = new Set(restaurants.map(r => r.id));

  const invalidReferences = dishes.filter(
    dish => !restaurantIds.has(dish.restaurant_id)
  );

  if (invalidReferences.length > 0) {
    throw new Error(
      `${invalidReferences.length} dishes reference missing restaurants.`
    );
  }

  const dishCounts = new Map<string, number>();

  for (const dish of dishes) {
    dishCounts.set(
      dish.restaurant_id,
      (dishCounts.get(dish.restaurant_id) ?? 0) + 1
    );
  }

  const invalidCounts = [...dishCounts.values()].filter(
    count => count !== 25
  );

  if (dishCounts.size !== 120 || invalidCounts.length > 0) {
    throw new Error("Expected exactly 25 dishes per restaurant.");
  }

  console.log("Dataset validation passed.");
  console.log(`Restaurants: ${restaurants.length}`);
  console.log(`Dishes: ${dishes.length}`);

  await connectDatabase();

  console.log("Preparing dataset collections...");

  // Only the restaurant and dish collections are reset.
  // User accounts, carts and orders are untouched.
  await Promise.all([
    Restaurant.init(),
    Dish.init()
  ]);

  await Restaurant.deleteMany({});
  await Dish.deleteMany({});

  await Restaurant.insertMany(restaurants, {
    ordered: true
  });

  await Dish.insertMany(dishes, {
    ordered: true
  });

  const [restaurantCount, dishCount] = await Promise.all([
    Restaurant.countDocuments(),
    Dish.countDocuments()
  ]);

  if (restaurantCount !== 120 || dishCount !== 3000) {
    throw new Error("Database verification failed.");
  }

  console.log("--------------------------------");
  console.log("TWIGGY DATASET IMPORT SUCCESSFUL");
  console.log("--------------------------------");
  console.log(`Restaurants imported: ${restaurantCount}`);
  console.log(`Dishes imported: ${dishCount}`);
  console.log("All original IDs preserved.");
  console.log("All restaurant references verified.");
}

main()
  .catch((error: unknown) => {
    console.error(
      "Dataset import failed:",
      error instanceof Error ? error.message : error
    );
    process.exitCode = 1;
  })
  .finally(async () => {
    await mongoose.disconnect();
  });
