// Error types for the SightRadar client.

/**
 * Stable fields the gateway sends with an error, read from its JSON body.
 * Branch on `errorCode`, not on the message text, which may change.
 */
export interface ErrorDetails {
  /** Stable machine-readable code, e.g. `photo_not_found` or `insufficient_credits`. */
  errorCode?: string;
  /** Link to this code's entry on https://sightradar.com/docs/errors. */
  docsUrl?: string;
}

export class SightRadarError extends Error {
  readonly statusCode?: number;
  /**
   * The gateway's stable error code (`error_code`, else `error_detail.code`,
   * else a top-level `code`). Undefined when the response carried none, and
   * for transport failures.
   */
  readonly errorCode?: string;
  /** `error_detail.docs_url` from the response, when present. */
  readonly docsUrl?: string;

  constructor(message: string, statusCode?: number, details: ErrorDetails = {}) {
    super(message);
    this.name = "SightRadarError";
    this.statusCode = statusCode;
    this.errorCode = details.errorCode;
    this.docsUrl = details.docsUrl;
    // Restore prototype chain for instanceof across transpile targets.
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

/** 401 — the API key is missing, malformed, or revoked. */
export class AuthenticationError extends SightRadarError {
  constructor(message: string, statusCode?: number, details?: ErrorDetails) {
    super(message, statusCode, details);
    this.name = "AuthenticationError";
  }
}

/** 402 — the wallet does not have enough credits. */
export class InsufficientCreditsError extends SightRadarError {
  constructor(message: string, statusCode?: number, details?: ErrorDetails) {
    super(message, statusCode, details);
    this.name = "InsufficientCreditsError";
  }
}

/**
 * 404 — the collection, key, or resource does not exist. Check `errorCode`
 * to tell cases apart, e.g. `photo_not_found` from a photo restore.
 */
export class NotFoundError extends SightRadarError {
  constructor(message: string, statusCode?: number, details?: ErrorDetails) {
    super(message, statusCode, details);
    this.name = "NotFoundError";
  }
}

/** 429 — too many requests; back off and retry. */
export class RateLimitError extends SightRadarError {
  constructor(message: string, statusCode?: number, details?: ErrorDetails) {
    super(message, statusCode, details);
    this.name = "RateLimitError";
  }
}

function nonEmptyString(v: unknown): string | undefined {
  return typeof v === "string" && v !== "" ? v : undefined;
}

/**
 * Read the stable code and docs link from a parsed error body. The code comes
 * from `error_code`, then `error_detail.code`, then a top-level `code` (two
 * 409s use that field).
 */
export function errorDetailsFromBody(body: unknown): ErrorDetails {
  if (!body || typeof body !== "object" || Array.isArray(body)) return {};
  const b = body as Record<string, unknown>;
  const detail =
    b.error_detail && typeof b.error_detail === "object" && !Array.isArray(b.error_detail)
      ? (b.error_detail as Record<string, unknown>)
      : {};
  return {
    errorCode:
      nonEmptyString(b.error_code) ?? nonEmptyString(detail.code) ?? nonEmptyString(b.code),
    docsUrl: nonEmptyString(detail.docs_url),
  };
}

export function errorForStatus(
  statusCode: number,
  message: string,
  details: ErrorDetails = {},
): SightRadarError {
  switch (statusCode) {
    case 401:
      return new AuthenticationError(message, statusCode, details);
    case 402:
      return new InsufficientCreditsError(message, statusCode, details);
    case 404:
      return new NotFoundError(message, statusCode, details);
    case 429:
      return new RateLimitError(message, statusCode, details);
    default:
      return new SightRadarError(message, statusCode, details);
  }
}
