import { afterEach, describe, expect, it, vi } from "vitest";
import {
  TtlCache,
  classifyWeather,
  fetchWeather,
  getWeatherForCity,
  resolveCityCoordinates,
  resetWeatherCaches
} from "./weatherService.js";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" }
  });
}

afterEach(() => {
  resetWeatherCaches();
  vi.restoreAllMocks();
});

describe("Weather classification", () => {
  it("classifies rainy codes and positive rain", () => {
    expect(classifyWeather({
      temperatureC: 30,
      apparentTemperatureC: 31,
      precipitationMm: 0,
      rainMm: 0,
      showersMm: 0,
      weatherCode: 61
    })).toBe("rainy");
    expect(classifyWeather({
      temperatureC: 30,
      apparentTemperatureC: 31,
      precipitationMm: 0.2,
      rainMm: 0,
      showersMm: 0,
      weatherCode: 0
    })).toBe("rainy");
  });

  it("prioritizes rain over hot temperature", () => {
    expect(classifyWeather({
      temperatureC: 35,
      apparentTemperatureC: 36,
      precipitationMm: 1,
      rainMm: 1,
      showersMm: 0,
      weatherCode: 61
    })).toBe("rainy");
  });

  it("classifies hot, cool and mild boundaries", () => {
    expect(classifyWeather({
      temperatureC: 31,
      apparentTemperatureC: 32,
      precipitationMm: 0,
      rainMm: 0,
      showersMm: 0,
      weatherCode: 0
    })).toBe("hot");
    expect(classifyWeather({
      temperatureC: 18,
      apparentTemperatureC: 18,
      precipitationMm: 0,
      rainMm: 0,
      showersMm: 0,
      weatherCode: 0
    })).toBe("cool");
    expect(classifyWeather({
      temperatureC: 24,
      apparentTemperatureC: 24,
      precipitationMm: 0,
      rainMm: 0,
      showersMm: 0,
      weatherCode: 1
    })).toBe("mild");
  });

  it("uses temperature when apparent temperature is missing", () => {
    expect(classifyWeather({
      temperatureC: 33,
      apparentTemperatureC: null,
      precipitationMm: 0,
      rainMm: 0,
      showersMm: 0,
      weatherCode: 0
    })).toBe("hot");
  });

  it("classifies unavailable observations as unknown", () => {
    expect(classifyWeather({
      temperatureC: null,
      apparentTemperatureC: null,
      precipitationMm: null,
      rainMm: null,
      showersMm: null,
      weatherCode: null
    })).toBe("unknown");
  });
});

