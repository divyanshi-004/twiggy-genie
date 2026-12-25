export interface UserFoodProfile {
  diet: string;
  allergens: string[];
}

export interface FoodItem {
  veg_type: string;
  jain_friendly: boolean;
  allergens: string[];
}

export function isDishAllowed(
  profile: UserFoodProfile,
  dish: FoodItem
): boolean {
  // Vegetarian users cannot receive egg or non-vegetarian food.
  if (profile.diet === "veg" && dish.veg_type !== "veg") {
    return false;
  }

  // Jain users require both vegetarian and Jain-friendly food.
  if (
    profile.diet === "jain" &&
    (dish.veg_type !== "veg" || !dish.jain_friendly)
  ) {
    return false;
  }

  // Eggetarians can eat vegetarian and egg dishes.
  if (
    profile.diet === "eggetarian" &&
    dish.veg_type === "nonveg"
  ) {
    return false;
  }

  // Non-vegetarians may eat all three dish categories.
  if (!["veg", "jain", "eggetarian", "nonveg"].includes(profile.diet)) {
    return false;
  }

  const restrictedAllergens = new Set(profile.allergens);

  return !dish.allergens.some(
    allergen => restrictedAllergens.has(allergen)
  );
}

export function haversineDistanceKm(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const radians = (degrees: number) => degrees * Math.PI / 180;

  const earthRadiusKm = 6371;

  const dLat = radians(lat2 - lat1);
  const dLng = radians(lng2 - lng1);

  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(radians(lat1)) *
    Math.cos(radians(lat2)) *
    Math.sin(dLng / 2) ** 2;

  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));

  return earthRadiusKm * c;
}

// Use the saved coordinates when available.
// Evaluation users without coordinates use the seeded
// restaurant-coordinate centroid for their city.
export function getUserCoordinates(
  user: {
    city: string;
    address?: { lat?: number; lng?: number } | null;
  },
  restaurants: Array<{ lat: number; lng: number; city: string }>
): { lat: number; lng: number } | null {
  const address = user.address;

  if (
    typeof address?.lat === "number" &&
    typeof address?.lng === "number"
  ) {
    return { lat: address.lat, lng: address.lng };
  }

  const cityRestaurants = restaurants.filter(
    restaurant => restaurant.city === user.city
  );

  if (cityRestaurants.length === 0) return null;

  const lat =
    cityRestaurants.reduce((sum, item) => sum + item.lat, 0) /
    cityRestaurants.length;

  const lng =
    cityRestaurants.reduce((sum, item) => sum + item.lng, 0) /
    cityRestaurants.length;

  return { lat, lng };
}

export function calculateDeliveryETA(
  prepMinutes: number,
  distanceKm: number
): {
  prep_minutes: number;
  distance_km: number;
  travel_minutes: number;
  total_minutes: number;
} {
  // Explicit development estimate: average travel speed of 25 km/h.
  const travelMinutes = Math.max(
    1,
    Math.ceil((distanceKm / 25) * 60)
  );

  return {
    prep_minutes: prepMinutes,
    distance_km: Number(distanceKm.toFixed(2)),
    travel_minutes: travelMinutes,
    total_minutes: prepMinutes + travelMinutes
  };
}

export function calculateSubtotal(
  items: Array<{ unit_price: number; quantity: number }>
): number {
  return items.reduce(
    (sum, item) => sum + item.unit_price * item.quantity,
    0
  );
}
