import { Router } from "express";
import bcrypt from "bcryptjs";
import { z } from "zod";

import { User } from "../models/User.js";
import { issueAccessToken } from "../services/tokens.js";
import { authenticate } from "../middleware/authenticate.js";

const router = Router();

const diets = ["veg", "jain", "eggetarian", "nonveg"] as const;

const cities = [
  "Bengaluru",
  "Mumbai",
  "Delhi",
  "Hyderabad",
  "Chennai",
  "Pune"
] as const;

const allergens = [
  "dairy",
  "egg",
  "gluten",
  "peanut",
  "shellfish",
  "soy",
  "tree_nut"
] as const;

const addressSchema = z.object({
  label: z.string().optional(),
  line1: z.string().optional(),
  landmark: z.string().optional(),
  lat: z.number().min(-90).max(90).optional(),
  lng: z.number().min(-180).max(180).optional()
}).strict();

const evalTokenSchema = z.object({
  diet: z.enum(diets),
  allergens: z.array(z.enum(allergens)),
  city: z.enum(cities),
  budget: z.number().positive().finite()
}).strict();

const signupSchema = z.object({
  name: z.string().trim().min(2).max(80),
  email: z.string().trim().email().max(254),
  password: z.string().min(8).max(128),
  diet: z.enum(diets),
  allergens: z.array(z.enum(allergens)).default([]),
  city: z.enum(cities),
  default_budget: z.number().positive().finite().default(500),
  address: addressSchema.optional()
}).strict();

const loginSchema = z.object({
  email: z.string().trim().email(),
  password: z.string().min(1)
}).strict();

const profileUpdateSchema = z.object({
  name: z.string().trim().min(2).max(80).optional(),
  diet: z.enum(diets).optional(),
  allergens: z.array(z.enum(allergens)).optional(),
  city: z.enum(cities).optional(),
  default_budget: z.number().positive().finite().optional(),
  address: addressSchema.optional()
}).strict().refine(
  value => Object.keys(value).length > 0,
  { message: "Provide at least one profile field to update." }
);

function publicProfile(user: any) {
  return {
    id: user._id.toString(),
    name: user.name ?? null,
    email: user.email ?? null,
    diet: user.diet,
    allergens: user.allergens ?? [],
    city: user.city,
    default_budget: user.default_budget,
    address: user.address ?? null
  };
}

// REQUIRED EVALUATION CONTRACT
// Every request creates a completely fresh user.
router.post("/eval/token", async (req, res) => {
  const parsed = evalTokenSchema.safeParse(req.body);

  if (!parsed.success) {
    return res.status(400).json({
      error: "Invalid evaluation profile.",
      details: parsed.error.issues
    });
  }

  try {
    const { diet, allergens, city, budget } = parsed.data;

    const user = await User.create({
      diet,
      allergens,
      city,
      default_budget: budget,
      is_active: true
    });

    const token = issueAccessToken(user._id.toString());

    // Keep this response compatible with the assignment contract.
    return res.status(200).json({ token });
  } catch (error) {
    console.error("Evaluation token creation failed:", error);

    return res.status(500).json({
      error: "Could not create evaluation user."
    });
  }
});

// SIGN UP
router.post("/auth/signup", async (req, res) => {
  const parsed = signupSchema.safeParse(req.body);

  if (!parsed.success) {
    return res.status(400).json({
      error: "Invalid registration details.",
      details: parsed.error.issues
    });
  }

  try {
    const {
      name,
      email,
      password,
      diet,
      allergens,
      city,
      default_budget,
      address
    } = parsed.data;

    const normalizedEmail = email.toLowerCase();

    const existingUser = await User.findOne({
      email: normalizedEmail
    });

    if (existingUser) {
      return res.status(409).json({
        error: "An account with this email already exists."
      });
    }

    const password_hash = await bcrypt.hash(password, 12);

    const user = await User.create({
      name,
      email: normalizedEmail,
      password_hash,
      diet,
      allergens,
      city,
      default_budget,
      address
    });

    const token = issueAccessToken(user._id.toString());

    return res.status(201).json({
      token,
      user: publicProfile(user)
    });
  } catch (error) {
    if (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      error.code === 11000
    ) {
      return res.status(409).json({
        error: "An account with this email already exists."
      });
    }

    console.error("Signup failed:", error);

    return res.status(500).json({
      error: "Registration failed."
    });
  }
});

// LOG IN
router.post("/auth/login", async (req, res) => {
  const parsed = loginSchema.safeParse(req.body);

  if (!parsed.success) {
    return res.status(400).json({
      error: "Invalid login details."
    });
  }

  try {
    const email = parsed.data.email.toLowerCase();

    const user = await User.findOne({ email })
      .select("+password_hash");

    if (
      !user ||
      !user.is_active ||
      !user.password_hash
    ) {
      return res.status(401).json({
        error: "Invalid email or password."
      });
    }

    const passwordMatches = await bcrypt.compare(
      parsed.data.password,
      user.password_hash
    );

    if (!passwordMatches) {
      return res.status(401).json({
        error: "Invalid email or password."
      });
    }

    const token = issueAccessToken(user._id.toString());

    return res.status(200).json({
      token,
      user: publicProfile(user)
    });
  } catch (error) {
    console.error("Login failed:", error);

    return res.status(500).json({
      error: "Login failed."
    });
  }
});

// GET LOGGED-IN USER PROFILE
router.get("/auth/me", authenticate, async (_req, res) => {
  try {
    const user = await User.findById(res.locals.userId);

    if (!user || !user.is_active) {
      return res.status(404).json({
        error: "User not found."
      });
    }

    return res.status(200).json({
      user: publicProfile(user)
    });
  } catch (error) {
    console.error("Profile retrieval failed:", error);

    return res.status(500).json({
      error: "Could not retrieve profile."
    });
  }
});

// UPDATE LOGGED-IN USER PROFILE
router.put("/auth/profile", authenticate, async (req, res) => {
  const parsed = profileUpdateSchema.safeParse(req.body);

  if (!parsed.success) {
    return res.status(400).json({
      error: "Invalid profile update.",
      details: parsed.error.issues
    });
  }

  try {
    const user = await User.findByIdAndUpdate(
      res.locals.userId,
      { $set: parsed.data },
      {
        returnDocument: "after",
        runValidators: true
      }
    );

    if (!user) {
      return res.status(404).json({
        error: "User not found."
      });
    }

    return res.status(200).json({
      message: "Profile updated successfully.",
      user: publicProfile(user)
    });
  } catch (error) {
    console.error("Profile update failed:", error);

    return res.status(500).json({
      error: "Could not update profile."
    });
  }
});

export default router;