describe("Open-Meteo geocoding", () => {
  it("resolves a city to valid coordinates", async () => {
    let requestedUrl: URL | undefined;
    const fetchImpl = vi.fn((url: URL) => {
      requestedUrl = url;
      return Promise.resolve(jsonResponse({
        results: [{
          name: "Bengaluru",
          latitude: 12.9716,
          longitude: 77.5946,
          country_code: "IN"
        }]
      }));
    }) as unknown as typeof fetch;

    await expect(resolveCityCoordinates("Bengaluru", fetchImpl))
      .resolves.toEqual({ latitude: 12.9716, longitude: 77.5946 });
    expect(requestedUrl?.searchParams.get("countryCode")).toBe("IN");
    expect(requestedUrl?.searchParams.has("country_codes")).toBe(false);
  });

  it("chooses the uniquely most-populated exact city match in India", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(jsonResponse({
      results: [{
        name: "Bengaluru",
        latitude: 13.1,
        longitude: 77.7,
        population: 1000000,
        country_code: "IN"
      }, {
        name: "Bengaluru",
        latitude: 12.9716,
        longitude: 77.5946,
        population: 8495492,
        country_code: "IN"
      }, {
        name: "Bengaluru",
        latitude: 40.7,
        longitude: -74,
        population: 8000000,
        country_code: "US"
      }]
    })) as unknown as typeof fetch;

    await expect(resolveCityCoordinates("Bengaluru", fetchImpl))
      .resolves.toEqual({ latitude: 12.9716, longitude: 77.5946 });
  });

  it("allows geocoding requests 10 seconds before timing out", async () => {
    vi.useFakeTimers();

    try {
      let signal: AbortSignal | undefined;
      const fetchImpl = vi.fn((_url: URL, options?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          signal = options?.signal ?? undefined;
          signal?.addEventListener(
            "abort",
            () => reject(new Error("Request aborted.")),
            { once: true }
          );
        })
      ) as unknown as typeof fetch;

      const request = resolveCityCoordinates("Bengaluru", fetchImpl);
      const rejection = expect(request)
        .rejects.toThrow("Weather provider request failed (Error).");

      await vi.advanceTimersByTimeAsync(9999);
      expect(signal?.aborted).toBe(false);

      await vi.advanceTimersByTimeAsync(1);
      await rejection;
      expect(signal?.aborted).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("rejects missing city, empty, ambiguous and malformed results", async () => {
    await expect(resolveCityCoordinates(" ", vi.fn() as unknown as typeof fetch))
      .rejects.toThrow();

    const empty = vi.fn().mockResolvedValue(
      jsonResponse({ results: [] })
    ) as unknown as typeof fetch;
    await expect(resolveCityCoordinates("Atlantis", empty)).rejects.toThrow();

    const ambiguous = vi.fn().mockResolvedValue(jsonResponse({
      results: [
        { name: "Springfield", latitude: 1, longitude: 1, country_code: "IN" },
        { name: "Springfield", latitude: 2, longitude: 2, country_code: "IN" }
      ]
    })) as unknown as typeof fetch;
    await expect(resolveCityCoordinates("Springfield", ambiguous)).rejects.toThrow();

    const malformed = vi.fn().mockResolvedValue(jsonResponse({
      results: [{ name: "Bengaluru", latitude: 200, longitude: 77, country_code: "IN" }]
    })) as unknown as typeof fetch;
    await expect(resolveCityCoordinates("Bengaluru", malformed)).rejects.toThrow();
  });

  it("handles malformed JSON and HTTP errors", async () => {
    const badJson = vi.fn().mockResolvedValue(
      jsonResponse({ unexpected: true })
    ) as unknown as typeof fetch;
    await expect(resolveCityCoordinates("Bengaluru", badJson)).rejects.toThrow();

    const httpError = vi.fn().mockResolvedValue(
      jsonResponse({}, 429)
    ) as unknown as typeof fetch;
    await expect(resolveCityCoordinates("Bengaluru", httpError)).rejects.toThrow();
  });

  it("caches geocoding and shares concurrent duplicate requests", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(jsonResponse({
      results: [{
        name: "Bengaluru",
        latitude: 12.9716,
        longitude: 77.5946,
        country_code: "IN"
      }]
    })) as unknown as typeof fetch;

    const concurrent = await Promise.all([
      resolveCityCoordinates("Bengaluru", fetchImpl),
      resolveCityCoordinates(" bengaluru ", fetchImpl)
    ]);
    expect(concurrent[0]).toEqual(concurrent[1]);
    expect(fetchImpl).toHaveBeenCalledTimes(1);

    await resolveCityCoordinates("Bengaluru", fetchImpl);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("separates geocoding cache entries by city", async () => {
    const fetchImpl = vi.fn().mockImplementation(async (url: URL) => {
      const name = new URL(url).searchParams.get("name");
      return jsonResponse({
        results: [{
          name,
          latitude: name === "Mumbai" ? 19.076 : 12.9716,
          longitude: name === "Mumbai" ? 72.8777 : 77.5946,
          country_code: "IN"
        }]
      });
    }) as unknown as typeof fetch;

    await resolveCityCoordinates("Bengaluru", fetchImpl);
    await resolveCityCoordinates("Mumbai", fetchImpl);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });
});

describe("Open-Meteo diagnostics", () => {
  it("logs geocoding HTTP status without exposing it in the response", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const fetchImpl = vi.fn().mockResolvedValue(
      jsonResponse({}, 503)
    ) as unknown as typeof fetch;

    const response = await getWeatherForCity("Bengaluru", fetchImpl);

    expect(response.status).toBe("unavailable");
    expect(JSON.stringify(response)).not.toContain("503");
    expect(log).toHaveBeenCalledWith(
      "Open-Meteo geocoding failed:",
      "Weather provider returned HTTP 503."
    );
  });

  it("logs forecast error type without exposing provider error details", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const fetchImpl = vi.fn()
      .mockResolvedValueOnce(jsonResponse({
        results: [{
          name: "Bengaluru",
          latitude: 12.9716,
          longitude: 77.5946,
          country_code: "IN"
        }]
      }))
      .mockRejectedValueOnce(
        new TypeError("private provider detail")
      ) as unknown as typeof fetch;

    const response = await getWeatherForCity("Bengaluru", fetchImpl);

    expect(response.status).toBe("unavailable");
    expect(JSON.stringify(response)).not.toContain("private provider detail");
    expect(log).toHaveBeenCalledWith(
      "Open-Meteo forecast failed:",
      "Weather provider request failed (TypeError)."
    );
  });
});

