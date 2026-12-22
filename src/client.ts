// The SightRadar API client. Uses the global `fetch` (Node >=18, Deno, browsers),
// so there are no runtime dependencies.

import { errorForStatus, SightRadarError } from "./errors.js";
import type {
  RestorePhotoResult,
  Batch,
  BatchPhotosPage,
  BatchStatusesResult,
  Collection,
  CompareOptions,
  CompareResult,
  DeleteCollectionOptions,
  DeletePhotoOptions,
  DeleteSelfieOptions,
  DeleteUserSelfiesOptions,
  DeletionReceipt,
  DeletionStatus,
  DescribeCollectionOptions,
  DetectResult,
  FailedBatchPhotosPage,
  ImageSource,
  IndexResult,
  ClientOptions,
  ListBatchesOptions,
  ListBatchesResult,
  ListFailedBatchPhotosOptions,
  ListWebhookDeadLettersResult,
  ListWebhooksResult,
  PreviewFailedBatchRequeueOptions,
  RegisterSelfieOptions,
  RegisterWebhookOptions,
  ReplayWebhookDeadLettersResult,
  RequeuePreview,
  RequeueResult,
  SearchOptions,
  SearchResult,
  SelfieResult,
  SubjectDeletion,
  SubmitBatchOptions,
  UsageDaily,
  UsageDailyOptions,
  UsageStorage,
  VerifyWebhookSignatureOptions,
  Wallet,
  Webhook,
} from "./types.js";

// Keep in step with "version" in package.json (tests/client.test.mjs checks it).
const VERSION = "1.2.2";
const DEFAULT_BASE_URL = "https://api.sightradar.com";

// Retry only on these transient statuses when maxRetries > 0. A 504 is an
// engine timeout the API refunds, so a retry with the same key is charged once.
const RETRYABLE_STATUS = new Set([429, 502, 503, 504]);

interface RequestOptions {
  method?: string;
  jsonBody?: unknown;
  body?: BodyInit;
  query?: Record<string, string | number | undefined>;
  /**
   * Idempotency key sent as the Idempotency-Key header. Set on mutating calls
   * so a retry (below) can't double-charge. Retries are only performed on a
   * request that either is safe (GET) or carries this key.
   */
  idempotencyKey?: string;
}

export class SightRadar {
  private readonly apiKey: string;
  private readonly baseUrl: string;
  private readonly timeoutMs: number;
  private readonly maxRetries: number;

  constructor(opts: ClientOptions = {}) {
    const key =
      opts.apiKey ??
      (typeof process !== "undefined" ? process.env?.SIGHTRADAR_API_KEY : undefined);
    if (!key) {
      throw new SightRadarError(
        "No API key. Pass { apiKey } or set SIGHTRADAR_API_KEY.",
      );
    }
    this.apiKey = key;
    this.baseUrl = (opts.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, "");
    this.timeoutMs = opts.timeoutMs ?? 30_000;
    this.maxRetries = Math.max(0, opts.maxRetries ?? 0);
  }

  // -- transport ------------------------------------------------------------

