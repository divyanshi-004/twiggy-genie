export type WeatherCondition =
  | "rainy"
  | "hot"
  | "cool"
  | "mild"
  | "unknown";

export type Coordinates = {
  latitude: number;
  longitude: number;
};

export type WeatherObservation = {
  temperatureC: number | null;
  apparentTemperatureC: number | null;
  precipitationMm: number | null;
  rainMm: number | null;
  showersMm: number | null;
  weatherCode: number | null;
};

export type WeatherStatus =
  | { status: "available"; observation: WeatherObservation }
  | { status: "unavailable"; observation: WeatherObservation };

export type WeatherResponse = {
  status: "available" | "unavailable";
  condition: WeatherCondition;
  temperature_c: number | null;
  apparent_temperature_c: number | null;
  precipitation_mm: number | null;
  rain_mm: number | null;
  showers_mm: number | null;
  weather_code: number | null;
  description: string;
  source: "Open-Meteo";
  attribution_url: "https://open-meteo.com/";
};

type ProviderRequestPhase = "geocoding" | "forecast";

type ProviderFailureCategory =
  | "quota_exhausted"
  | "concurrency_limit"
  | "temporary_provider_error"
  | "http_error";

type ProviderHttpDiagnostics = {
  phase: ProviderRequestPhase;
  category: ProviderFailureCategory;
  status: number;
  reason: string | null;
  retryAfter: string | null;
  rateLimitLimit: string | null;
  rateLimitRemaining: string | null;
  rateLimitWindow: string | null;
  rateLimitReset: string | null;
  rateLimitCost: string | null;
};

type CacheEntry<T> = {
  value: T;
  expiresAt: number;
};

export class TtlCache<T> {
  private readonly entries = new Map<string, CacheEntry<T>>();
  private readonly inflight = new Map<string, Promise<T>>();

  constructor(
    private readonly ttlMs: number,
    private readonly maxEntries = 100
  ) {}

  get(key: string): T | undefined {
    const entry = this.entries.get(key);
    if (!entry) return undefined;

    if (entry.expiresAt <= Date.now()) {
      this.entries.delete(key);
      return undefined;
    }

    return entry.value;
  }

  set(key: string, value: T): void {
    if (this.entries.has(key)) {
      this.entries.delete(key);
    }

    this.entries.set(key, {
      value,
      expiresAt: Date.now() + this.ttlMs
    });

    while (this.entries.size > this.maxEntries) {
      const oldest = this.entries.keys().next().value;
      if (typeof oldest !== "string") break;
      this.entries.delete(oldest);
    }
  }

  clear(): void {
    this.entries.clear();
    this.inflight.clear();
  }

  async getOrLoad(
    key: string,
    loader: () => Promise<T>
  ): Promise<T> {
    const cached = this.get(key);
    if (cached !== undefined) return cached;

    const existing = this.inflight.get(key);
    if (existing) return existing;

    const promise = loader()
      .then(value => {
        this.set(key, value);
        return value;
      })
      .finally(() => {
        this.inflight.delete(key);
      });

    this.inflight.set(key, promise);
    return promise;
  }

  size(): number {
    return this.entries.size;
  }
}

export class WeatherProviderError extends Error {
  constructor(message: string, readonly diagnosticType?: string) {
    super(message);
    this.name = "WeatherProviderError";
  }
}

class WeatherProviderHttpError extends WeatherProviderError {
  constructor(readonly diagnostics: ProviderHttpDiagnostics) {
    super(`Weather provider returned HTTP ${diagnostics.status}.`);
    this.name = "WeatherProviderHttpError";
  }
}

class WeatherProviderCooldownError extends WeatherProviderError {
  constructor(
    readonly category: Exclude<ProviderFailureCategory, "http_error">,
    readonly retryInMs: number
  ) {
    super("Weather provider cooldown is active.");
    this.name = "WeatherProviderCooldownError";
  }
}

