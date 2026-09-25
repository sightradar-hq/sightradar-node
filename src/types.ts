// Response and option types for the SightRadar Node/TypeScript client.

export interface Collection {
  collection_id: string;
  status: "active" | "deletion_pending" | "deleting" | "deleted" | string;
  photo_count: number;
  face_count: number;
  selfie_count: number;
  created_at?: string;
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

export interface ListBatchesResult {
  batches: Batch[];
  has_more?: boolean;
  [key: string]: unknown;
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
  /** Optional per-image key. */
  photoId?: string;
  /** Sent as Idempotency-Key so a retried billable call is never charged twice. */
  idempotencyKey?: string;
}

/** Inputs for {@link SightRadar.registerSelfie}. Provide exactly one of url / gcsKey / file. */
export interface RegisterSelfieOptions {
  /** REQUIRED by the API — the person this selfie belongs to (Rekognition `UserId`). */
  userId: string;
  /** Optional; defaults to a content hash of the image. */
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
  /** Skip the grace window and start erasing now. Not restorable. */
  immediate?: boolean;
  /** Audited GDPR/BIPA erasure. Implies immediate; not restorable. */
  compliance?: boolean;
  /** `"erase"` confirms a plain delete of a non-empty collection when the intent guard is enforced. */
  intent?: "erase" | string;
}

export interface DeletePhotoOptions {
  immediate?: boolean;
  compliance?: boolean;
}

/** 202 body from {@link SightRadar.deleteCollection}. */
export interface DeletionReceipt {
  /** `deletion_pending` for a soft delete (restorable); `deleting` once erasure is scheduled. */
  status: "deletion_pending" | "deleting" | string;
  mode?: "soft" | "immediate" | string;
  workflow_id?: string;
  restorable?: boolean;
  /** When the grace window elapses and erasure begins. Soft deletes only. */
  purge_after?: string;
  message?: string;
  [key: string]: unknown;
}

export interface DeletionStatus {
  collection_id: string;
  phase: "not_deleting" | "deletion_pending" | "deleting" | "completed" | "blocked" | string;
  collection_status: "active" | "deletion_pending" | "deleting" | "deleted" | string;
  /** The vectors are gone only when phase is `completed` AND this is true. */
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
