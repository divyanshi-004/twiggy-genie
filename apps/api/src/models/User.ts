import mongoose from "mongoose";
const { Schema } = mongoose;

const addressSchema = new Schema({
  label: String,
  line1: String,
  landmark: String,
  lat: Number,
  lng: Number
}, { _id: false });

const userSchema = new Schema({
  name: { type: String, trim: true },
  email: {
    type: String,
    lowercase: true,
    trim: true,
    unique: true,
    sparse: true
  },
  password_hash: { type: String, select: false },
  diet: {
    type: String,
    required: true,
    enum: ["veg", "jain", "eggetarian", "nonveg"]
  },
  allergens: [{
    type: String,
    enum: [
      "dairy", "egg", "gluten", "peanut",
      "shellfish", "soy", "tree_nut"
    ]
  }],
  city: {
    type: String,
    required: true,
    enum: [
      "Bengaluru", "Mumbai", "Delhi",
      "Hyderabad", "Chennai", "Pune"
    ]
  },
  default_budget: {
    type: Number,
    required: true,
    default: 500,
    min: 1
  },
  address: { type: addressSchema, default: undefined },
  is_active: { type: Boolean, default: true }
}, { timestamps: true, versionKey: false });

export const User = mongoose.models.User ?? mongoose.model("User", userSchema);