const GEOCODE_TTL_MS = 24 * 60 * 60 * 1000;
const WEATHER_TTL_MS = 30 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 10000;
const QUOTA_COOLDOWN_FALLBACK_MS = 60 * 1000;
const CONCURRENCY_BACKOFF_BASE_MS = 1000;
const CONCURRENCY_BACKOFF_MAX_MS = 60 * 1000;
const TEMPORARY_ERROR_COOLDOWN_MS = 5000;
const geocodeCache = new TtlCache<Coordinates>(GEOCODE_TTL_MS, 100);
const weatherCache = new TtlCache<WeatherObservation>(WEATHER_TTL_MS, 100);
let providerRequestQueue: Promise<void> = Promise.resolve();
let providerCooldownUntil = 0;
let providerCooldownCategory:
  | Exclude<ProviderFailureCategory, "http_error">
  | undefined;
let concurrencyBackoffAttempt = 0;

export function resetWeatherCaches(): void {
  geocodeCache.clear();
  weatherCache.clear();
  providerRequestQueue = Promise.resolve();
  providerCooldownUntil = 0;
  providerCooldownCategory = undefined;
  concurrencyBackoffAttempt = 0;
}

export function classifyWeather(
  observation: WeatherObservation
): WeatherCondition {
  const rainyCode = (code: number | null): boolean =>
    code !== null &&
    (
      (code >= 51 && code <= 67) ||
      (code >= 80 && code <= 82) ||
      (code >= 95 && code <= 99)
    );

  const positiveRain =
    (observation.precipitationMm ?? 0) > 0 ||
    (observation.rainMm ?? 0) > 0 ||
    (observation.showersMm ?? 0) > 0;

  if (rainyCode(observation.weatherCode) || positiveRain) {
    return "rainy";
  }

  const temperature =
    observation.apparentTemperatureC ??
    observation.temperatureC;

  if (typeof temperature !== "number" || !Number.isFinite(temperature)) {
    return "unknown";
  }

  if (temperature >= 32) return "hot";
  if (temperature <= 18) return "cool";
  return "mild";
}

function finiteNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value)
    ? value
    : null;
}

function finiteNonNegativeNumber(value: unknown): number | null {
  const number = finiteNumber(value);
  return number !== null && number >= 0 ? number : null;
}

function normalizeCity(city: string): string {
  return city
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");
}

function providerErrorType(error: unknown): string {
  if (error instanceof TypeError) return "TypeError";
  if (error instanceof SyntaxError) return "SyntaxError";
  if (error instanceof Error && error.name === "AbortError") {
    return "AbortError";
  }
  return error instanceof Error ? "Error" : typeof error;
}

function enqueueProviderRequest<T>(
  request: () => Promise<T>
): Promise<T> {
  const queued = providerRequestQueue.then(request);
  providerRequestQueue = queued.then(
    () => undefined,
    () => undefined
  );
  return queued;
}

function checkProviderCooldown(): void {
  const retryInMs = providerCooldownUntil - Date.now();
  if (retryInMs <= 0) return;

  throw new WeatherProviderCooldownError(
    providerCooldownCategory ?? "temporary_provider_error",
    retryInMs
  );
}

function safeHeaderValue(response: Response, name: string): string | null {
  const value = response.headers.get(name);
  return value === null ? null : value.slice(0, 100);
}

function errorReason(payload: unknown): string | null {
  if (
    typeof payload !== "object" ||
    payload === null ||
    !("reason" in payload) ||
    typeof payload.reason !== "string"
  ) {
    return null;
  }

  return payload.reason
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .slice(0, 300);
}

function classifyProviderFailure(
  status: number,
  reason: string | null,
  remaining: string | null
): ProviderFailureCategory {
  const normalizedReason = reason?.toLowerCase() ?? "";

  if (/concurr|simultaneous|parallel/.test(normalizedReason)) {
    return "concurrency_limit";
  }

  if (
    status === 429 &&
    (
      remaining?.trim() === "0" ||
      /quota|rate.?limit|daily.*limit|monthly.*limit|limit.*exhaust/.test(
        normalizedReason
      )
    )
  ) {
    return "quota_exhausted";
  }

  if (status === 429 || status >= 500) {
    return "temporary_provider_error";
  }

  return "http_error";
}