  private async request<T>(path: string, opts: RequestOptions = {}): Promise<T> {
    let url = `${this.baseUrl}${path}`;
    if (opts.query) {
      const params = new URLSearchParams();
      for (const [k, v] of Object.entries(opts.query)) {
        if (v !== undefined && v !== null && v !== "") params.set(k, String(v));
      }
      const qs = params.toString();
      if (qs) url += `?${qs}`;
    }

    const headers: Record<string, string> = {
      Authorization: `Bearer ${this.apiKey}`,
      "User-Agent": `sightradar-node/${VERSION}`,
      Accept: "application/json",
    };
    let body: BodyInit | undefined;
    if (opts.jsonBody !== undefined) {
      headers["Content-Type"] = "application/json";
      body = JSON.stringify(opts.jsonBody);
    } else if (opts.body !== undefined) {
      body = opts.body;
    }
    // A blank key would reach the API as an empty header, which it treats as
    // "no key": never let one turn on retries.
    const idempotencyKey = cleanKey(opts.idempotencyKey);
    if (idempotencyKey !== undefined) headers["Idempotency-Key"] = idempotencyKey;

    const method = opts.method ?? "GET";
    // Only retry when it's SAFE: a GET (idempotent by definition) or a mutating
    // call that carries an Idempotency-Key (so a retry can't double-charge).
    // A FormData body is rebuilt from its Blob parts by fetch on every attempt,
    // so a keyed multipart upload is retried like any other keyed call.
    const retryable =
      this.maxRetries > 0 && (method === "GET" || idempotencyKey !== undefined);
    const maxAttempts = retryable ? this.maxRetries + 1 : 1;

    let lastErr: unknown;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      const controller = new AbortController();
      // The timeout covers the whole exchange: headers AND body.
      const timer = setTimeout(() => controller.abort(), this.timeoutMs);
      let res: Response;
      let text: string;
      try {
        res = await fetch(url, { method, headers, body, signal: controller.signal });
        // Transient status → back off and retry (honouring Retry-After) if we can.
        if (RETRYABLE_STATUS.has(res.status) && attempt < maxAttempts) {
          clearTimeout(timer);
          // Release the abandoned response's stream/connection before waiting.
          await res.body?.cancel().catch(() => undefined);
          await sleep(withJitter(retryAfterMs(res)) ?? backoffMs(attempt));
          continue;
        }
        text = await res.text();
      } catch (e) {
        // fetch rejected, or the body read failed or timed out.
        clearTimeout(timer);
        const why = controller.signal.aborted
          ? `timed out after ${this.timeoutMs} ms`
          : e instanceof Error
            ? e.message
            : String(e);
        lastErr = new SightRadarError(`request failed: ${why}`);
        if (attempt < maxAttempts) {
          await sleep(backoffMs(attempt));
          continue;
        }
        throw lastErr;
      } finally {
        clearTimeout(timer);
      }

      if (!res.ok) {
        let message = `request failed (${res.status})`;
        let code: string | undefined;
        let docsUrl: string | undefined;
        let parsedBody: unknown;
        try {
          parsedBody = JSON.parse(text);
        } catch {
          if (text) message = text.slice(0, 300);
        }
        if (parsedBody && typeof parsedBody === "object") {
          const b = parsedBody as Record<string, unknown>;
          for (const k of ["error", "detail", "message"]) {
            if (b[k]) {
              message = typeof b[k] === "string" ? (b[k] as string) : JSON.stringify(b[k]);
              break;
            }
          }
          const detail = b.error_detail as Record<string, unknown> | undefined;
          const d = detail && typeof detail === "object" ? detail : undefined;
          // Most errors send error_code; two 409s (confirmation_required,
          // collection_not_writable) send a top-level `code` instead.
          const c = [b.error_code, d?.code, b.code].find((v) => typeof v === "string" && v !== "");
          if (c) code = c as string;
          if (typeof d?.docs_url === "string" && d.docs_url !== "") docsUrl = d.docs_url;
        }
        const ra = retryAfterMs(res);
        throw errorForStatus(res.status, message, {
          code,
          docsUrl,
          retryAfter: ra === null ? undefined : ra / 1000,
          body: parsedBody,
        });
      }

      if (!text) return {} as T;
      try {
        return JSON.parse(text) as T;
      } catch {
        throw new SightRadarError(`non-JSON response (status ${res.status})`, res.status);
      }
    }
    // Exhausted retries on transient failures.
    throw lastErr ?? new SightRadarError("request failed after retries");
  }

  // -- multipart ------------------------------------------------------------

  private multipart(
    file: NonNullable<ImageSource["file"]>,
    filename: string | undefined,
    fields: Record<string, string | number | undefined>,
  ): FormData {
    const form = new FormData();
    for (const [k, v] of Object.entries(fields)) {
      if (v !== undefined && v !== null) form.append(k, String(v));
    }
    const blob =
      file instanceof Blob
        ? file
        : new Blob([file as BlobPart], { type: "application/octet-stream" });
    form.append("file", blob, filename ?? "upload.jpg");
    return form;
  }

  // -- collections ----------------------------------------------------------

  createCollection(collectionId: string): Promise<Collection> {
    return this.request<Collection>("/v1/collections", {
      method: "POST",
      jsonBody: { collection_id: collectionId },
    });
  }

  async listCollections(
    opts: { q?: string; limit?: number; offset?: number } = {},
  ): Promise<Collection[]> {
    const d = await this.request<{ collections?: Collection[] } | Collection[]>(
      "/v1/collections",
      { query: { q: opts.q, limit: opts.limit ?? 50, offset: opts.offset ?? 0 } },
    );
    if (Array.isArray(d)) return d;
    return d.collections ?? [];
  }

  /**
   * Describe a collection with its photo, face and selfie counts. `verify: true`
   * forces a live engine read of the counts instead of the gateway's count
   * registry (`counts_source` becomes `"engine"`).
   */
  describeCollection(
    collectionId: string,
    opts: DescribeCollectionOptions = {},
  ): Promise<Collection> {
    return this.request<Collection>(`/v1/collections/${encodeURIComponent(collectionId)}`, {
      query: { verify: opts.verify ? "true" : undefined },
    });
  }

  /**
   * Schedule an asynchronous cascade delete of a collection.
   *
   * SOFT by default: its faces disappear from search and from the API at once, and
   * {@link restoreCollection} undoes it until `purge_after` (7 days by default);
   * after that it can never be restored. `immediate: true`
   * skips the grace window (not restorable); `compliance: true` also records the
   * GDPR/BIPA request in your audit trail (implies immediate). The encrypted files
   * behind deleted faces are not erased yet. `intent: "erase"`
   * confirms a plain delete of a non-empty collection when the account has the
   * destructive-intent guard enforced. Poll {@link deletionStatus} for progress.
   */
  deleteCollection(
    collectionId: string,
    opts: DeleteCollectionOptions = {},
  ): Promise<DeletionReceipt> {
    return this.request<DeletionReceipt>(
      `/v1/collections/${encodeURIComponent(collectionId)}`,
      {
        method: "DELETE",
        query: {
          immediate: opts.immediate ? "true" : undefined,
          compliance: opts.compliance ? "true" : undefined,
          intent: opts.intent,
        },
      },
    );
  }

  /** Undo a soft delete while the collection is still in its grace window. */
  restoreCollection(collectionId: string): Promise<{ status?: string; message?: string }> {
    return this.request(`/v1/collections/${encodeURIComponent(collectionId)}/restore`, {
      method: "POST",
    });
  }

  /**
   * Bring back a fully deleted collection as a new, empty one under the same id.
   * Works only once the deletion has completed (`status === "deleted"`). Nothing
   * from before the delete comes back: index the photos you still need again.
   * Rejects (409) while the collection is active, still being deleted, was
   * deleted as compliance-class, or has earlier work still queued. For a soft
   * delete in its grace window use {@link restoreCollection} instead. Free.
   */
  recreateCollection(collectionId: string): Promise<Collection> {
    return this.request<Collection>(
      `/v1/collections/${encodeURIComponent(collectionId)}/recreate`,
      { method: "POST" },
    );
  }

  /**
   * Authoritative status of an asynchronous deletion. The delete is complete only
   * when `phase === "completed"` and `verified_zero === true`: the faces and
   * selfies were counted again, and none can be found by search or through the
   * API. It does not cover the encrypted stored files yet.
   */
  deletionStatus(collectionId: string): Promise<DeletionStatus> {
    return this.request<DeletionStatus>(
      `/v1/collections/${encodeURIComponent(collectionId)}/deletion`,
    );
  }

  /**
   * Photo, face and selfie counts for one collection, from the gateway's count
   * registry. `verify: true` forces a live engine read instead (`counts_source`
   * becomes `"engine"`).
   */
  collectionMetrics(
    collectionId: string,
    opts: DescribeCollectionOptions = {},
  ): Promise<Collection> {
    return this.request<Collection>(
      `/v1/collections/${encodeURIComponent(collectionId)}/metrics`,
      { query: { verify: opts.verify ? "true" : undefined } },
    );
  }

  /** Delete the faceprints indexed from one photo (soft by default, restorable). */
  deletePhoto(
    collectionId: string,
    photoId: string,
    opts: DeletePhotoOptions = {},
  ): Promise<{ deleted?: boolean; mode?: string; restorable?: boolean; photo_id?: string }> {
    return this.request(
      `/v1/collections/${encodeURIComponent(collectionId)}/photos/${encodeURIComponent(photoId)}`,
      {
        method: "DELETE",
        query: {
          immediate: opts.immediate ? "true" : undefined,
          compliance: opts.compliance ? "true" : undefined,
        },
      },
    );
  }

  /**
   * Undo a soft photo delete during its grace window.
   *
   * Rejects with {@link NotFoundError} whose `code` is `photo_not_found` when
   * there is nothing to restore: the photo id was never indexed in the
   * collection, it was already restored, or the grace window has
   * ended. A missing or inactive collection is also a 404, without that code.
   */
  restorePhoto(collectionId: string, photoId: string): Promise<RestorePhotoResult> {
    return this.request(
      `/v1/collections/${encodeURIComponent(collectionId)}/photos/${encodeURIComponent(photoId)}/restore`,
      { method: "POST" },
    );
  }

  /**
   * Delete one registered selfie by the `selfieId` you registered it with.
   *
   * Immediate and NOT restorable: no stored version of that selfie can be found or
   * used once the call resolves. An unknown or already deleted `selfieId` succeeds
   * with an empty `deleted` list. Photo faces are not touched; use
   * {@link deletePhoto} for those.
   *
   * If the same `selfieId` was registered under several users, pass `userId` to
   * delete only that user's copy. `compliance: true` records the delete as
   * compliance-class in your audit trail. Free.
   *
   * Never retried automatically. It is safe to call again yourself after a 503:
   * the delete converges.
   */
  deleteSelfie(
    collectionId: string,
    selfieId: string,
    opts: DeleteSelfieOptions = {},
  ): Promise<SubjectDeletion> {
    const sid = subjectId(selfieId, "selfieId");
    // An empty userId must never widen the delete to every user's copy.
    const userId = opts.userId === undefined ? undefined : subjectId(opts.userId, "userId");
    return this.request<SubjectDeletion>(
      `/v1/collections/${encodeURIComponent(collectionId)}/selfies/${encodeURIComponent(sid)}`,
      {
        method: "DELETE",
        query: { userId, compliance: opts.compliance ? "true" : undefined },
      },
    );
  }

  /**
   * Delete every selfie registered under `userId` in the collection.
   *
   * Immediate and NOT restorable. An unknown `userId` succeeds with an empty
   * `deleted` list. `deleted_selfie_ids` lists what was removed. Photo faces are
   * not touched: there is no link between a photo face and a user, so use
   * {@link deletePhoto} to remove a person from indexed photos. Free.
   *
   * Never retried automatically. It is safe to call again yourself after a 503:
   * the delete converges.
   */
  deleteUserSelfies(
    collectionId: string,
    userId: string,
    opts: DeleteUserSelfiesOptions = {},
  ): Promise<SubjectDeletion> {
    const uid = subjectId(userId, "userId");
    return this.request<SubjectDeletion>(
      `/v1/collections/${encodeURIComponent(collectionId)}/users/${encodeURIComponent(uid)}`,
      { method: "DELETE", query: { compliance: opts.compliance ? "true" : undefined } },
    );
  }

  // -- index / search -------------------------------------------------------

  /**
   * Detect, embed, and store every face in a photo. Pass `idempotencyKey` so a
   * retried call is never charged twice.
   *
   * `photoId` is the id you later delete or restore the photo by. For a `file`
   * it defaults to the first 32 hex characters of the file's SHA-256, so the
   * same file always gets the same id. For a `url` or `gcsKey`, pass your own
   * `photoId`. An id must not contain "/" (the API cannot address it later).
   */
  index(collectionId: string, src: ImageSource): Promise<IndexResult> {
    const path = `/v1/collections/${encodeURIComponent(collectionId)}/index`;
    checkNewId(src.photoId, "photoId");
    if (src.file) {
      const file = src.file;
      return (async () => {
        const bytes = await fileBytes(file);
        return this.request<IndexResult>(path, {
          method: "POST",
          body: this.multipart(file, src.filename, {
            photoId: src.photoId ?? contentId(bytes),
          }),
          idempotencyKey: src.idempotencyKey,
        });
      })();
    }
    return this.request<IndexResult>(path, {
      method: "POST",
      jsonBody: imageBody(src),
      idempotencyKey: src.idempotencyKey,
    });
  }

  /** Find every stored photo a person appears in, from one selfie. */
  async search(collectionId: string, opts: SearchOptions): Promise<SearchResult> {
    const path = `/v1/collections/${encodeURIComponent(collectionId)}/search`;
    if (opts.file) {
      return normalizeSearch(
        await this.request<SearchResult>(path, {
          method: "POST",
          body: this.multipart(opts.file, opts.filename, {
            threshold: opts.threshold,
            limit: opts.limit,
          }),
          idempotencyKey: opts.idempotencyKey,
        }),
      );
    }
    const payload: Record<string, unknown> = {};
    if (opts.embedding) payload.embedding = opts.embedding;
    else if (opts.url) payload.url = opts.url;
    else if (opts.gcsKey) payload.gcsKey = opts.gcsKey;
    else throw new SightRadarError("search needs one of: url, gcsKey, embedding, or file");
    if (opts.threshold !== undefined) payload.threshold = opts.threshold;
    if (opts.limit !== undefined) payload.limit = opts.limit;
    return normalizeSearch(
      await this.request<SearchResult>(path, {
        method: "POST",
        jsonBody: payload,
        idempotencyKey: opts.idempotencyKey,
      }),
    );
  }

  /**
   * Search using a previously-stored selfie `point_id`. The engine reads the id
   * from the `pointId` field; it must be a UUID or unsigned integer as returned
   * by {@link registerSelfie}. Only selfie point ids work today: a `point_id`
   * from {@link index} returns no matches with `reason: "point_not_found"`.
   */
  async searchById(
    collectionId: string,
    pointId: string,
    opts: { threshold?: number; limit?: number } = {},
  ): Promise<SearchResult> {
    const payload: Record<string, unknown> = { pointId };
    if (opts.threshold !== undefined) payload.threshold = opts.threshold;
    if (opts.limit !== undefined) payload.limit = opts.limit;
    return normalizeSearch(
      await this.request<SearchResult>(
        `/v1/collections/${encodeURIComponent(collectionId)}/search-by-id`,
        { method: "POST", jsonBody: payload },
      ),
    );
  }

  /**
   * Register a single-face selfie you can later search by `point_id`.
   * `userId` is REQUIRED by the API (the Rekognition `UserId` analog).
   * `selfieId` is optional: for a `file` it defaults to the first 32 hex
   * characters of the file's SHA-256 (the id the engine would pick), sent
   * explicitly so a retry with the same `idempotencyKey` is recognised as the
   * same selfie. For a `url` or `gcsKey`, pass your own `selfieId` if you may
   * retry. Ids must not contain "/". Billable.
   */
  registerSelfie(collectionId: string, opts: RegisterSelfieOptions): Promise<SelfieResult> {
    if (!opts.userId) {
      throw new SightRadarError("registerSelfie requires a non-empty userId");
    }
    checkNewId(opts.userId, "userId");
    checkNewId(opts.selfieId, "selfieId");
    const path = `/v1/collections/${encodeURIComponent(collectionId)}/selfies`;
    if (opts.file) {
      const file = opts.file;
      return (async () => {
        const bytes = await fileBytes(file);
        return this.request<SelfieResult>(path, {
          method: "POST",
          body: this.multipart(file, opts.filename, {
            userId: opts.userId,
            selfieId: opts.selfieId ?? contentId(bytes),
          }),
          idempotencyKey: opts.idempotencyKey,
        });
      })();
    }
    const payload = imageBody({ url: opts.url, gcsKey: opts.gcsKey });
    payload.userId = opts.userId;
    if (opts.selfieId) payload.selfieId = opts.selfieId;
    return this.request<SelfieResult>(path, {
      method: "POST",
      jsonBody: payload,
      idempotencyKey: opts.idempotencyKey,
    });
  }

  // -- stateless ops --------------------------------------------------------

  /** Locate and quality-gate faces in an image. Nothing is stored. */
  detect(src: ImageSource): Promise<DetectResult> {
    if (src.file) {
      return this.request<DetectResult>("/v1/detect", {
        method: "POST",
        body: this.multipart(src.file, src.filename, {}),
        idempotencyKey: src.idempotencyKey,
      });
    }
    return this.request<DetectResult>("/v1/detect", {
      method: "POST",
      jsonBody: imageBody(src),
      idempotencyKey: src.idempotencyKey,
    });
  }

  /** 1:1 similarity / verification between two faces. Nothing is stored. */
  compare(opts: CompareOptions): Promise<CompareResult> {
    const payload: Record<string, unknown> = {};
    if (opts.sourceUrl) payload.sourceUrl = opts.sourceUrl;
    if (opts.targetUrl) payload.targetUrl = opts.targetUrl;
    if (opts.sourceGcsKey) payload.sourceGcsKey = opts.sourceGcsKey;
    if (opts.targetGcsKey) payload.targetGcsKey = opts.targetGcsKey;
    if (opts.sourceEmbedding) payload.source_embedding = opts.sourceEmbedding;
    if (opts.targetEmbedding) payload.target_embedding = opts.targetEmbedding;
    return this.request<CompareResult>("/v1/compare", {
      method: "POST",
      jsonBody: payload,
    });
  }

  // -- account --------------------------------------------------------------

  /** Get the current credit balance. */
  wallet(): Promise<Wallet> {
    return this.request<Wallet>("/v1/wallet");
  }

  /** Usage report aggregated from the ledger. */
  usage(days = 30): Promise<Record<string, unknown>> {
    return this.request("/v1/usage", { query: { days } });
  }

  /**
   * Daily spend series for charting: one `dates` axis (UTC days, oldest first)
   * and series aligned to it (`ops`, `ops_total_credits`, `ops_total_calls`,
   * `storage`, `total_credits`). Days with no activity are present with `0`.
   *
   * The window is the last `days` days (default 30, max 365), or a custom range
   * when both `from` (inclusive) and `to` (exclusive) are given, as `YYYY-MM-DD`
   * or RFC 3339. A bare `to` date includes that whole day. Free.
   */
  usageDaily(opts: UsageDailyOptions = {}): Promise<UsageDaily> {
    return this.request<UsageDaily>("/v1/usage/daily", {
      query: { days: opts.days, from: opts.from, to: opts.to },
    });
  }

  /**
   * Daily face-vector storage charges, newest first, over the last `days` days
   * (default 90, max 365). `credits` is what was debited, `credits_owed` the
   * full charge, and `dry_run` marks a projection that was never billed. Free.
   */
  usageStorage(days?: number): Promise<UsageStorage> {
    return this.request<UsageStorage>("/v1/usage/storage", { query: { days } });
  }

  // -- batch ----------------------------------------------------------------

  /**
   * Submit a batch of up to 1,000 image URLs for async index or match. Results
   * stream back per-photo via your webhook, or poll with {@link getBatch}.
   * `op` is `index` | `match` (the batch API uses `match`, not `search`).
   * Each photo is `{ url, external_id? }`; `external_id` is echoed back per photo.
   */
  submitBatch(opts: SubmitBatchOptions): Promise<Batch> {
    if (opts.op !== "index" && opts.op !== "match") {
      throw new SightRadarError(`submitBatch op must be 'index' or 'match', got '${opts.op}'`);
    }
    const payload: Record<string, unknown> = {
      collection_id: opts.collectionId,
      op: opts.op,
      photos: opts.photos,
    };
    if (opts.webhookEndpointId) payload.webhook_endpoint_id = opts.webhookEndpointId;
    return this.request<Batch>("/v1/batches", { method: "POST", jsonBody: payload });
  }

  /** Poll a single batch's status + per-photo counts. */
  getBatch(batchId: string): Promise<Batch> {
    return this.request<Batch>(`/v1/batches/${encodeURIComponent(batchId)}`);
  }

  /**
   * List recent batches (newest first, max 100 per call). While `has_more` is
   * true, pass `next_before_created` and `next_before_id` back as `beforeCreated`
   * and `beforeId` (always both, exactly as returned) to get the next page.
   */
  listBatches(opts: ListBatchesOptions = {}): Promise<ListBatchesResult> {
    return this.request<ListBatchesResult>("/v1/batches", {
      query: {
        limit: opts.limit,
        before_created: opts.beforeCreated,
        before_id: opts.beforeId,
      },
    });
  }

  /**
   * Status and per-status counts for up to 5,000 batches in one call. Batches
   * you do not own, and ids that do not exist, are left out. The order follows
   * `batchIds`. Useful for polling the batches reopened by
   * {@link executeFailedBatchRequeue}. Free.
   *
   * An empty `batchIds` resolves with `{ batches: [] }` without a request, so
   * the `batch_ids` of a retry that requeued nothing can be passed straight in.
   */
  batchStatuses(batchIds: string[]): Promise<BatchStatusesResult> {
    if (!Array.isArray(batchIds)) {
      throw new SightRadarError("batchStatuses needs an array of batch ids");
    }
    if (batchIds.length === 0) return Promise.resolve({ batches: [] });
    return this.request<BatchStatusesResult>("/v1/batches/statuses", {
      method: "POST",
      jsonBody: { batch_ids: batchIds },
    });
  }

  /**
   * Batch photos that ended `failed` and were not charged, across all batches,
   * for one `reasonCode` (for example `"image_fetch_failed"`). Rows come oldest
   * first, up to 1,000 per page (default 500). While `has_more` is true, pass
   * `next_after_created` and `next_after_id` back as `afterCreated` and `afterId`
   * (always both, exactly as returned). Read-only and free.
   */
  listFailedBatchPhotos(
    reasonCode: string,
    opts: ListFailedBatchPhotosOptions = {},
  ): Promise<FailedBatchPhotosPage> {
    if (!reasonCode) {
      throw new SightRadarError("listFailedBatchPhotos requires a reasonCode");
    }
    return this.request<FailedBatchPhotosPage>("/v1/batches/failed", {
      query: {
        reason_code: reasonCode,
        created_after: opts.createdAfter,
        created_before: opts.createdBefore,
        limit: opts.limit,
        after_created: opts.afterCreated,
        after_id: opts.afterId,
      },
    });
  }

  /**
   * Step 1 of retrying failed batch photos: preview what would be retried.
   *
   * `reasonCode` must be `insufficient_credits`, `internal_error` or
   * `retry_exhausted`. Photos that failed with `image_fetch_failed` are not
   * retryable here: submit them again in a new batch.
   *
   * Nothing is retried, reserved or charged by a preview. It returns how many
   * photos were `selected`, the `estimated_credits` and a `preview_id` that is
   * valid for ten minutes and usable once. Pass it to
   * {@link executeFailedBatchRequeue} to run the retry.
   */
  previewFailedBatchRequeue(opts: PreviewFailedBatchRequeueOptions): Promise<RequeuePreview> {
    if (!opts || !opts.reasonCode) {
      throw new SightRadarError("previewFailedBatchRequeue requires a reasonCode");
    }
    const payload: Record<string, unknown> = { reason_code: opts.reasonCode, execute: false };
    if (opts.limit !== undefined) payload.limit = opts.limit;
    if (opts.createdAfter !== undefined) payload.created_after = opts.createdAfter;
    if (opts.createdBefore !== undefined) payload.created_before = opts.createdBefore;
    if (opts.staggerSeconds !== undefined) payload.stagger_seconds = opts.staggerSeconds;
    return this.request<RequeuePreview>("/v1/batches/failed/requeue", {
      method: "POST",
      jsonBody: payload,
    });
  }

  /**
   * Step 2: run the retry described by a preview. Billable: retried photos are
   * charged when they are processed. Fewer photos than the preview selected may
   * be requeued if some stopped being eligible, down to none (`requeued: 0` with
   * an empty `batch_ids`). That is still a successful, used-up execute.
   * `batch_ids` lists the batches that were reopened; poll them with
   * {@link batchStatuses}.
   *
   * A preview can be executed once. This call is never retried automatically:
   * after an error, check {@link batchStatuses} or make a new preview before
   * trying again. A second execute of the same preview rejects (409).
   */
  executeFailedBatchRequeue(previewId: string): Promise<RequeueResult> {
    if (!previewId) {
      throw new SightRadarError("executeFailedBatchRequeue needs the preview_id from a preview");
    }
    return this.request<RequeueResult>("/v1/batches/failed/requeue", {
      method: "POST",
      jsonBody: { preview_id: previewId, execute: true },
    });
  }

  /**
   * Per-photo outcomes for a batch, keyset-paginated by `photo_index`. Follow
   * `next_after_index` while `has_more` is true. This is the authoritative pull
   * fallback when a webhook delivery is lost.
   */
  getBatchPhotos(
    batchId: string,
    opts: { limit?: number; afterIndex?: number } = {},
  ): Promise<BatchPhotosPage> {
    return this.request<BatchPhotosPage>(
      `/v1/batches/${encodeURIComponent(batchId)}/photos`,
      { query: { limit: opts.limit, after_index: opts.afterIndex } },
    );
  }

  // -- webhooks -------------------------------------------------------------

  /**
   * Register a webhook endpoint. If you omit `secret`, the server generates one
   * and returns it ONCE in the response — store it to verify deliveries with
   * {@link verifyWebhookSignature}.
   */
  registerWebhook(opts: RegisterWebhookOptions): Promise<Webhook> {
    const payload: Record<string, unknown> = { url: opts.url };
    if (opts.secret) payload.secret = opts.secret;
    return this.request<Webhook>("/v1/webhooks", { method: "POST", jsonBody: payload });
  }

  /** List registered webhook endpoints. */
  listWebhooks(): Promise<ListWebhooksResult> {
    return this.request<ListWebhooksResult>("/v1/webhooks");
  }

  /** Disable (soft-delete) a webhook endpoint. */
  deleteWebhook(webhookEndpointId: string): Promise<Record<string, unknown>> {
    return this.request(`/v1/webhooks/${encodeURIComponent(webhookEndpointId)}`, {
      method: "DELETE",
    });
  }

  /**
   * Webhook deliveries that used up their retry budget. Metadata only (never
   * payloads or signing secrets), up to `limit` entries (default 50, max 200).
   * Fix your endpoint, then send them again with {@link replayWebhookDeadLetters}.
   */
  listWebhookDeadLetters(opts: { limit?: number } = {}): Promise<ListWebhookDeadLettersResult> {
    return this.request<ListWebhookDeadLettersResult>("/v1/webhooks/dead-letters", {
      query: { limit: opts.limit },
    });
  }

  /**
   * Queue dead-lettered webhook deliveries to be sent again. Pass `deliveryIds`
   * to replay only those deliveries. Called with no argument it replays EVERY
   * dead-lettered delivery of your account. An empty array replays nothing.
   * Each delivery keeps its idempotency key, so a handler that already
   * processed it can skip the duplicate. Resolves with how many were requeued.
   */
  replayWebhookDeadLetters(deliveryIds?: string[]): Promise<ReplayWebhookDeadLettersResult> {
    return this.request<ReplayWebhookDeadLettersResult>("/v1/webhooks/dead-letters/replay", {
      method: "POST",
      jsonBody: deliveryIds === undefined ? {} : { delivery_ids: deliveryIds },
    });
  }
}

