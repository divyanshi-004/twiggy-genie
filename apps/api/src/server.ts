import express from "express";
import cors from "cors";
import helmet from "helmet";
import mongoose from "mongoose";
import { config as loadEnv } from "dotenv";
import { existsSync } from "node:fs";
import path from "node:path";

import { connectDatabase } from "./config/database.js";
import authRoutes from "./routes/auth.js";
import commerceRoutes from "./routes/commerce.js";
import orderRoutes from "./routes/orders.js";
import agentRoutes from "./routes/agent.js";
import recommendationRoutes from "./routes/recommendations.js";
import { startOrderSimulator } from "./services/orderSimulator.js";

const envCandidates = [
  path.resolve(process.cwd(), ".env"),
  path.resolve(process.cwd(), "../../.env"),
  path.resolve(process.cwd(), "../../../.env")
];

const envPath = envCandidates.find(existsSync);

if (!envPath) {
  throw new Error("Root .env file not found.");
}

loadEnv({ path: envPath });

if (!process.env.MONGODB_URI || !process.env.JWT_SECRET) {
  throw new Error("MONGODB_URI or JWT_SECRET is missing.");
}

if (process.env.JWT_SECRET.length < 32) {
  throw new Error("JWT_SECRET must contain at least 32 characters.");
}

const app = express();
const PORT = Number(process.env.API_PORT ?? 4000);

app.use(helmet());

app.use(
  cors({
    origin: process.env.WEB_ORIGIN ?? "http://localhost:5173",
    methods: ["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Authorization", "Content-Type", "Accept"],
    credentials: false
  })
);

app.use(express.json({ limit: "1mb" }));

app.get("/health", (_req, res) => {
  res.status(200).json({
    status: "ok",
    service: "twiggy-commerce-api",
    database: mongoose.connection.readyState === 1
      ? "connected"
      : "disconnected",
    timestamp: new Date().toISOString()
  });
});

app.get("/", (_req, res) => {
  res.json({
    name: "Twiggy Commerce API",
    version: "1.0.0",
    status: "running"
  });
});

app.use("/api", authRoutes);
app.use("/api", commerceRoutes);
app.use("/api", orderRoutes);
app.use("/api", agentRoutes);
app.use("/api", recommendationRoutes);

async function startServer(): Promise<void> {
  await connectDatabase();

  const server = app.listen(PORT, () => {
    console.log(`Twiggy Commerce API running on port ${PORT}`);
    console.log("Database connection verified.");
    startOrderSimulator();
  });

  const shutdown = async (signal: string): Promise<void> => {
    console.log(`Received ${signal}; shutting down gracefully.`);

    await new Promise<void>((resolve, reject) => {
      server.close(error => error ? reject(error) : resolve());
    });

    await mongoose.disconnect();
  };

  process.once("SIGTERM", () => {
    void shutdown("SIGTERM").finally(() => process.exit(0));
  });

  process.once("SIGINT", () => {
    void shutdown("SIGINT").finally(() => process.exit(0));
  });
}

startServer().catch((error: unknown) => {
  console.error(
    "Failed to start Twiggy API:",
    error instanceof Error ? error.message : "Unknown error"
  );

  process.exitCode = 1;
});
