/**
 * SightRadar — official Node.js / TypeScript client for the face recognition API.
 *
 * @example
 * ```ts
 * import { SightRadar } from "sightradar";
 *
 * const sr = new SightRadar({ apiKey: "frs_..." }); // or set SIGHTRADAR_API_KEY
 * await sr.createCollection("event-2026");
 * await sr.index("event-2026", { url: "https://example.com/group.jpg" });
 * const result = await sr.search("event-2026", { url: "https://example.com/selfie.jpg" });
 * for (const m of result.matches) console.log(m.photo_id, m.score);
 * ```
 */

export { SightRadar, verifyWebhookSignature } from "./client.js";
export {
  SightRadarError,
  AuthenticationError,
  InsufficientCreditsError,
  NotFoundError,
  RateLimitError,
} from "./errors.js";
export type { SightRadarErrorDetail } from "./errors.js";
export type {
  Collection,
  Match,
  SearchResult,
  IndexResult,
  CompareResult,
  DetectResult,
  Wallet,
  ClientOptions,
  ImageSource,
  SearchOptions,
  CompareOptions,
  RegisterSelfieOptions,
  SelfieResult,
  DeleteCollectionOptions,
  DeletePhotoOptions,
  DeletionReceipt,
  RestorePhotoResult,
  DeletionStatus,
  BatchOp,
  BatchPhotoInput,
  SubmitBatchOptions,
  Batch,
  ListBatchesResult,
  BatchPhotoStatus,
  BatchPhotosPage,
  RegisterWebhookOptions,
  Webhook,
  ListWebhooksResult,
  VerifyWebhookSignatureOptions,
  DescribeCollectionOptions,
  DeleteSelfieOptions,
  DeleteUserSelfiesOptions,
  SubjectDeletion,
  UsageDailyOptions,
  UsageDailyOp,
  UsageDaily,
  UsageStorageDay,
  UsageStorage,
  ListBatchesOptions,
  BatchStatusesResult,
  ListFailedBatchPhotosOptions,
  FailedBatchPhoto,
  FailedBatchPhotosPage,
  RequeueReasonCode,
  PreviewFailedBatchRequeueOptions,
  RequeuePreview,
  RequeueResult,
  WebhookDeadLetter,
  ListWebhookDeadLettersResult,
  ReplayWebhookDeadLettersResult,
} from "./types.js";
