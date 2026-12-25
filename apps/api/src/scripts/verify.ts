import mongoose from "mongoose";
import path from "node:path";
import { config } from "dotenv";
import { connectDatabase } from "../config/database.js";
import { Restaurant } from "../models/Restaurant.js";
import { Dish } from "../models/Dish.js";

config({ path: path.resolve(process.cwd(), "../../.env") });

async function verify() {
  try {
    await connectDatabase();

    const restaurants = await Restaurant.countDocuments();
    const dishes = await Dish.countDocuments();
    const zeroSpiceDishes = await Dish.countDocuments({
      spice_level: 0
    });

    console.log("\n--- TWIGGY DATABASE AUDIT ---");
    console.log("Restaurants:", restaurants);
    console.log("Dishes:", dishes);
    console.log("Zero-spice dishes:", zeroSpiceDishes);

    if (restaurants !== 120 || dishes !== 3000) {
      throw new Error("Dataset counts do not match expected values.");
    }

    console.log("\nDATABASE VERIFICATION PASSED");
  } catch (error) {
    console.error("Verification failed:", error);
    process.exitCode = 1;
  } finally {
    await mongoose.disconnect();
  }
}

verify();
