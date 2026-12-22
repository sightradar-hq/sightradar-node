// Response and option types for the SightRadar Node/TypeScript client.

export interface Collection {
  collection_id: string;
  status: "active" | "deletion_pending" | "deleting" | "deleted" | string;
  photo_count: number;
  face_count: number;
  selfie_count: number;
  created_at?: string;
  /** `postgres` = the gateway's count registry, `engine` = a live engine read (for example with `verify`). */
  counts_source?: "postgres" | "engine" | string;
  /** Present on `deletion_pending` collections: when the soft delete can no longer be undone. */
  purge_after?: string;
}

/** Options for {@link SightRadar.describeCollection} and {@link SightRadar.collectionMetrics}. */
export interface DescribeCollectionOptions {
  /** Force a live engine read of the counts instead of the gateway's count registry. */
  verify?: boolean;
}

export interface Match {
  photo_id?: string;
  /** Cosine similarity (0-1) of this match. Primary field returned by the engine. */
  score?: number;
  /**
   * @deprecated Use {@link Match.score} instead. Kept as a back-compat alias;
   * the SDK populates both `score` and `similarity` with the same value.
   */
  similarity?: number;
  point_id?: string;
  /** Any fields not modelled above. */
  [key: string]: unknown;
}

export interface SearchResult {
  collection_id: string;
  matches: Match[];
  photo_ids: string[];
  /** Present when no match: no_face | low_quality_selfie | point_not_found. */
  reason?: string;
  model_version?: string;
}

export interface IndexResult {
  collection_id: string;
  photo_id?: string;
  /** Faces stored. */
  indexed: number;
  detected_face_count: number;
  /** Detected but quality-gated out. */
  rejected_face_count: number;
  faces: unknown[];
  model_version?: string;
}

export interface CompareResult {
  face_found: boolean;
  /** Cosine similarity (0-1), or null when no face was found. */
  similarity: number | null;
  match: boolean;
  threshold?: number;
}

export interface DetectResult {
  detected_face_count: number;
  gated_face_count: number;
  faces: unknown[];
}

export interface Wallet {
  balance_credits: number;
}

export interface ClientOptions {
  /** Your frs_<prefix>_<secret> key. Falls back to SIGHTRADAR_API_KEY. */
  apiKey?: string;
  /** Override the API base URL. */
  baseUrl?: string;
  /** Per-request timeout (ms). Default 30000. */
  timeoutMs?: number;
  /**
   * Max automatic retries for transient failures (429/502/503). Default 0 (off).
   * Opt-in. Only safe/idempotent calls and calls carrying an Idempotency-Key
   * are retried, with exponential backoff + jitter, honouring `Retry-After`.
   */
  maxRetries?: number;
}

/** Batch operation kind. The batch API uses `match` (not `search`). */
export type BatchOp = "index" | "match";

/** One photo in a batch submission. URL only; base64 is rejected in batch. */
export interface BatchPhotoInput {
  url: string;
  /** Your per-photo id, echoed back in webhooks and getBatchPhotos. */
  external_id?: string;
}

export interface SubmitBatchOptions {
  collectionId: string;
  op: BatchOp;
  /** Up to 1,000 photos. */
  photos: BatchPhotoInput[];
  /** Endpoint id from {@link SightRadar.registerWebhook} to notify per photo. */
  webhookEndpointId?: string;
}

/**
 * A batch as returned by submit / get / list. `submitBatch` returns only
 * `batch_id`, `total_photos`, `status` and `message`; poll {@link SightRadar.getBatch}
 * for the per-status counts.
 */
export interface Batch {
  batch_id: string;
  collection_id?: string;
  op?: BatchOp | string;
  status?: string;
  total_photos?: number;
  succeeded?: number;
  failed?: number;
  pending?: number;
  claimed?: number;
  message?: string;
  created_at?: string;
  [key: string]: unknown;
}

export interface ListBatchesOptions {
  /** Page size, 1-100. Default 25. */
  limit?: number;
  /** Cursor: `next_before_created` of the previous page. Send it together with `beforeId`. */
  beforeCreated?: string;
  /** Cursor: `next_before_id` of the previous page. Send it together with `beforeCreated`. */
  beforeId?: string;
}

export interface ListBatchesResult {
  batches: Batch[];
  has_more?: boolean;
  /** Present when `has_more` is true. Pass as `beforeCreated`. */
  next_before_created?: string;
  /** Present when `has_more` is true. Pass as `beforeId`. */
  next_before_id?: string;
  [key: string]: unknown;
}