/**
 * Check a selfie or user id before it goes into a delete request. The API
 * answers an empty id, "." and ".." with a 400. Failing here, before any
 * request, keeps a dot segment from being collapsed into a different route by
 * URL normalisation, and keeps an empty userId from widening a delete.
 */
function subjectId(value: string, name: string): string {
  const v = value === undefined || value === null ? "" : String(value);
  const t = v.trim();
  if (t === "" || t === "." || t === "..") {
    throw new SightRadarError(`${name} must be a non-empty id other than '.' or '..'`);
  }
  return v;
}

/** A trimmed idempotency key, or undefined when it is missing or blank. */
function cleanKey(key: string | undefined): string | undefined {
  if (key === undefined || key === null) return undefined;
  const k = String(key).trim();
  return k === "" ? undefined : k;
}

/**
 * Refuse a new photo, selfie or user id the API could not delete later: an id
 * with "/" is accepted at upload, but every per-id delete and restore route
 * answers 400 for it.
 */
function checkNewId(value: string | undefined, name: string): void {
  if (value !== undefined && value !== null && String(value).includes("/")) {
    throw new SightRadarError(
      `${name} must not contain '/': the API cannot delete or restore a record by such an id`,
    );
  }
}

/** Read an upload into bytes (the bytes are then both hashed and sent). */
async function fileBytes(file: NonNullable<ImageSource["file"]>): Promise<Uint8Array> {
  if (file instanceof Uint8Array) return file;
  if (file instanceof ArrayBuffer) return new Uint8Array(file);
  return new Uint8Array(await (file as Blob).arrayBuffer());
}

