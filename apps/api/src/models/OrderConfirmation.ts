import mongoose from "mongoose";

const { Schema } = mongoose;

const orderConfirmationSchema = new Schema({
  confirmation_id: {
    type: String,
    required: true,
    unique: true,
    index: true
  },
  user_id: {
    type: Schema.Types.ObjectId,
    ref: "User",
    required: true,
    index: true
  },
  cart_hash: {
    type: String,
    required: true
  },
  cart_updated_at: {
    type: Date,
    required: true
  },
  subtotal: {
    type: Number,
    required: true,
    min: 0
  },
  requires_high_value_confirmation: {
    type: Boolean,
    default: false
  },
  high_value_confirmed: {
    type: Boolean,
    default: false
  },
  expires_at: {
    type: Date,
    required: true
  },
  status: {
    type: String,
    enum: ["PENDING", "CONSUMED", "INVALIDATED"],
    default: "PENDING",
    required: true
  },
  consumed_at: {
    type: Date,
    default: null
  }
}, {
  timestamps: true,
  versionKey: false
});

orderConfirmationSchema.index(
  { expires_at: 1 },
  { expireAfterSeconds: 0 }
);

orderConfirmationSchema.index({
  user_id: 1,
  status: 1
});

export const OrderConfirmation =
  mongoose.models.OrderConfirmation ??
  mongoose.model("OrderConfirmation", orderConfirmationSchema);