/** Result of {@link SightRadar.batchStatuses}: the requested batches you own, in the order asked. */
export interface BatchStatusesResult {
  batches: Batch[];
  [key: string]: unknown;
}

export interface ListFailedBatchPhotosOptions {
  /** Inclusive bound on when the photo was submitted (RFC 3339). */
  createdAfter?: string;
  /** Exclusive bound on when the photo was submitted (RFC 3339). */
  createdBefore?: string;
  /** Page size, 1-1000. Default 500. */
  limit?: number;
  /** Cursor: `next_after_created` of the previous page. Send it together with `afterId`. */
  afterCreated?: string;
  /** Cursor: `next_after_id` of the previous page. Send it together with `afterCreated`. */
  afterId?: string;
}

/** One failed, uncharged batch photo. */
export interface FailedBatchPhoto {
  batch_id: string;
  collection_id: string;
  /** Empty when the photo was submitted without one. */
  external_id?: string;
  photo_index: number;
  op: BatchOp | string;
  image_url: string;
  reason_code: string;
  /** When the photo was submitted. */
  created_at: string;
  /** When the photo reached its final failed state. */
  failed_at: string;
}

export interface FailedBatchPhotosPage {
  photos: FailedBatchPhoto[];
  has_more: boolean;
  /** Present when `has_more` is true. Pass as `afterCreated`. */
  next_after_created?: string;
  /** Present when `has_more` is true. Pass as `afterId`. */
  next_after_id?: string;
}

/** The failure reasons a retry wave accepts. `image_fetch_failed` is not one of them. */
export type RequeueReasonCode = "insufficient_credits" | "internal_error" | "retry_exhausted";

export interface PreviewFailedBatchRequeueOptions {
  reasonCode: RequeueReasonCode;
  /** Max photos to retry in this wave, 1-5000. Default 500. */
  limit?: number;
  /** Inclusive bound on when the original photo was submitted (RFC 3339). */
  createdAfter?: string;
  /** Exclusive bound on when the original photo was submitted (RFC 3339). */
  createdBefore?: string;
  /** Spread the retries out, 0-60 seconds. Default 1. */
  staggerSeconds?: number;
}

/**
 * Result of {@link SightRadar.previewFailedBatchRequeue}. Nothing has been
 * retried or charged. `balance_credits` and `has_estimated_balance` are a
 * snapshot, not a reservation.
 */
export interface RequeuePreview {
  /** Pass to {@link SightRadar.executeFailedBatchRequeue}. Valid ten minutes, usable once. */
  preview_id: string;
  preview_expires_at: string;
  reason_code: RequeueReasonCode | string;
  /** How many photos the retry would cover. */
  selected: number;
  limit: number;
  stagger_seconds: number;
  execute: false;
  credits_per_photo: number;
  estimated_credits: number;
  balance_credits: number;
  has_estimated_balance: boolean;
}

/** Result of {@link SightRadar.executeFailedBatchRequeue}. */
export interface RequeueResult {
  preview_id: string;
  reason_code: RequeueReasonCode | string;
  preview_selected: number;
  /** Can be lower than `preview_selected` when eligibility changed after the preview. */
  requeued: number;
  /** The batches that were reopened (empty when nothing was requeued); poll them with {@link SightRadar.batchStatuses}. */
  batch_ids: string[];
  execute: true;
}

export interface BatchPhotoStatus {
  external_id?: string;
  photo_index: number;
  status: "pending" | "claimed" | "succeeded" | "failed" | string;
  face_count?: number;
  model_version?: string;
  reason_code?: string;
}

export interface BatchPhotosPage {
  batch_id: string;
  collection_id?: string;
  status?: string;
  total_photos?: number;
  photos: BatchPhotoStatus[];
  has_more: boolean;
  /** Pass as `afterIndex` to fetch the next page. */
  next_after_index?: number;
}

export interface RegisterWebhookOptions {
  url: string;
  /** Signing secret used to verify inbound webhook signatures. */
  secret?: string;
}

export interface Webhook {
  webhook_endpoint_id: string;
  url?: string;
  status?: string;
  /** Present ONLY in the register response when the server generated it. Store it. */
  secret?: string;
  created_at?: string;
  [key: string]: unknown;
}

export interface ListWebhooksResult {
  webhooks: Webhook[];
  [key: string]: unknown;
}

/** A webhook delivery that used up its retry budget. Metadata only. */
export interface WebhookDeadLetter {
  delivery_id: string;
  webhook_endpoint_id?: string;
  url?: string;
  idempotency_key?: string;
  attempts?: number;
  failed_at?: string;
  last_status_code?: number;
  last_error?: string;
  [key: string]: unknown;
}

