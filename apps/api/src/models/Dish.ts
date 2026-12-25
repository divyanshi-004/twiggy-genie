import mongoose from "mongoose";
const { Schema } = mongoose;

const dishSchema = new Schema({
  id: { type: String, required: true, unique: true },
  restaurant_id: { type: String, required: true, index: true },
  name: { type: String, required: true },
  veg_type: {
    type: String,
    required: true,
    enum: ["veg", "egg", "nonveg"]
  },
  jain_friendly: { type: Boolean, required: true, index: true },
  spice_level: { type: Number, required: true, min: 0, max: 5 },
  allergens: [{
    type: String,
    enum: [
      "dairy", "egg", "gluten", "peanut",
      "shellfish", "soy", "tree_nut"
    ]
  }],
  price: { type: Number, required: true, min: 0 },
  prep_minutes: { type: Number, required: true, min: 0 },
  rating: { type: Number, required: true, min: 0, max: 5 }
}, { timestamps: true, versionKey: false });

dishSchema.index({ restaurant_id: 1, veg_type: 1, price: 1 });
dishSchema.index({ allergens: 1 });

export const Dish = mongoose.models.Dish ?? mongoose.model("Dish", dishSchema);
