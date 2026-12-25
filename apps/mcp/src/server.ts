import express from "express";
import { config as loadEnv } from "dotenv";
import { existsSync } from "node:fs";
import path from "node:path";
import { z } from "zod";

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from
  "@modelcontextprotocol/sdk/server/streamableHttp.js";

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

const PORT = Number(process.env.MCP_PORT ?? 4001);
const API_URL = (
  process.env.COMMERCE_API_URL ?? "http://localhost:4000"
).replace(/\/+$/, "");

if (!process.env.JWT_SECRET) {
  throw new Error("JWT_SECRET is missing.");
}

const app = express();

app.use(express.json({ limit: "1mb" }));

type ApiMethod = "GET" | "POST" | "PATCH" | "DELETE";

async function commerceRequest(
  token: string,
  endpoint: string,
  method: ApiMethod = "GET",
  body?: unknown
): Promise<unknown> {
  const response = await fetch(`${API_URL}${endpoint}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/json",
      ...(body !== undefined
        ? { "Content-Type": "application/json" }
        : {})
    },
    ...(body !== undefined
      ? { body: JSON.stringify(body) }
      : {})
  });

  const data: unknown = await response.json().catch(() => null);

  if (!response.ok) {
    const message =
      typeof data === "object" &&
      data !== null &&
      "error" in data &&
      typeof data.error === "string"
        ? data.error
        : `Commerce API returned HTTP ${response.status}`;

    throw new Error(message);
  }

  return data;
}

async function verifyUserToken(token: string): Promise<boolean> {
  try {
    await commerceRequest(token, "/api/auth/me");
    return true;
  } catch {
    return false;
  }
}

function success(data: unknown) {
  const output = {
    success: true,
    data: JSON.stringify(data)
  };

  return {
    content: [{
      type: "text" as const,
      text: output.data
    }],
    structuredContent: output
  };
}

function failure(error: unknown) {
  const message = error instanceof Error
    ? error.message
    : "Unknown commerce error.";

  const output = {
    success: false,
    data: message
  };

  return {
    content: [{
      type: "text" as const,
      text: message
    }],
    structuredContent: output,
    isError: true
  };
}

function queryString(
  values: Record<string, string | number | boolean | undefined>
): string {
  const params = new URLSearchParams();

  for (const [key, value] of Object.entries(values)) {
    if (value !== undefined) {
      params.set(key, String(value));
    }
  }

  const encoded = params.toString();

  return encoded ? `?${encoded}` : "";
}

function registerTwiggyTools(
  server: McpServer,
  token: string
): void {
  const outputSchema = {
    success: z.boolean(),
    data: z.string()
  };

  // 1. SEARCH RESTAURANTS
  server.registerTool(
    "search_restaurants",
    {
      title: "Search Restaurants",
      description:
        "Search restaurants in the authenticated user's city. Supports cuisine, rating, dish-price and delivery ETA filters. Dietary and allergen rules are applied by the commerce backend.",
      inputSchema: {
        city: z.enum([
          "Bengaluru", "Mumbai", "Delhi",
          "Hyderabad", "Chennai", "Pune"
        ]).optional(),
        cuisine: z.string().min(1).optional(),
        min_rating: z.number().min(0).max(5).optional(),
        max_price: z.number().positive().optional(),
        max_eta_minutes: z.number().positive().optional(),
        open_only: z.boolean().optional(),
        veg_only: z.boolean().optional()
      },
      outputSchema
    },
    async (args) => {
      try {
        const query = queryString(args);

        const result = await commerceRequest(
          token,
          `/api/restaurants${query}`
        );

        return success(result);
      } catch (error) {
        return failure(error);
      }
    }
  );

  // 2. GET MENU
  server.registerTool(
    "get_menu",
    {
      title: "Get Restaurant Menu",
      description:
        "Retrieve the safe, available menu for a restaurant. Enforces the authenticated user's diet and allergen restrictions.",
      inputSchema: {
        restaurant_id: z.string().regex(/^R\d{3}$/),
        max_price: z.number().positive().optional(),
        max_spice_level: z.number().int().min(0).max(5).optional(),
        veg_only: z.boolean().optional(),
        jain_only: z.boolean().optional()
      },
      outputSchema
    },
    async (args) => {
      try {
        const { restaurant_id, ...filters } = args;

        const query = queryString(filters);

        const result = await commerceRequest(
          token,
          `/api/restaurants/${encodeURIComponent(restaurant_id)}/menu${query}`
        );

        return success(result);
      } catch (error) {
        return failure(error);
      }
    }
  );

  // 3. ADD TO CART
  server.registerTool(
    "add_to_cart",
    {
      title: "Add Dish to Cart",
      description:
        "Add an available dish to the authenticated user's cart. The commerce backend revalidates restaurant availability, diet and allergens.",
      inputSchema: {
        dish_id: z.string().regex(/^D\d{4}$/),
        quantity: z.number().int().min(1).max(20).default(1)
      },
      outputSchema
    },
    async (args) => {
      try {
        const result = await commerceRequest(
          token,
          "/api/cart/items",
          "POST",
          args
        );

        return success(result);
      } catch (error) {
        return failure(error);
      }
    }
  );

  // 4. VIEW CART
  server.registerTool(
    "view_cart",
    {
      title: "View Cart",
      description:
        "View the authenticated user's cart, subtotal, total, delivery estimate and dietary validation results.",
      inputSchema: {},
      outputSchema
    },
    async () => {
      try {
        const result = await commerceRequest(
          token,
          "/api/cart"
        );

        return success(result);
      } catch (error) {
        return failure(error);
      }
    }
  );

  // 5. PREVIEW ORDER
  server.registerTool(
    "preview_order",
    {
      title: "Preview Order",
      description:
        "Validate and preview the current cart. Generates a user-bound, expiring confirmation ID. Must be called before placing an order.",
      inputSchema: {},
      outputSchema
    },
    async () => {
      try {
        const result = await commerceRequest(
          token,
          "/api/orders/preview",
          "POST",
          {}
        );

        return success(result);
      } catch (error) {
        return failure(error);
      }
    }
  );
  // 7. TRACK ORDER
  server.registerTool(
    "track_order",
    {
      title: "Track Order",
      description:
        "Track an order belonging to the authenticated user using its MongoDB order ID or Twiggy order number.",
      inputSchema: {
        order_id: z.string().min(1).max(100)
      },
      outputSchema
    },
    async (args) => {
      try {
        const result = await commerceRequest(
          token,
          `/api/orders/${encodeURIComponent(args.order_id)}`
        );

        return success(result);
      } catch (error) {
        return failure(error);
      }
    }
  );

}

app.get("/health", (_req, res) => {
  res.status(200).json({
    status: "ok",
    service: "twiggy-mcp-server",
    transport: "Streamable HTTP",
    endpoint: "/mcp"
  });
});

app.all("/mcp", async (req, res) => {
  const authorization = req.header("authorization");

  if (!authorization?.startsWith("Bearer ")) {
    return res.status(401).json({
      error: "A valid bearer token is required."
    });
  }

  const token = authorization.slice(7).trim();

  if (!token || !(await verifyUserToken(token))) {
    return res.status(401).json({
      error: "Invalid or expired bearer token."
    });
  }

  const server = new McpServer({
    name: "twiggy-genie",
    version: "1.0.0"
  });

  registerTwiggyTools(server, token);

  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true
  });

  try {
    await server.connect(transport);

    await transport.handleRequest(
      req,
      res,
      req.body
    );
  } catch (error) {
    console.error("MCP request failed:", error);

    if (!res.headersSent) {
      res.status(500).json({
        error: "MCP request failed."
      });
    }
  } finally {
    if (!res.writableEnded) {
      res.on("close", () => {
        void transport.close();
      });
    } else {
      await transport.close();
    }
  }
});

app.listen(PORT, () => {
  console.log(`Twiggy MCP server listening on port ${PORT}`);
  console.log(`Streamable HTTP endpoint: http://localhost:${PORT}/mcp`);
});