export interface ListWebhookDeadLettersResult {
  dead_letters: WebhookDeadLetter[];
  [key: string]: unknown;
}

export interface ReplayWebhookDeadLettersResult {
  /** How many deliveries were queued to be sent again. */
  requeued: number;
  [key: string]: unknown;
}

/** Inputs for {@link verifyWebhookSignature}. */
export interface VerifyWebhookSignatureOptions {
  /** The endpoint signing secret. */
  secret: string;
  /** The `X-SightRadar-Timestamp` value (unix seconds, as sent). */
  timestamp: string | number;
  /** The raw request body (exact bytes/string that was signed). */
  body: string;
  /** The `X-SightRadar-Signature` header value (hex HMAC-SHA256). */
  signature: string;
  /** Max allowed age of the timestamp, in seconds. Default 300. */
  toleranceSec?: number;
}

/** One image source — provide exactly one of url / gcsKey / file. */
export interface ImageSource {
  url?: string;
  gcsKey?: string;
  /** A Blob/File (browser) or Buffer/Uint8Array (Node) to upload. */
  file?: Blob | Buffer | Uint8Array | ArrayBuffer;
  /** Optional filename for an uploaded file. */
  filename?: string;
  /**
   * The id you delete or restore this photo by (index only). For a `file` it
   * defaults to the first 32 hex characters of the file's SHA-256. Must not
   * contain "/".
   */
  photoId?: string;
  /**
   * Sent as Idempotency-Key so a retried billable call is never charged twice.
   * A blank key is ignored. With `maxRetries`, a keyed call is retried after a
   * 429/502/503/504, a timeout or a dropped connection.
   */
  idempotencyKey?: string;
}

/** Inputs for {@link SightRadar.registerSelfie}. Provide exactly one of url / gcsKey / file. */
export interface RegisterSelfieOptions {
  /** REQUIRED by the API — the person this selfie belongs to (Rekognition `UserId`). */
  userId: string;
  /**
   * Optional. For a `file` it defaults to the first 32 hex characters of the
   * file's SHA-256 (sent explicitly). Must not contain "/".
   */
  selfieId?: string;
  url?: string;
  gcsKey?: string;
  file?: Blob | Buffer | Uint8Array | ArrayBuffer;
  filename?: string;
  idempotencyKey?: string;
}

export interface SelfieResult {
  face_found: boolean;
  /** `no_face` when face_found is false. */
  reason?: string;
  collection_id?: string;
  user_id?: string;
  selfie_id?: string;
  /** Pass to {@link SightRadar.searchById}. */
  point_id?: string;
  /** 512-d L2-normalized vector. Absent on an idempotent replay. */
  embedding?: number[];
  det_score?: number;
  quality_passed?: boolean;
  model_version?: string;
  /** True only on a settled idempotent replay (reduced body). */
  replayed?: boolean;
  [key: string]: unknown;
}

export interface DeleteCollectionOptions {
  /** Skip the grace window. Not restorable. */
  immediate?: boolean;
  /** Records the GDPR/BIPA request in your audit trail. Implies immediate; not restorable. */
  compliance?: boolean;
  /** `"erase"` confirms a plain delete of a non-empty collection when the intent guard is enforced. */
  intent?: "erase" | string;
}

export interface DeletePhotoOptions {
  immediate?: boolean;
  compliance?: boolean;
}

export interface DeleteSelfieOptions {
  /** Only delete the copy registered under this userId. */
  userId?: string;
  /** Record the delete as compliance-class in your audit trail. The delete itself is the same. */
  compliance?: boolean;
}

export interface DeleteUserSelfiesOptions {
  /** Record the delete as compliance-class in your audit trail. The delete itself is the same. */
  compliance?: boolean;
}

/**
 * Result of {@link SightRadar.deleteSelfie} or {@link SightRadar.deleteUserSelfies}.
 * These deletes are always immediate and never restorable.
 */
export interface SubjectDeletion {
  collection_id: string;
  /** The selfieId from the call (selfie delete only). */
  selfie_id?: string;
  /** The userId from the call, when one was given. */
  user_id?: string;
  /** Point ids of the removed selfies (the `point_id` returned at registration). Empty when nothing was stored. */
  deleted: string[];
  deleted_selfie_ids: string[];
  deleted_user_ids: string[];
  /** Always empty: a delete that cannot be completed is a 503, never a partial success. */
  unsuccessful: unknown[];
  deleted_count: number;
  mode: "immediate" | string;
  compliance: boolean;
  /** Always true on success: we looked again after the delete and found no matching selfie. */
  verified: boolean;
  /** Always false. */
  restorable: boolean;
}