describe("Open-Meteo forecast", () => {
  it("retrieves and validates a weather response", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(jsonResponse({
      current: {
        temperature_2m: 27,
        apparent_temperature: 28,
        precipitation: 0,
        rain: 0,
        showers: 0,
        weather_code: 1
      }
    })) as unknown as typeof fetch;

    await expect(fetchWeather({
      latitude: 12.9716,
      longitude: 77.5946
    }, fetchImpl)).resolves.toEqual({
      temperatureC: 27,
      apparentTemperatureC: 28,
      precipitationMm: 0,
      rainMm: 0,
      showersMm: 0,
      weatherCode: 1
    });
  });

  it("rejects missing, malformed and invalid measurements", async () => {
    const missing = vi.fn().mockResolvedValue(
      jsonResponse({ current: {} })
    ) as unknown as typeof fetch;
    await expect(fetchWeather({ latitude: 1, longitude: 1 }, missing)).rejects.toThrow();

    const malformed = vi.fn().mockResolvedValue(
      jsonResponse({ unexpected: true })
    ) as unknown as typeof fetch;
    await expect(fetchWeather({ latitude: 1, longitude: 1 }, malformed)).rejects.toThrow();

    const invalid = vi.fn().mockResolvedValue(jsonResponse({
      current: { temperature_2m: "hot", weather_code: -1 }
    })) as unknown as typeof fetch;
    await expect(fetchWeather({ latitude: 1, longitude: 1 }, invalid)).rejects.toThrow();

    const negativeRain = vi.fn().mockResolvedValue(jsonResponse({
      current: {
        temperature_2m: 25,
        apparent_temperature: 25,
        precipitation: -1,
        rain: -1,
        showers: -1,
        weather_code: 1
      }
    })) as unknown as typeof fetch;
    await expect(
      fetchWeather({ latitude: 1, longitude: 1 }, negativeRain)
    ).rejects.toThrow();
  });

  it("handles HTTP 429, 5xx, network failure and malformed JSON", async () => {
    const cases = [
      jsonResponse({}, 429),
      jsonResponse({}, 500),
      new Response("not-json", { status: 200 })
    ];

    for (const response of cases) {
      const fetchImpl = vi.fn().mockResolvedValue(response) as unknown as typeof fetch;
      await expect(fetchWeather({ latitude: 1, longitude: 1 }, fetchImpl)).rejects.toThrow();
    }

    const network = vi.fn().mockRejectedValue(
      new Error("network")
    ) as unknown as typeof fetch;
    await expect(fetchWeather({ latitude: 1, longitude: 1 }, network)).rejects.toThrow();
  });

  it("caches weather and separates coordinates", async () => {
    const fetchImpl = vi.fn().mockImplementation(async () => jsonResponse({
      current: {
        temperature_2m: 25,
        apparent_temperature: 25,
        precipitation: 0,
        rain: 0,
        showers: 0,
        weather_code: 1
      }
    })) as unknown as typeof fetch;

    await fetchWeather({ latitude: 12.9716, longitude: 77.5946 }, fetchImpl);
    await fetchWeather({ latitude: 12.9716, longitude: 77.5946 }, fetchImpl);
    await fetchWeather({ latitude: 19.076, longitude: 72.8777 }, fetchImpl);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });
});

describe("Cache eviction", () => {
  it("expires entries and evicts the oldest entry at the configured bound", async () => {
    vi.useFakeTimers();
    const cache = new TtlCache<number>(1000, 2);

    cache.set("one", 1);
    cache.set("two", 2);
    cache.set("three", 3);
    expect(cache.size()).toBe(2);
    expect(cache.get("one")).toBeUndefined();

    vi.advanceTimersByTime(1001);
    expect(cache.get("two")).toBeUndefined();
    vi.useRealTimers();
  });
});