function parseRetryAfter(value: string | null): number | null {
  if (!value) return null;

  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) {
    const milliseconds = seconds * 1000;
    return Number.isFinite(milliseconds) ? milliseconds : null;
  }

  const date = Date.parse(value);
  return Number.isFinite(date) ? Math.max(0, date - Date.now()) : null;
}

function activateProviderCooldown(
  category: Exclude<ProviderFailureCategory, "http_error">,
  retryAfter?: string | null
): void {
  let delayMs: number;

  if (category === "quota_exhausted") {
    delayMs = Math.max(
      1000,
      parseRetryAfter(retryAfter ?? null) ?? QUOTA_COOLDOWN_FALLBACK_MS
    );
    concurrencyBackoffAttempt = 0;
  } else if (category === "concurrency_limit") {
    concurrencyBackoffAttempt = Math.min(concurrencyBackoffAttempt + 1, 7);
    const backoff = Math.min(
      CONCURRENCY_BACKOFF_MAX_MS,
      CONCURRENCY_BACKOFF_BASE_MS * 2 ** (concurrencyBackoffAttempt - 1)
    );
    delayMs = Math.min(
      CONCURRENCY_BACKOFF_MAX_MS,
      Math.round(backoff * (0.5 + Math.random()))
    );
  } else {
    delayMs = TEMPORARY_ERROR_COOLDOWN_MS;
  }

  providerCooldownUntil = Math.max(
    providerCooldownUntil,
    Date.now() + delayMs
  );
  providerCooldownCategory = category;
}

function createProviderHttpError(
  response: Response,
  phase: ProviderRequestPhase,
  reason: string | null
): WeatherProviderHttpError {
  const rateLimitRemaining = safeHeaderValue(
    response,
    "X-RateLimit-Remaining"
  );
  const retryAfter = safeHeaderValue(response, "Retry-After");

  return new WeatherProviderHttpError({
    phase,
    category: classifyProviderFailure(
      response.status,
      reason,
      rateLimitRemaining
    ),
    status: response.status,
    reason,
    retryAfter,
    rateLimitLimit: safeHeaderValue(response, "X-RateLimit-Limit"),
    rateLimitRemaining,
    rateLimitWindow: safeHeaderValue(response, "X-RateLimit-Window"),
    rateLimitReset: safeHeaderValue(response, "X-RateLimit-Reset"),
    rateLimitCost: safeHeaderValue(response, "X-RateLimit-Cost")
  });
}

async function fetchJson(
  url: URL,
  fetchImpl: typeof fetch,
  phase: ProviderRequestPhase
): Promise<unknown> {
  return enqueueProviderRequest(async () => {
    checkProviderCooldown();
    const controller = new AbortController();
    const timeout = setTimeout(
      () => controller.abort(),
      REQUEST_TIMEOUT_MS
    );

    try {
      const response = await fetchImpl(url, {
        headers: { Accept: "application/json" },
        signal: controller.signal
      });

      if (!response.ok) {
        const payload: unknown = await response.json().catch(() => null);
        const error = createProviderHttpError(
          response,
          phase,
          errorReason(payload)
        );

        if (error.diagnostics.category !== "http_error") {
          activateProviderCooldown(
            error.diagnostics.category,
            error.diagnostics.retryAfter
          );
        }

        throw error;
      }

      const payload: unknown = await response.json();
      concurrencyBackoffAttempt = 0;
      return payload;
    } catch (error) {
      if (error instanceof WeatherProviderError) throw error;

      activateProviderCooldown("temporary_provider_error");
      throw new WeatherProviderError(
        `Weather provider request failed (${providerErrorType(error)}).`,
        providerErrorType(error)
      );
    } finally {
      clearTimeout(timeout);
    }
  });
}

