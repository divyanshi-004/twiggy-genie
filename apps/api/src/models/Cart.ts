import mongoose from "mongoose";
const { Schema } = mongoose;

const cartItemSchema = new Schema({
  dish_id: { type: String, required: true },
  restaurant_id: { type: String, required: true },
  name: { type: String, required: true },
  veg_type: {
    type: String,
    enum: ["veg", "egg", "nonveg"],
    required: true
  },
  jain_friendly: { type: Boolean, required: true },
  allergens: [{ type: String }],
  unit_price: { type: Number, required: true, min: 0 },
  prep_minutes: { type: Number, required: true, min: 0 },
  quantity: { type: Number, required: true, min: 1 }
}, { _id: false });

const cartSchema = new Schema({
  user_id: {
    type: Schema.Types.ObjectId,
    ref: "User",
    required: true,
    unique: true
  },
  items: { type: [cartItemSchema], default: [] }
}, { timestamps: true, versionKey: false });

export const Cart = mongoose.models.Cart ?? mongoose.model("Cart", cartSchema);
