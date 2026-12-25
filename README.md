# Twiggy Genie

Twiggy Genie is a full-stack food discovery and ordering demonstration built with React, Node.js, Express, MongoDB and Model Context Protocol (MCP). It combines restaurant discovery, personalized food recommendations, cart management, secure checkout and an authenticated Genie AI assistant.

The application demonstrates backend-enforced dietary restrictions, allergen validation, user-scoped orders and confirmation-based checkout. It is designed for local development and technical demonstrations, not live commercial food delivery.

## 1. Key Features

- **Authentication:** User registration, login, logout and profile management.
- **Restaurant discovery:** City-restricted restaurant search, restaurant details and menu browsing.
- **Dietary preferences:** Vegetarian, Jain, eggetarian and non-vegetarian filtering.
- **Allergen protection:** Backend validation against user-specific allergen restrictions.
- **Cart management:** Add, update and remove dishes with quantity limits and single-restaurant cart enforcement.
- **Order preview:** Backend-calculated prices, subtotals and delivery estimates.
- **Secure checkout:** Expiring, user-bound order confirmations.
- **High-value approval:** Orders above INR 2,000 require an additional explicit confirmation.
- **Order management:** Order placement, tracking and eligible-order cancellation.
- **Genie AI:** Authenticated conversational assistant using a restricted MCP tool allowlist.
- **Order simulation:** Automatic development-time order-status progression.

## 2. Technology Stack

| Layer | Technologies |
|---|---|
| Frontend | React 19, TypeScript, Vite |
| Backend | Node.js, Express 5, TypeScript |
| Validation | Zod |
| Database | MongoDB, Mongoose |
| Authentication | JSON Web Tokens, bcryptjs |
| AI integration | OpenAI Responses API |
| Tool integration | Model Context Protocol SDK |
| Testing | Vitest, Supertest |
| Security | Helmet, CORS |

## 3. System Architecture

```text
                      USER
                       |
                       v
                React Frontend
                   :5173
                 /        \
           REST / SSE     MCP Client
               /              \
              v                v
        Express API         MCP Server
           :4000              :4001
              ^                |
              |________________|
                       |
                       v
                    MongoDB

                API Agent
                    |
                    v
             OpenAI Responses API
```

### Component Responsibilities

**Frontend**
- User authentication and profile interface.
- Restaurant discovery and menu browsing.
- Cart and order management.
- Explicit checkout approval.
- Genie AI chat and streaming responses.
- Order tracking interface.

**Commerce API**
- Authentication and authorization.
- Restaurant and menu operations.
- Cart management and business-rule validation.
- Checkout and order confirmation.
- Order placement, tracking and cancellation.
- AI agent orchestration.

**MongoDB**
- User accounts and profiles.
- Restaurant and dish records.
- Shopping carts.
- Orders and confirmation records.

**MCP Server**
- Exposes permitted restaurant, menu, cart, preview and tracking tools.
- Supports authenticated communication between the AI agent and commerce API.

**Order Simulator**
- Automatically advances eligible order statuses during development.
- Demonstrates the order lifecycle without connecting to real restaurant or delivery services.

## 4. Authentication and Security

Twiggy Genie uses JWT-based authentication.

Protected API requests require:

```http
Authorization: Bearer <access-token>
```

The backend:
- Validates JWT signatures and expiry.
- Checks whether the user account is active.
- Enforces user ownership for protected operations.
- Uses bcrypt for password hashing.
- Validates incoming request data with Zod.
- Uses Helmet and restricted CORS configuration.

### Token Expiry

Access-token lifetime is controlled through `JWT_EXPIRES_IN`.

The default is `1d`. Supported positive durations range from one second to 365 days, including `30m`, `12h`, `7d` and `1y`.

**Sign-out behaviour:** The current authentication system uses stateless JWTs. Frontend sign-out clears the client session but does not immediately revoke an already-issued token. A valid token can remain usable until expiry unless the account is disabled or server-side token revocation is implemented.

## 5. Restaurant Discovery and Dietary Restrictions

Users can discover restaurants within their registered profile city.

The application supports:
- Restaurant and cuisine search.
- Restaurant details and menu retrieval.
- Rating and price filters.
- Vegetarian-only and Jain-friendly filters.
- Spice-level filtering.
- Delivery-time estimates.

Dietary and allergen restrictions are enforced by the backend rather than relying solely on frontend filtering.

## 6. Cart and Checkout

The cart supports:
- Adding dishes.
- Updating quantities.
- Removing items.
- Enforcing a maximum quantity of 20 per dish.
- Preventing items from multiple restaurants in the same cart.

The backend calculates prices and order totals using trusted database records. Client-submitted prices are not treated as authoritative.

Order previews are temporary and associated with the authenticated user and the relevant cart state.

## 7. High-Value Order Confirmation

Orders above **INR 2,000** require an additional explicit confirmation.

