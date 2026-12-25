import { isDishAllowed } from "./commerceRules.js";

export type Daypart =
  | "breakfast"
  | "lunch"
  | "evening_snacks"
  | "dinner";

export type RecommendationProfile = {
  city: string;
  diet: string;
  allergens: string[];
};

export type WeatherCondition =
  | "rainy"
  | "hot"
  | "cool"
  | "mild"
  | "unknown";

export type RecommendationDish = {
  id: string;
  name: string;
  restaurant_id: string;
  veg_type: "veg" | "egg" | "nonveg";
  jain_friendly: boolean;
  allergens: string[];
  price: number;
  rating: number;
};

export type RecommendationRestaurant = {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  rating: number;
  is_open: boolean;
};

export type Recommendation = {
  dish: {
    id: string;
    name: string;
    price: number;
    rating: number;
    veg_type: "veg" | "egg" | "nonveg";
  };
  restaurant: {
    id: string;
    name: string;
    cuisine: string;
    rating: number;
  };
  reason: string;
};

const mealKeywords: Record<Daypart, string[]> = {
  breakfast: [
    "dosa", "idli", "upma", "poha", "pongal",
    "aloo paratha", "chole bhature", "medu vada",
    "millet khichdi"
  ],
  lunch: [
    "biryani", "rice", "thali", "curry", "dal",
    "khichdi", "paneer butter masala", "kadai paneer",
    "rogan josh", "chettinad", "paneer tikka", "meals"
  ],
  evening_snacks: [
    "chaat", "vada", "pakora", "samosa", "sandwich",
    "dabeli", "pani puri", "bhel puri", "pav bhaji",
    "vada pav", "kathi roll"
  ],
  dinner: [
    "biryani", "rice", "curry", "noodles", "roti",
    "dal", "paneer", "chicken", "mutton", "fish",
    "prawn", "crab", "paratha", "khichdi"
  ]
};

const cuisineKeywords: Record<Daypart, string[]> = {
  breakfast: ["south indian", "healthy", "street food"],
  lunch: ["north indian", "biryani", "south indian", "healthy"],
  evening_snacks: ["street food", "south indian", "north indian"],
  dinner: ["north indian", "biryani", "chinese", "south indian", "seafood"]
};

const weatherKeywords: Record<Exclude<WeatherCondition, "unknown" | "mild">, string[]> = {
  rainy: [
    "noodles", "noodle", "pav bhaji", "vada", "chaat",
    "pani puri", "bhel puri", "dabeli", "curry", "dal",
    "khichdi", "biryani", "paratha"
  ],
  hot: [
    "salad", "fruit custard", "quinoa", "lemon rice",
    "rasmalai", "grilled", "jeera rice"
  ],
  cool: [
    "soup", "dal", "curry", "biryani", "paneer",
    "noodles", "khichdi", "pav bhaji", "paratha"
  ]
};

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function containsKeyword(name: string, keyword: string): boolean {
  const normalized = name
    .toLowerCase()
    .replace(/[()]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return new RegExp(
    `(^|[^a-z])${escapeRegex(keyword)}([^a-z]|$)`
  ).test(normalized);
}

export function classifyISTDaypart(input: Date = new Date()) : Daypart {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Kolkata",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23"
  }).formatToParts(input);

  const hour = Number(parts.find(part => part.type === "hour")?.value ?? "0");
  const minute = Number(parts.find(part => part.type === "minute")?.value ?? "0");
  const time = hour * 60 + minute;

  if (time >= 5 * 60 && time < 11 * 60) return "breakfast";
  if (time >= 11 * 60 && time < 16 * 60) return "lunch";
  if (time >= 16 * 60 && time < 19 * 60) return "evening_snacks";
  return "dinner";
}

export function formatISTLocalTime(input: Date = new Date()) : string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23"
  }).format(input);
}

export function getDaypartLabel(daypart: Daypart): string {
  const labels: Record<Daypart, string> = {
    breakfast: "Breakfast",
    lunch: "Lunch",
    evening_snacks: "Evening snacks",
    dinner: "Dinner"
  };
  return labels[daypart];
}

export function getDaypartMessage(daypart: Daypart): string {
  const messages: Record<Daypart, string> = {
    breakfast: "Breakfast picks selected for your morning.",
    lunch: "Lunch picks selected for a satisfying midday meal.",
    evening_snacks: "Evening snack picks selected for a tasty break.",
    dinner: "Dinner picks selected for your evening meal."
  };
  return messages[daypart];
}

export function recommendDishes(
  profile: RecommendationProfile,
  restaurants: RecommendationRestaurant[],
  dishes: RecommendationDish[],
  daypart: Daypart,
  weatherCondition: WeatherCondition = "unknown"
): Recommendation[] {
  const openRestaurants = new Map(
    restaurants
      .filter(restaurant =>
        restaurant.city === profile.city &&
        restaurant.is_open
      )
      .map(restaurant => [restaurant.id, restaurant])
  );

  const mealTerms = mealKeywords[daypart];
  const cuisineTerms = cuisineKeywords[daypart];
  const scored: Array<{
    dish: RecommendationDish;
    restaurant: RecommendationRestaurant;
    score: number;
  }> = [];

  for (const dish of dishes) {
    if (typeof dish.rating !== "number" || dish.rating < 0) continue;

    const restaurant = openRestaurants.get(dish.restaurant_id);
    if (!restaurant) continue;

    if (!isDishAllowed(
      { diet: profile.diet, allergens: profile.allergens },
      {
        veg_type: dish.veg_type,
        jain_friendly: dish.jain_friendly,
        allergens: dish.allergens ?? []
      }
    )) {
      continue;
    }

    const dishName = dish.name.toLowerCase();
    const dishMatches = mealTerms.filter(keyword =>
      containsKeyword(dishName, keyword)
    );
    if (dishMatches.length === 0) continue;

    const cuisine = restaurant.cuisine.toLowerCase();
    const cuisineMatch = cuisineTerms.some(keyword =>
      cuisine.includes(keyword)
    );

    const weatherTerms =
      weatherCondition === "rainy" ||
      weatherCondition === "hot" ||
      weatherCondition === "cool"
        ? weatherKeywords[weatherCondition]
        : [];
    const weatherMatch = weatherTerms.some(keyword =>
      containsKeyword(dishName, keyword)
    );

    const score =
      dishMatches.length * 50 +
      (cuisineMatch ? 20 : 0) +
      dish.rating * 10 +
      restaurant.rating * 5 +
      (weatherMatch ? 15 : 0);

    scored.push({ dish, restaurant, score });
  }

  return scored
    .sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      if (b.dish.rating !== a.dish.rating) {
        return b.dish.rating - a.dish.rating;
      }
      if (b.restaurant.rating !== a.restaurant.rating) {
        return b.restaurant.rating - a.restaurant.rating;
      }
      if (a.dish.price !== b.dish.price) {
        return a.dish.price - b.dish.price;
      }
      if (a.dish.id !== b.dish.id) {
        return a.dish.id.localeCompare(b.dish.id);
      }
      return a.restaurant.id.localeCompare(b.restaurant.id);
    })
    .slice(0, 6)
    .map(({ dish, restaurant }) => ({
      dish: {
        id: dish.id,
        name: dish.name,
        price: dish.price,
        rating: dish.rating,
        veg_type: dish.veg_type
      },
      restaurant: {
        id: restaurant.id,
        name: restaurant.name,
        cuisine: restaurant.cuisine,
        rating: restaurant.rating
      },
      reason: `A suitable ${daypart.replace("_", " ")} option with a strong rating.`
    }));
}