export interface UsageDailyOptions {
  /** Window length in days. Default 30, max 365. */
  days?: number;
  /** Window start, inclusive (YYYY-MM-DD or RFC 3339). Requires `to`. */
  from?: string;
  /** Window end, exclusive (YYYY-MM-DD or RFC 3339); a bare date includes that whole day. Requires `from`. */
  to?: string;
}

/** One operation's daily series in {@link UsageDaily}. Arrays align with `dates`. */
export interface UsageDailyOp {
  op: string;
  calls: number[];
  credits: number[];
  total_calls: number;
  total_credits: number;
}

/** Result of {@link SightRadar.usageDaily}. Every array is the same length as `dates`. */
export interface UsageDaily {
  days: number;
  from: string;
  to: string;
  /** UTC day axis, oldest first. */
  dates: string[];
  /** Per-operation series, ordered by spend in the window, highest first. */
  ops: UsageDailyOp[];
  /** Combined operations cost per day. Excludes storage. */
  ops_total_credits: number[];
  ops_total_calls: number[];
  storage: {
    /** Credits actually debited that day. */
    credits: number[];
    /** Full daily charge owed. */
    credits_owed: number[];
    /** Stored face vectors that day. */
    vector_count: number[];
    total_credits: number;
    total_credits_owed: number;
    /** True when at least one day is a projection that was never billed. */
    any_dry_run: boolean;
  };
  /** Per-day grand total: `ops_total_credits` + `storage.credits_owed`. */
  total_credits: number[];
  [key: string]: unknown;
}

export interface UsageStorageDay {
  billing_date: string;
  vector_count: number;
  credits: number;
  credits_owed: number;
  /** Credits per million vectors per day. */
  rate_credits_per_mvec_day: number;
  dry_run: boolean;
  /** When the day's charge was debited (UTC), or null when nothing was debited. */
  charged_at: string | null;
}

/** Result of {@link SightRadar.usageStorage}. `series` is newest first. */
export interface UsageStorage {
  days: number;
  series: UsageStorageDay[];
  total_credits: number;
  total_credits_owed: number;
  total_vector_days: number;
  latest_vector_count: number;
  [key: string]: unknown;
}

/** 202 body from {@link SightRadar.deleteCollection}. */
export interface DeletionReceipt {
  /** `deletion_pending` for a soft delete (restorable); `deleting` once it can no longer be undone. */
  status: "deletion_pending" | "deleting" | string;
  mode?: "soft" | "immediate" | string;
  workflow_id?: string;
  restorable?: boolean;
  /** When the grace window ends and the delete can no longer be undone. Soft deletes only. */
  purge_after?: string;
  message?: string;
  [key: string]: unknown;
}

/** Answer of a successful `restorePhoto` (200). */
export interface RestorePhotoResult {
  restored: boolean;
  collection_id: string;
  photo_id: string;
  /** Always `true` on a 200 when present. Omitted only if the engine reported no count. */
  found?: boolean;
  /** Faces of this photo that were soft-deleted and are searchable again (at least 1). */
  restored_faces?: number;
  /** The engine's own acknowledgement, echoed for audit. */
  engine?: Record<string, unknown>;
  [key: string]: unknown;
}

export interface DeletionStatus {
  collection_id: string;
  phase: "not_deleting" | "deletion_pending" | "deleting" | "completed" | "blocked" | string;
  collection_status: "active" | "deletion_pending" | "deleting" | "deleted" | string;
  /** The delete is complete only when phase is `completed` AND this is true. Does not cover the encrypted stored files yet. */
  verified_zero: boolean;
  attempts: number;
  deletion_class?: "product" | "compliance" | string;
  workflow_id?: string;
  workflow_status?: "pending" | "completed" | "failed" | string;
  purge_after?: string;
  requested_at?: string;
  completed_at?: string;
  last_error?: string;
}

export interface SearchOptions extends ImageSource {
  /** 512-d precomputed embedding (alternative to an image). */
  embedding?: number[];
  /** Minimum cosine similarity (0-1). */
  threshold?: number;
  /** Max matches to return. */
  limit?: number;
}

export interface CompareOptions {
  sourceUrl?: string;
  targetUrl?: string;
  sourceGcsKey?: string;
  targetGcsKey?: string;
  sourceEmbedding?: number[];
  targetEmbedding?: number[];
}