The checkout process includes:
1. Generate an order preview.
2. Validate the cart and calculate the total.
3. Generate an expiring, user-bound confirmation.
4. Obtain explicit approval.
5. Require additional approval for high-value orders.
6. Consume the confirmation and create the order through the protected backend workflow.

Confirmation expiry, ownership and reuse are checked. Atomic updates and database transaction safeguards protect against confirmation replay and partial checkout operations.

The Genie AI assistant cannot independently confirm or place orders through its MCP tools. Explicit user approval is required through the protected checkout flow.

## 8. Genie AI and MCP Integration

Genie provides an authenticated conversational interface for food discovery and ordering assistance.

Its permitted tools include:
- Restaurant search.
- Menu retrieval.
- Adding dishes to the cart.
- Viewing the cart.
- Previewing an order.
- Tracking an existing order.

Checkout confirmation, order placement and cancellation are not exposed as direct AI agent tools.

The frontend and backend enforce the approval and authorization boundaries.

## 9. Weather-Aware Recommendations

`GET /api/recommendations/context` provides authenticated, time-aware and weather-aware food suggestions. The city and all dietary restrictions come from the authenticated user's MongoDB profile; frontend query parameters cannot replace those values.

The API uses `Asia/Kolkata` for the meal period:

- `05:00–10:59`: breakfast
- `11:00–15:59`: lunch
- `16:00–18:59`: evening snacks
- `19:00–04:59`: dinner

Open-Meteo geocoding resolves the saved Indian city to WGS84 coordinates. The backend then requests temperature at 2 metres, apparent temperature, precipitation, rain, showers and WMO weather code through the Open-Meteo forecast API.

Weather observations are classified as:

- `rainy`: rain code, precipitation or rain/shower activity is present
- `hot`: apparent temperature is at least 32°C; temperature is used when apparent temperature is missing
- `cool`: apparent temperature is at most 18°C; temperature is used when apparent temperature is missing
- `mild`: valid observations do not meet the hot or cool thresholds
- `unknown`: observations are unavailable or invalid

Weather relevance adds a controlled ranking bonus for dishes that match rainy, hot or cool categories. It does not replace meal-period relevance, remove an otherwise valid result, or bypass `isDishAllowed()`, allergen, city or open-restaurant restrictions.

Server-side caches retain:

- Geocoding results for 24 hours
- Weather observations for 10 minutes

Weather, geocoding and provider failures fall back to the existing time-based recommendations. The API returns a stable `weather` object with `status: "unavailable"`, an `unknown` condition and nullable measurements when weather cannot be obtained.

Example response fields:

```json
{
  "context": {
    "city": "Bengaluru",
    "timezone": "Asia/Kolkata",
    "local_time": "08:30",
    "daypart": "breakfast",
    "label": "Breakfast"
  },
  "message": "Breakfast picks selected for your morning.",
  "recommendations": [],
  "weather": {
    "status": "available",
    "condition": "mild",
    "temperature_c": 24,
    "apparent_temperature_c": 25,
    "precipitation_mm": 0,
    "rain_mm": 0,
    "showers_mm": 0,
    "weather_code": 1,
    "description": "Mild conditions",
    "source": "Open-Meteo",
    "attribution_url": "https://open-meteo.com/"
  }
}
```