/** The default photo or selfie id for uploaded bytes: the first 32 hex
 * characters of their SHA-256, the same rule the engine uses. */
function contentId(bytes: Uint8Array): string {
  let hex = "";
  for (const byte of sha256(bytes)) hex += byte.toString(16).padStart(2, "0");
  return hex.slice(0, 32);
}

/** Add up to 25% jitter to a server-given delay, so clients refused together
 * do not all come back together. */
function withJitter(ms: number | null): number | null {
  if (ms === null) return null;
  return ms + Math.floor(Math.random() * Math.max(ms, 100) * 0.25);
}

function imageBody(src: ImageSource): Record<string, unknown> {
  const body: Record<string, unknown> = {};
  if (src.url) body.url = src.url;
  else if (src.gcsKey) body.gcsKey = src.gcsKey;
  else throw new SightRadarError("provide one of: url, gcsKey, or file");
  if (src.photoId) body.photoId = src.photoId;
  return body;
}

// normalizeSearch backfills each match's `score` from the engine's field, and
// mirrors it onto the deprecated `similarity` alias so both are populated. The
// engine returns `score` (cosine similarity 0-1); older SDK builds read
// `similarity` and always got undefined — this is the P0 fix.
function normalizeSearch(res: SearchResult): SearchResult {
  if (res && Array.isArray(res.matches)) {
    for (const m of res.matches) {
      const s = m.score ?? m.similarity;
      if (s !== undefined) {
        m.score = s;
        m.similarity = s;
      }
    }
  }
  return res;
}