export async function resolveCityCoordinates(
  city: string,
  fetchImpl: typeof fetch = fetch
): Promise<Coordinates> {
  const normalized = normalizeCity(city);
  if (!normalized) {
    throw new WeatherProviderError("City is unavailable.");
  }

  const cacheKey = `india:${normalized}`;

  return geocodeCache.getOrLoad(cacheKey, async () => {
    const url = new URL("https://geocoding-api.open-meteo.com/v1/search");
    url.search = new URLSearchParams({
      name: city.trim(),
      count: "5",
      language: "en",
      countryCode: "IN",
      format: "json"
    }).toString();

    const payload = await fetchJson(url, fetchImpl, "geocoding");
    if (
      typeof payload !== "object" ||
      payload === null ||
      !("results" in payload) ||
      !Array.isArray(payload.results)
    ) {
      throw new WeatherProviderError("Invalid geocoding response.");
    }

    if (payload.results.length === 0) {
      throw new WeatherProviderError("City was not found.");
    }

    const exact = payload.results.filter(result => {
      if (typeof result !== "object" || result === null) return false;
      return typeof result.name === "string" &&
        normalizeCity(result.name) === normalized &&
        result.country_code === "IN";
    });

    if (exact.length === 0) {
      throw new WeatherProviderError("City was ambiguous or not found.");
    }

    const candidateValues = exact.map(result => ({
      latitude: finiteNumber(result.latitude),
      longitude: finiteNumber(result.longitude),
      population: finiteNonNegativeNumber(result.population)
    }));

    const candidates: Array<{
      latitude: number;
      longitude: number;
      population: number | null;
    }> = [];

    for (const candidate of candidateValues) {
      const { latitude, longitude, population } = candidate;

      if (
        latitude === null ||
        longitude === null ||
        latitude < -90 ||
        latitude > 90 ||
        longitude < -180 ||
        longitude > 180
      ) {
        throw new WeatherProviderError("Invalid geocoding coordinates.");
      }

      candidates.push({ latitude, longitude, population });
    }

    const unique = new Map<string, {
      latitude: number;
      longitude: number;
      population: number | null;
    }>();

    for (const candidate of candidates) {
      const coordinate = {
        latitude: candidate.latitude,
        longitude: candidate.longitude,
        population: candidate.population
      };
      const key = `${coordinate.latitude},${coordinate.longitude}`;
      const existing = unique.get(key);

      if (
        !existing ||
        (coordinate.population ?? -1) > (existing.population ?? -1)
      ) {
        unique.set(key, coordinate);
      }
    }

    const distinctCoordinates = [...unique.values()];
    if (distinctCoordinates.length === 1) {
      const [{ latitude, longitude }] = distinctCoordinates;
      return { latitude, longitude };
    }

    if (distinctCoordinates.every(
      candidate => candidate.population !== null
    )) {
      const ranked = [...distinctCoordinates].sort(
        (a, b) => (b.population ?? -1) - (a.population ?? -1)
      );

      const [mostPopulous, secondMostPopulous] = ranked;

      if (
        mostPopulous &&
        secondMostPopulous &&
        mostPopulous.population !== null &&
        secondMostPopulous.population !== null &&
        mostPopulous.population > secondMostPopulous.population
      ) {
        return {
          latitude: mostPopulous.latitude,
          longitude: mostPopulous.longitude
        };
      }
    }

    throw new WeatherProviderError("City geocoding was ambiguous.");
  });
}

