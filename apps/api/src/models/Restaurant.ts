import mongoose from "mongoose";
const { Schema } = mongoose;

const restaurantSchema = new Schema({
  id: { type: String, required: true, unique: true },
  name: { type: String, required: true },
  city: { type: String, required: true, index: true },
  cuisine: { type: String, required: true },
  description: { type: String, required: true },
  lat: { type: Number, required: true },
  lng: { type: Number, required: true },
  rating: { type: Number, required: true, min: 0, max: 5 },
  open_hours: { type: String, required: true },
  is_open: { type: Boolean, required: true, index: true },
  price_band: { type: Number, required: true, min: 1, max: 4 }
}, { timestamps: true, versionKey: false });

restaurantSchema.index({ city: 1, is_open: 1, rating: -1 });

export const Restaurant =
  mongoose.models.Restaurant ?? mongoose.model("Restaurant", restaurantSchema);
