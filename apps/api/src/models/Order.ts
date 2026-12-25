import mongoose from "mongoose";
const { Schema } = mongoose;

const orderItemSchema = new Schema({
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
  unit_price: { type: Number, required: true },
  prep_minutes: { type: Number, required: true, min: 0 },
  quantity: { type: Number, required: true, min: 1 }
}, { _id: false });

const orderSchema = new Schema({
  order_number: { type: String, required: true, unique: true },
  user_id: {
    type: Schema.Types.ObjectId,
    ref: "User",
    required: true,
    index: true
  },
  restaurant_id: { type: String, required: true },
  restaurant_name: { type: String, required: true },
  items: { type: [orderItemSchema], required: true },
  subtotal: { type: Number, required: true, min: 0 },
  delivery_fee: { type: Number, required: true, default: 0 },
  total: { type: Number, required: true, min: 0 },
  estimated_delivery_minutes: { type: Number, required: true },
  delivery_address: {
    type: Schema.Types.Mixed,
    required: true
  },
  status: {
    type: String,
    required: true,
    enum: [
      "PLACED", "ACCEPTED", "PREPARING",
      "OUT_FOR_DELIVERY", "DELIVERED", "CANCELLED"
    ],
    default: "PLACED"
  },
  status_history: [{
    status: { type: String, required: true },
    at: { type: Date, default: Date.now },
    note: String
  }]
}, { timestamps: true, versionKey: false });

orderSchema.index({ user_id: 1, createdAt: -1 });

export const Order = mongoose.models.Order ?? mongoose.model("Order", orderSchema);