export async function fetchWeather(
  coordinates: Coordinates,
  fetchImpl: typeof fetch = fetch
): Promise<WeatherObservation> {
  const cacheKey =
    `${coordinates.latitude.toFixed(4)},${coordinates.longitude.toFixed(4)}`;

  return weatherCache.getOrLoad(cacheKey, async () => {
    const url = new URL("https://api.open-meteo.com/v1/forecast");
    url.search = new URLSearchParams({
      latitude: String(coordinates.latitude),
      longitude: String(coordinates.longitude),
      current: [
        "temperature_2m",
        "apparent_temperature",
        "precipitation",
        "rain",
        "showers",
        "weather_code"
      ].join(","),
      timezone: "Asia/Kolkata"
    }).toString();

    const payload = await fetchJson(url, fetchImpl, "forecast");
    if (
      typeof payload !== "object" ||
      payload === null ||
      !("current" in payload) ||
      typeof payload.current !== "object" ||
      payload.current === null
    ) {
      throw new WeatherProviderError("Invalid weather response.");
    }

    const current = payload.current as Record<string, unknown>;
    for (const field of [
      "precipitation",
      "rain",
      "showers"
    ]) {
      if (
        Object.prototype.hasOwnProperty.call(current, field) &&
        finiteNonNegativeNumber(current[field]) === null
      ) {
        throw new WeatherProviderError(
          "Weather data contains invalid measurements."
        );
      }
    }

    const temperatureC = finiteNumber(current.temperature_2m);
    const apparentTemperatureC =
      finiteNumber(current.apparent_temperature);
    const precipitationMm = finiteNonNegativeNumber(
      current.precipitation
    );
    const rainMm = finiteNonNegativeNumber(current.rain);
    const showersMm = finiteNonNegativeNumber(current.showers);
    const weatherCodeValue = finiteNumber(current.weather_code);
    const weatherCode =
      weatherCodeValue !== null &&
      Number.isInteger(weatherCodeValue) &&
      weatherCodeValue >= 0
        ? weatherCodeValue
        : null;

    if (
      temperatureC === null &&
      apparentTemperatureC === null &&
      precipitationMm === null &&
      rainMm === null &&
      showersMm === null &&
      weatherCode === null
    ) {
      throw new WeatherProviderError("Weather data is incomplete.");
    }

    return {
      temperatureC,
      apparentTemperatureC,
      precipitationMm,
      rainMm,
      showersMm,
      weatherCode
    };
  });
}

export async function getWeatherForCity(
  city: string,
  fetchImpl: typeof fetch = fetch
): Promise<WeatherResponse> {
  let phase: "geocoding" | "forecast" = "geocoding";

  try {
    const coordinates = await resolveCityCoordinates(city, fetchImpl);
    phase = "forecast";
    const observation = await fetchWeather(coordinates, fetchImpl);
    const condition = classifyWeather(observation);

    if (condition === "unknown") {
      return unavailableWeather();
    }

    const descriptions: Record<Exclude<WeatherCondition, "unknown">, string> = {
      rainy: "Rainy conditions",
      hot: "Hot conditions",
      cool: "Cool conditions",
      mild: "Mild conditions"
    };

    return {
      status: "available",
      condition,
      temperature_c: observation.temperatureC,
      apparent_temperature_c: observation.apparentTemperatureC,
      precipitation_mm: observation.precipitationMm,
      rain_mm: observation.rainMm,
      showers_mm: observation.showersMm,
      weather_code: observation.weatherCode,
      description: descriptions[condition],
      source: "Open-Meteo",
      attribution_url: "https://open-meteo.com/"
    };
  } catch (error) {
    if (error instanceof WeatherProviderHttpError) {
      console.error("Open-Meteo provider request failed:", error.diagnostics);
    } else if (error instanceof WeatherProviderCooldownError) {
      console.warn("Open-Meteo request skipped during cooldown:", {
        phase,
        category: error.category,
        retryInMs: Math.ceil(error.retryInMs)
      });
    } else {
      console.error("Open-Meteo provider request failed:", {
        phase,
        category: error instanceof WeatherProviderError &&
          error.diagnosticType
          ? "temporary_provider_error"
          : "provider_error",
        errorType: error instanceof WeatherProviderError
          ? error.diagnosticType ?? error.name
          : providerErrorType(error)
      });
    }
    return unavailableWeather();
  }
}

export function unavailableWeather(): WeatherResponse {
  return {
    status: "unavailable",
    condition: "unknown",
    temperature_c: null,
    apparent_temperature_c: null,
    precipitation_mm: null,
    rain_mm: null,
    showers_mm: null,
    weather_code: null,
    description: "Weather unavailable; showing time-based picks.",
    source: "Open-Meteo",
    attribution_url: "https://open-meteo.com/"
  };
}
