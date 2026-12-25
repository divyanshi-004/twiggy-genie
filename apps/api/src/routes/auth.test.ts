import express from "express";
import request from "supertest";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const userMocks = vi.hoisted(() => ({
  findOne: vi.fn(),
  create: vi.fn(),
  findById: vi.fn(),
  findByIdAndUpdate: vi.fn()
}));

vi.mock("../models/User.js", () => ({
  User: userMocks
}));

import authRoutes from "./auth.js";
import { issueAccessToken } from "../services/tokens.js";

process.env.JWT_SECRET =
  "twiggy-auth-integration-test-secret-at-least-32-characters";

const app = express();
app.use(express.json());
app.use(authRoutes);

function makeUser(overrides: Record<string, unknown> = {}) {
  return {
    _id: {
      toString: () => "65a000000000000000000001"
    },
    name: "Test User",
    email: "test@example.com",
    diet: "veg",
    allergens: ["peanut"],
    city: "Delhi",
    default_budget: 500,
    address: {
      label: "Home",
      line1: "10 Test Road"
    },
    is_active: true,
    password_hash: "",
    ...overrides
  };
}

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(() => {
  delete process.env.JWT_EXPIRES_IN;
});

describe("Authentication HTTP integration", () => {
  it("registers a new user and returns an access token", async () => {
    const user = makeUser();

    userMocks.findOne.mockResolvedValue(null);
    userMocks.create.mockResolvedValue(user);

    const response = await request(app)
      .post("/auth/signup")
      .send({
        name: "Test User",
        email: "TEST@example.com",
        password: "password123",
        diet: "veg",
        allergens: ["peanut"],
        city: "Delhi",
        default_budget: 500,
        address: {
          label: "Home",
          line1: "10 Test Road"
        }
      });

    expect(response.status).toBe(201);
    expect(response.body.token).toEqual(expect.any(String));
    expect(response.body.user.email).toBe("test@example.com");
    expect(response.body.user).not.toHaveProperty("password_hash");

    expect(userMocks.create).toHaveBeenCalledWith(
      expect.objectContaining({
        email: "test@example.com",
        diet: "veg",
        city: "Delhi",
        address: {
          label: "Home",
          line1: "10 Test Road"
        }
      })
    );
  });

  it("rejects duplicate email registration", async () => {
    userMocks.findOne.mockResolvedValue(makeUser());

    const response = await request(app)
      .post("/auth/signup")
      .send({
        name: "Test User",
        email: "test@example.com",
        password: "password123",
        diet: "veg",
        allergens: [],
        city: "Delhi",
        default_budget: 500
      });

    expect(response.status).toBe(409);
    expect(response.body.error).toMatch(/already exists/i);
    expect(userMocks.create).not.toHaveBeenCalled();
  });

  it("rejects an invalid registration payload", async () => {
    const response = await request(app)
      .post("/auth/signup")
      .send({
        name: "Test User",
        email: "test@example.com",
        password: "password123",
        diet: "veg",
        allergens: [],
        city: "Delhi",
        address: "This must be an object"
      });

    expect(response.status).toBe(400);
    expect(response.body.error).toBe(
      "Invalid registration details."
    );
    expect(userMocks.create).not.toHaveBeenCalled();
  });

  it("logs in a user with valid credentials", async () => {
    const passwordHash = await bcrypt.hash("correct-password", 4);

    const user = makeUser({
      password_hash: passwordHash
    });

    userMocks.findOne.mockReturnValue({
      select: vi.fn().mockResolvedValue(user)
    });

    const response = await request(app)
      .post("/auth/login")
      .send({
        email: "TEST@example.com",
        password: "correct-password"
      });

    expect(response.status).toBe(200);
    expect(response.body.token).toEqual(expect.any(String));
    expect(response.body.user.email).toBe("test@example.com");
    expect(response.body.user).not.toHaveProperty("password_hash");
  });

  it("rejects an incorrect password", async () => {
    const passwordHash = await bcrypt.hash("correct-password", 4);

    const user = makeUser({
      password_hash: passwordHash
    });

    userMocks.findOne.mockReturnValue({
      select: vi.fn().mockResolvedValue(user)
    });

    const response = await request(app)
      .post("/auth/login")
      .send({
        email: "test@example.com",
        password: "wrong-password"
      });

    expect(response.status).toBe(401);
    expect(response.body.error).toBe(
      "Invalid email or password."
    );
  });

  it("rejects login when the email does not exist", async () => {
    userMocks.findOne.mockReturnValue({
      select: vi.fn().mockResolvedValue(null)
    });

    const response = await request(app)
      .post("/auth/login")
      .send({
        email: "unknown@example.com",
        password: "password123"
      });

    expect(response.status).toBe(401);
  });

  it("rejects malformed login details", async () => {
    const response = await request(app)
      .post("/auth/login")
      .send({
        email: "not-an-email",
        password: ""
      });

    expect(response.status).toBe(400);
    expect(userMocks.findOne).not.toHaveBeenCalled();
  });

  it("rejects profile access without an authorization token", async () => {
    const response = await request(app)
      .get("/auth/me");

    expect(response.status).toBe(401);
    expect(response.body.error).toBe(
      "Authentication required."
    );
    expect(userMocks.findById).not.toHaveBeenCalled();
  });

  it("rejects an invalid bearer token", async () => {
    const response = await request(app)
      .get("/auth/me")
      .set("Authorization", "Bearer invalid-token");

    expect(response.status).toBe(401);
    expect(response.body.error).toBe(
      "Invalid or expired access token."
    );
    expect(userMocks.findById).not.toHaveBeenCalled();
  });

  it("allows an active authenticated user to retrieve their profile", async () => {
    const user = makeUser();

    userMocks.findById
      .mockReturnValueOnce({
        select: vi.fn().mockResolvedValue({
          _id: user._id,
          is_active: true
        })
      })
      .mockResolvedValueOnce(user);

    const token = issueAccessToken(user._id.toString());

    const response = await request(app)
      .get("/auth/me")
      .set("Authorization", `Bearer ${token}`);

    expect(response.status).toBe(200);
    expect(response.body.user.email).toBe("test@example.com");
    expect(response.body.user).not.toHaveProperty("password_hash");
  });

  it("uses a one-day JWT expiry by default", () => {
    delete process.env.JWT_EXPIRES_IN;

    const token = issueAccessToken(
      "65a000000000000000000001"
    );
    const payload = jwt.decode(token);

    expect(typeof payload).not.toBe("string");
    expect(payload).not.toBeNull();

    if (typeof payload === "object" && payload !== null) {
      expect(payload.exp! - payload.iat!).toBe(86400);
    }
  });

  it("uses a configured JWT expiry", () => {
    process.env.JWT_EXPIRES_IN = "2h";

    const token = issueAccessToken(
      "65a000000000000000000001"
    );
    const payload = jwt.decode(token);

    expect(typeof payload).not.toBe("string");
    expect(payload).not.toBeNull();

    if (typeof payload === "object" && payload !== null) {
      expect(payload.exp! - payload.iat!).toBe(7200);
    }
  });

  it("rejects an invalid configured JWT expiry", () => {
    process.env.JWT_EXPIRES_IN = "not-a-duration";

    expect(() => issueAccessToken(
      "65a000000000000000000001"
    )).toThrow(/JWT_EXPIRES_IN/);
  });
});