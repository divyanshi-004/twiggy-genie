import { Router } from "express";
import { authenticate } from "../middleware/authenticate.js";
import { User } from "../models/User.js";
import { Restaurant } from "../models/Restaurant.js";
import { Dish } from "../models/Dish.js";
import {
  classifyISTDaypart,
  formatISTLocalTime,
  getDaypartLabel,
  getDaypartMessage,
  recommendDishes
} from "../services/recommendationService.js";
import { getWeatherForCity } from "../services/weatherService.js";

const router = Router();
router.use(authenticate);

router.get("/recommendations/context", async (_req, res) => {
  try {
    const userId = String(res.locals.userId);
    const user = await User.findById(userId);

    if (!user || !user.is_active) {
      return res.status(401).json({
        error: "User account is unavailable."
      });
    }

    const now = new Date();
    const daypart = classifyISTDaypart(now);
    const weather = await getWeatherForCity(user.city);

    const restaurants = await Restaurant.find({
      city: user.city,
      is_open: true
    }).lean();

    if (restaurants.length === 0) {
      return res.status(200).json({
        context: {
          city: user.city,
          timezone: "Asia/Kolkata",
          local_time: formatISTLocalTime(now),
          daypart,
          label: getDaypartLabel(daypart)
        },
        message: getDaypartMessage(daypart),
        recommendations: [],
        weather
      });
    }

    const restaurantIds = restaurants.map(restaurant => restaurant.id);
    const dishes = await Dish.find({
      restaurant_id: { $in: restaurantIds }
    }).lean();

    const recommendations = recommendDishes(
      {
        city: user.city,
        diet: user.diet,
        allergens: user.allergens ?? []
      },
      restaurants,
      dishes,
      daypart,
      weather.condition
    );

    return res.status(200).json({
      context: {
        city: user.city,
        timezone: "Asia/Kolkata",
        local_time: formatISTLocalTime(now),
        daypart,
        label: getDaypartLabel(daypart)
      },
      message: getDaypartMessage(daypart),
      recommendations,
      weather
    });
  } catch (error) {
    console.error("Recommendation context failed:", error);
    return res.status(500).json({
      error: "Could not retrieve recommendations."
    });
  }
});

export default router;
