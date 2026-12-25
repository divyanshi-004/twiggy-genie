import jwt from "jsonwebtoken";

function getSecret(): string {
  const secret = process.env.JWT_SECRET;

  if (!secret || secret.length < 32) {
    throw new Error("JWT_SECRET must contain at least 32 characters.");
  }

  return secret;
}

function getExpirySeconds(): number {
  const configured = process.env.JWT_EXPIRES_IN?.trim();
  const duration = configured && configured !== "" ? configured : "1d";
  const match = /^([1-9]\d*)\s*(ms|s|m|h|d|w|y)$/i.exec(duration);

  if (!match) {
    throw new Error(
      "JWT_EXPIRES_IN must be a positive duration such as 30m, 12h or 1d."
    );
  }

  const value = Number(match[1]);
  const unit = match[2].toLowerCase();
  const millisecondsPerUnit: Record<string, number> = {
    ms: 1,
    s: 1000,
    m: 60 * 1000,
    h: 60 * 60 * 1000,
    d: 24 * 60 * 60 * 1000,
    w: 7 * 24 * 60 * 60 * 1000,
    y: 365 * 24 * 60 * 60 * 1000
  };

  const milliseconds = value * millisecondsPerUnit[unit];
  const maxMilliseconds = 365 * 24 * 60 * 60 * 1000;

  if (
    !Number.isSafeInteger(milliseconds) ||
    milliseconds < 1000 ||
    milliseconds > maxMilliseconds
  ) {
    throw new Error(
      "JWT_EXPIRES_IN must be between 1s and 365d."
    );
  }

  return Math.floor(milliseconds / 1000);
}

export function issueAccessToken(userId: string): string {
  return jwt.sign(
    { sub: userId },
    getSecret(),
    { expiresIn: getExpirySeconds() }
  );
}

export function readAccessToken(token: string): string | null {
  try {
    const payload = jwt.verify(token, getSecret());

    if (typeof payload === "string" || typeof payload.sub !== "string") {
      return null;
    }

    return payload.sub;
  } catch {
    return null;
  }
}
