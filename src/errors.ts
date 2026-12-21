// Error types for the SightRadar client.

/** Extra detail the API sends with an error. */
export interface SightRadarErrorDetail {
  /** The API's machine-readable `error_code`, e.g. "index_in_progress". */
  code?: string;
  /** Link to this code on sightradar.com/docs/errors (`error_detail.docs_url`), when sent. */
  docsUrl?: string;
  /** Seconds from the `Retry-After` header, when sent. */
  retryAfter?: number;
  /** The parsed JSON error body, when there was one. */
  body?: unknown;
}

export class SightRadarError extends Error {
  readonly statusCode?: number;
  /** The API's machine-readable `error_code` (e.g. "index_in_progress" vs "already_indexed"). */
  readonly code?: string;
  /** Link to this code on sightradar.com/docs/errors, when the API sent one. */
  readonly docsUrl?: string;
  /** Seconds from the `Retry-After` header, when sent. */
  readonly retryAfter?: number;
  /** The parsed JSON error body, when there was one. */
  readonly body?: unknown;

  constructor(message: string, statusCode?: number, detail: SightRadarErrorDetail = {}) {
    super(message);
    this.name = "SightRadarError";
    this.statusCode = statusCode;
    this.code = detail.code;
    this.docsUrl = detail.docsUrl;
    this.retryAfter = detail.retryAfter;
    this.body = detail.body;
    // Restore prototype chain for instanceof across transpile targets.
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

/** 401 — the API key is missing, malformed, or revoked. */
export class AuthenticationError extends SightRadarError {
  constructor(message: string, statusCode?: number, detail: SightRadarErrorDetail = {}) {
    super(message, statusCode, detail);
    this.name = "AuthenticationError";
  }
}

/** 402 — the wallet does not have enough credits. */
export class InsufficientCreditsError extends SightRadarError {
  constructor(message: string, statusCode?: number, detail: SightRadarErrorDetail = {}) {
    super(message, statusCode, detail);
    this.name = "InsufficientCreditsError";
  }
}

/** 404 — the collection, key, or resource does not exist. */
export class NotFoundError extends SightRadarError {
  constructor(message: string, statusCode?: number, detail: SightRadarErrorDetail = {}) {
    super(message, statusCode, detail);
    this.name = "NotFoundError";
  }
}

/** 429 — too many requests; back off and retry. */
export class RateLimitError extends SightRadarError {
  constructor(message: string, statusCode?: number, detail: SightRadarErrorDetail = {}) {
    super(message, statusCode, detail);
    this.name = "RateLimitError";
  }
}

export function errorForStatus(
  statusCode: number,
  message: string,
  detail: SightRadarErrorDetail = {},
): SightRadarError {
  switch (statusCode) {
    case 401:
      return new AuthenticationError(message, statusCode, detail);
    case 402:
      return new InsufficientCreditsError(message, statusCode, detail);
    case 404:
      return new NotFoundError(message, statusCode, detail);
    case 429:
      return new RateLimitError(message, statusCode, detail);
    default:
      return new SightRadarError(message, statusCode, detail);
  }
}