Weather data is provided by [Open-Meteo](https://open-meteo.com/) under its CC BY 4.0 licensing terms. Attribution is returned in the API and should be displayed by a future frontend integration. The Open-Meteo free API is for non-commercial use; commercial deployment requires an appropriate commercial API plan or licence.

The authenticated React dashboard displays this feature in a **Smart Picks** panel below the hero. It shows the current IST meal period, saved city, available weather or the time-only fallback, and up to six database-backed recommendations. Each card uses the existing `openMenu` flow to browse the restaurant menu. The panel refreshes from the authenticated `/api/recommendations/context` endpoint and never adds dishes to the cart automatically.

The authenticated React dashboard displays this feature in the **Smart Picks** panel directly below the main hero. It loads the recommendation endpoint once per authenticated session, provides refresh and retry actions, preserves weather-unavailable fallback recommendations, and opens an existing restaurant menu without changing the cart.

## 10. Order Lifecycle

The demonstration supports the following order progression:

```text
PLACED
   |
   v
ACCEPTED
   |
   v
PREPARING
   |
   v
OUT_FOR_DELIVERY
   |
   v
DELIVERED
```

Cancellation is supported only for eligible states:

- `PLACED`
- `ACCEPTED`
- `PREPARING`

The development order simulator advances eligible orders automatically. Its interval is configured through `ORDER_SIMULATOR_INTERVAL_MS`, with a default of 30 seconds and a minimum of 5 seconds.

This is simulated order progression, not a connection to real restaurant operations, courier services or delivery dispatch systems.

## 11. Requirements

Install the following before running the project:

- Node.js.
- npm.
- MongoDB instance.
- Optional OpenAI API key for Genie AI responses.

## 12. Installation

Run the following commands from the project root:

```powershell
npm install
Copy-Item .env.example .env
```

Configure the root `.env` file with your local settings.

Do not commit `.env` or share secret values.

## 13. Environment Configuration

The root `.env` provides configuration for the API and related services.

| Variable | Purpose |
|---|---|
| `NODE_ENV` | Runtime environment |
| `API_PORT` | Commerce API port; default `4000` |
| `WEB_ORIGIN` | Allowed frontend origin |
| `MONGODB_URI` | MongoDB connection URI |
| `JWT_SECRET` | JWT signing secret; minimum 32 characters |
| `JWT_EXPIRES_IN` | Access-token lifetime; default `1d`, maximum 365 days |
| `MCP_PORT` | MCP server port; default `4001` |
| `COMMERCE_API_URL` | Commerce API base URL |
| `MCP_SERVER_URL` | MCP endpoint used by the API agent |
| `OPENAI_API_KEY` | Optional AI API credential |
| `OPENAI_MODEL` | AI model configuration |
| `ORDER_SIMULATOR_INTERVAL_MS` | Simulated order progression interval |

For deployment:
- Use a strong, private JWT secret.
- Configure the deployment MongoDB connection.
- Set `WEB_ORIGIN` to the exact deployed frontend origin.
- Use HTTPS for deployed API and MCP endpoints.
- Never expose private environment variables in frontend code.

## 14. Database Setup

Start MongoDB and configure `MONGODB_URI` in `.env`.

Seed the bundled restaurant and dish dataset:

```powershell
npm run seed --workspace=@twiggy/api
```

Verify the imported data:

```powershell
npm run verify:seed --workspace=@twiggy/api
```

The bundled dataset contains 120 restaurants and 3,000 dishes.

The seed script resets restaurant and dish collections. It does not reset existing user accounts, carts or orders.

## 15. Local Development

Run each service in a separate terminal from the project root.

**Commerce API**

```powershell
npm run dev:api
```

**MCP Server**

```powershell
npm run dev:mcp
```

**Frontend**

```powershell
npm run dev:web
```

### Local Service Addresses

| Service | Address |
|---|---|
| Frontend | http://localhost:5173 |
| Commerce API | http://localhost:4000 |
| MCP Server | http://localhost:4001 |

The Vite development server proxies `/api` to the commerce API and `/mcp` to the MCP server.

## 16. Production Builds

### API

```powershell
npm run build --workspace=@twiggy/api
npm run start --workspace=@twiggy/api
```

### MCP Server

```powershell
npm run build --workspace=@twiggy/mcp
npm run start --workspace=@twiggy/mcp
```

### Frontend

```powershell
npm run build --workspace=@twiggy/web
npm run preview --workspace=@twiggy/web
```

The API and MCP start commands require their respective built `dist` output and the correct environment configuration.

## 17. Automated Testing

Twiggy Genie uses Vitest and Supertest for business-logic and HTTP integration testing.

Run the complete API test suite:

```powershell
npm run test --workspace=@twiggy/api
```

The latest verified suite contains **122 passing tests across seven test files**.

| Test file | Test count |
|---|---:|
| `commerceRules.test.ts` | 25 |
| `auth.test.ts` | 13 |
| `commerce.test.ts` | 8 |
| `orders.test.ts` | 30 |
| `recommendationService.test.ts` | 23 |
| `recommendations.test.ts` | 8 |
| `weatherService.test.ts` | 15 |
| **Total** | **122** |

The tests cover:
- Dietary and allergen rules.
- Distance and delivery-time calculations.
- User authentication and authorization.
- Restaurant and menu filtering.
- Cart validation.
- Order preview and checkout.
- High-value confirmation.
- Confirmation expiry and replay protection.
- Order placement and tracking.
- Cancellation and ownership checks.

Test routes use isolated mocks. Automated test success does not replace live database, external-service or browser testing.

Vitest runs source tests from `src`, and test files are excluded from the API production TypeScript output.

## 18. Known Limitations

Twiggy Genie is currently a local/demo application.

The following capabilities are not implemented as live production services:

- Real payment processing.
- Live restaurant inventory and availability.
- Restaurant order acceptance.
- Courier assignment and dispatch.
- Real-world delivery tracking.

The order lifecycle is simulated in-process for demonstration purposes.

Browser-based automated end-to-end testing was not included in the reported test suite. Manual browser regression is recommended before submission.

Production deployment also requires infrastructure-specific configuration, including TLS, deployment secrets, monitoring, process management and appropriate rate limiting.

## 19. Future Improvements

Possible future improvements include:

- Payment-provider integration.
- Live restaurant inventory and ordering APIs.
- Browser-based end-to-end automation.
- Server-side token revocation.
- Production rate limiting and audit logging.
- Infrastructure monitoring and deployment automation.

---

**Twiggy Genie**
*A full-stack food discovery, commerce and AI assistant demonstration.*

Built with React, TypeScript, Node.js, Express, MongoDB and Model Context Protocol.