/** Exponential backoff with full jitter, capped at 10s. attempt is 1-based. */
function backoffMs(attempt: number): number {
  const base = Math.min(10_000, 250 * 2 ** (attempt - 1));
  return Math.floor(Math.random() * base);
}

/** Parse a Retry-After header (delta-seconds or HTTP-date) into ms, or null. */
function retryAfterMs(res: Response): number | null {
  const h = res.headers.get("retry-after");
  if (!h) return null;
  const secs = Number(h);
  if (Number.isFinite(secs)) return Math.max(0, secs * 1000);
  const when = Date.parse(h);
  if (!Number.isNaN(when)) return Math.max(0, when - Date.now());
  return null;
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

/**
 * Verify a SightRadar webhook signature. Recomputes
 * `HMAC-SHA256(secret, `${timestamp}.${body}`)` and constant-time compares it
 * against the `X-SightRadar-Signature` header, rejecting deliveries whose
 * `X-SightRadar-Timestamp` is older than `toleranceSec` (default 300) to guard
 * against replay. `body` MUST be the exact raw request body that was signed.
 *
 * Returns true on a valid, in-window signature; false otherwise (never throws
 * on a bad signature — only on obviously invalid input).
 */
export function verifyWebhookSignature(opts: VerifyWebhookSignatureOptions): boolean {
  const { secret, timestamp, body, signature } = opts;
  const toleranceSec = opts.toleranceSec ?? 300;
  if (!secret || !signature) return false;

  const tsNum = Number(timestamp);
  if (!Number.isFinite(tsNum)) return false;
  const ageSec = Math.abs(Date.now() / 1000 - tsNum);
  if (ageSec > toleranceSec) return false;

  const enc = new TextEncoder();
  const expected = hmacSha256Hex(enc.encode(secret), enc.encode(`${timestamp}.${body}`));

  // Constant-time compare; length-mismatch → false without leaking timing.
  return constantTimeEqual(expected, signature.toLowerCase());
}

// --- HMAC-SHA256 (FIPS 180-4 / RFC 2104) -------------------------------------
// Implemented inline so `verifyWebhookSignature` stays synchronous and works in
// browsers, Deno and Node without importing `node:crypto`. Verified against
// node:crypto in tests/client.test.mjs.

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function rotr(x: number, n: number): number {
  return (x >>> n) | (x << (32 - n));
}

function sha256(msg: Uint8Array): Uint8Array {
  const len = msg.length;
  const padded = new Uint8Array(Math.ceil((len + 9) / 64) * 64);
  padded.set(msg);
  padded[len] = 0x80;
  const view = new DataView(padded.buffer);
  const bits = len * 8;
  view.setUint32(padded.length - 8, Math.floor(bits / 0x100000000));
  view.setUint32(padded.length - 4, bits >>> 0);

  const H = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ]);
  const W = new Uint32Array(64);
  for (let off = 0; off < padded.length; off += 64) {
    for (let i = 0; i < 16; i++) W[i] = view.getUint32(off + i * 4);
    for (let i = 16; i < 64; i++) {
      const w15 = W[i - 15];
      const w2 = W[i - 2];
      const s0 = rotr(w15, 7) ^ rotr(w15, 18) ^ (w15 >>> 3);
      const s1 = rotr(w2, 17) ^ rotr(w2, 19) ^ (w2 >>> 10);
      W[i] = (W[i - 16] + s0 + W[i - 7] + s1) >>> 0;
    }
    let a = H[0], b = H[1], c = H[2], d = H[3], e = H[4], f = H[5], g = H[6], h = H[7];
    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const t1 = (h + S1 + ch + SHA256_K[i] + W[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + maj) >>> 0;
      h = g; g = f; f = e; e = (d + t1) >>> 0;
      d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    H[0] = (H[0] + a) >>> 0; H[1] = (H[1] + b) >>> 0; H[2] = (H[2] + c) >>> 0; H[3] = (H[3] + d) >>> 0;
    H[4] = (H[4] + e) >>> 0; H[5] = (H[5] + f) >>> 0; H[6] = (H[6] + g) >>> 0; H[7] = (H[7] + h) >>> 0;
  }
  const out = new Uint8Array(32);
  const outView = new DataView(out.buffer);
  for (let i = 0; i < 8; i++) outView.setUint32(i * 4, H[i]);
  return out;
}

function hmacSha256Hex(key: Uint8Array, msg: Uint8Array): string {
  const k = new Uint8Array(64);
  k.set(key.length > 64 ? sha256(key) : key);
  const inner = new Uint8Array(64 + msg.length);
  const outer = new Uint8Array(64 + 32);
  for (let i = 0; i < 64; i++) {
    inner[i] = k[i] ^ 0x36;
    outer[i] = k[i] ^ 0x5c;
  }
  inner.set(msg, 64);
  outer.set(sha256(inner), 64);
  let hex = "";
  for (const byte of sha256(outer)) hex += byte.toString(16).padStart(2, "0");
  return hex;
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
