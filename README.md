<p align="center">
  <a href="https://sightradar.com">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="https://assets.sightradar.com/brand/sightradar-logo-lockup-dark.png">
      <img src="https://assets.sightradar.com/brand/sightradar-logo-lockup.png" alt="SightRadar — Face Recognition API" width="360">
    </picture>
  </a>
</p>

<h1 align="center">SightRadar — Face Recognition API for Node.js & TypeScript</h1>

<p align="center">
  <strong>A high-accuracy face recognition API and an AWS Rekognition alternative.</strong><br>
  Official Node.js / TypeScript client for the <a href="https://sightradar.com">SightRadar</a> facial recognition API — face detection, 1:1 verification, and 1:N face search with zero runtime dependencies.
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/sightradar"><img src="https://img.shields.io/npm/v/sightradar?color=ff3b2f" alt="npm version"></a>
  <a href="https://www.npmjs.com/package/sightradar"><img src="https://img.shields.io/npm/dm/sightradar?color=ffce4a" alt="npm downloads"></a>
  <a href="https://github.com/sightradar-hq/sightradar-node/blob/main/LICENSE"><img src="https://img.shields.io/npm/l/sightradar?color=1b1712" alt="License: MIT"></a>
  <a href="https://www.npmjs.com/package/sightradar"><img src="https://img.shields.io/badge/types-included-3178c6?logo=typescript&logoColor=white" alt="TypeScript types included"></a>
  <a href="https://sightradar.com/docs"><img src="https://img.shields.io/badge/docs-sightradar.com-ffce4a" alt="Documentation"></a>
</p>

---

## What is SightRadar?

**SightRadar** is a fast, accurate, and affordable **face recognition API** for developers. This is the official **Node.js / TypeScript SDK** — a thin, fully-typed wrapper over the [SightRadar facial recognition API](https://sightradar.com) that lets you add **face detection**, **face matching**, **1:1 face verification**, and **1:N face search** to any application in minutes.

If you are looking for an **AWS Rekognition alternative** with **high-accuracy face recognition**, simpler pricing, and a cleaner API, SightRadar is built for you. The SDK has **no runtime dependencies** (uses the built-in `fetch` — Node ≥ 18, Deno, Bun, and browsers), and ships **full TypeScript types** for every request and response.

- 🎯 **High-accuracy facial recognition** — state-of-the-art embeddings with quality gating for reliable matches
- ⚡ **Fast face search** — index millions of faces and search a collection with a single selfie
- 🔁 **AWS Rekognition alternative** — familiar `index` / `search` / `detect` / `compare` operations
- 🟦 **First-class TypeScript** — typed inputs and responses, works in Node, Deno, Bun, and the browser
- 💸 **Transparent, usage-based pricing** — pay per call, no minimums ([see pricing](https://sightradar.com/pricing))

> Get a free API key at **[sightradar.com](https://sightradar.com/login)** and start building.

## SightRadar vs. AWS Rekognition

Already wrote code against **AWS Rekognition**? SightRadar offers the operations you know — `IndexFaces`, `SearchFacesByImage`, `DetectFaces`, `CompareFaces` — through its own REST API, so moving means switching each call to this SDK. It does not speak the AWS protocol: pointing the AWS SDK at a new endpoint does not work (Python boto3 code can use the separate [Rekognition shim](https://pypi.org/project/sightradar-rekognition-shim/)). See the [migration guide](https://sightradar.com/migrate).

| | SightRadar | AWS Rekognition |
|---|---|---|
| Face detection API | ✅ | ✅ |
| 1:1 face verification (compare) | ✅ | ✅ |
| 1:N face search (collections) | ✅ | ✅ |
| Selfie / liveness-style registration | ✅ | ⚠️ limited |
| Zero-dependency SDK | ✅ | ❌ (aws-sdk) |
| First-class TypeScript types | ✅ | ⚠️ partial |
| Transparent per-call pricing | ✅ | ⚠️ complex tiers |
| Free API key to start | ✅ | ⚠️ AWS account required |

## Install

```bash
npm install sightradar
```

## Authenticate

Create an API key in the [console](https://sightradar.com/login), then pass it
directly or via the `SIGHTRADAR_API_KEY` environment variable.

```ts
import { SightRadar } from "sightradar";

const sr = new SightRadar({ apiKey: "frs_..." }); // or new SightRadar() with the env var
```

## Core workflow — index and search faces

```ts
// 1. Create a collection to hold faces.
await sr.createCollection("event-2026");

// 2. Index faces from photos (URL, GCS key, or an uploaded file). Give each
//    photo your own photoId: it is the id you delete it by later. (For a file
//    the default is a hash of its bytes; ids must not contain "/".)
await sr.index("event-2026", { url: "https://example.com/group.jpg", photoId: "img-41" });
await sr.index("event-2026", { file: buffer, filename: "photo.jpg", photoId: "img-42" });

// 3. Search the collection with one selfie.
const result = await sr.search("event-2026", { url: "https://example.com/selfie.jpg" });
for (const m of result.matches) console.log(m.photo_id, m.score);
```

## Stateless operations (nothing stored)

```ts
// Detect + quality-gate faces in an image.
const det = await sr.detect({ url: "https://example.com/photo.jpg" });
console.log(det.detected_face_count, det.gated_face_count);

// 1:1 face verification between two faces.
const cmp = await sr.compare({
  sourceUrl: "https://example.com/a.jpg",
  targetUrl: "https://example.com/b.jpg",
});
console.log(cmp.match, cmp.similarity);
```

## Selfies and search by id

Register one selfie per person, then search with the returned `point_id`
instead of re-uploading an image (cheaper: the search-by-id tier). Search by
id works with selfie point ids only, not with the point ids `index` returns.

```ts
const reg = await sr.registerSelfie("event-2026", {
  userId: "user-42",                   // required
  url: "https://example.com/selfie.jpg",
});
if (reg.face_found && reg.point_id) {
  const hits = await sr.searchById("event-2026", reg.point_id, { limit: 20 });
} else {
  console.log("no usable face:", reg.reason);
}
```

## Deleting (soft by default, restorable)

```ts
// Soft delete: out of search and the API now. Undo with restore until
// purge_after (7 days by default); after that it can never be restored.
const receipt = await sr.deleteCollection("event-2026");     // receipt.restorable === true
await sr.restoreCollection("event-2026");

// One photo's faces only.
await sr.deletePhoto("event-2026", "img-42");
const restored = await sr.restorePhoto("event-2026", "img-42"); // restored.restored_faces: faces back in search

// Immediate delete — NOT restorable. Once it has fully completed, the same
// id can be started again, empty.
await sr.deleteCollection("event-2026", { immediate: true });
const st = await sr.deletionStatus("event-2026");            // st.phase === "completed" && st.verified_zero
await sr.recreateCollection("event-2026");                   // after it completed

// Compliance (GDPR / BIPA) delete — NOT restorable, audited. A collection
// deleted this way cannot be recreated under the same id.
await sr.deleteCollection("old-event", { compliance: true });
```

Deleted faces and selfies disappear from search and from the API at once. The
encrypted files behind them stay in SightRadar's private storage for now: the step that erases
them permanently is not running yet.
`phase === "completed"` with `verified_zero === true`
means the faces and selfies were counted again and none can be found; it does
not cover those stored files yet. See
[deleting data](https://sightradar.com/docs/guides/deleting-data).

Selfie deletes are immediate and NOT restorable. They remove registered
selfies only; photo faces stay until you call `deletePhoto`.

```ts
// One selfie, by the selfieId you registered it with.
await sr.deleteSelfie("event-2026", "selfie-7");
// Only one user's copy, recorded as a compliance request.
await sr.deleteSelfie("event-2026", "selfie-7", { userId: "user-42", compliance: true });
// Every selfie of one user.
const r = await sr.deleteUserSelfies("event-2026", "user-42");
console.log(r.deleted_selfie_ids, r.deleted_count);
```

Counts come from a fast registry. Pass `verify: true` for a live read. If the
live read fails, `describeCollection` still answers with the registry counts,
so check `counts_source` (`collectionMetrics` rejects instead):

```ts
(await sr.describeCollection("event-2026", { verify: true })).counts_source; // "engine" when live
await sr.collectionMetrics("event-2026", { verify: true });
```

## Batches and webhooks

```ts
const wh = await sr.registerWebhook({ url: "https://your.app/sightradar" });
// wh.secret is returned ONCE — store it.

const batch = await sr.submitBatch({
  collectionId: "event-2026",
  op: "index",                                  // or "match"
  photos: [{ url: "https://example.com/1.jpg", external_id: "img-1" }],
  webhookEndpointId: wh.webhook_endpoint_id,
});
const status = await sr.getBatch(batch.batch_id);          // succeeded / failed / pending
const page = await sr.getBatchPhotos(batch.batch_id);      // per-photo results, paginated
const many = await sr.batchStatuses([batch.batch_id]);     // up to 5,000 batches in one call

// All your batches, newest first, page by page.
let list = await sr.listBatches({ limit: 100 });
while (list.has_more) {
  list = await sr.listBatches({
    limit: 100,
    beforeCreated: list.next_before_created,
    beforeId: list.next_before_id,
  });
}

// In your webhook handler (raw body, not parsed JSON):
import { verifyWebhookSignature } from "sightradar";
const ok = verifyWebhookSignature({
  secret: storedSecret,
  timestamp: req.headers["x-sightradar-timestamp"],
  signature: req.headers["x-sightradar-signature"],
  body: rawBody,
});
```

## Failed batch photos

```ts
// Photos that failed and were not charged, for one reason, across all batches.
const failed = await sr.listFailedBatchPhotos("image_fetch_failed");
for (const p of failed.photos) console.log(p.batch_id, p.external_id, p.image_url);
// Next page: { afterCreated: failed.next_after_created, afterId: failed.next_after_id }

// Retry photos that failed for insufficient_credits, internal_error or
// retry_exhausted. Two steps: a free preview, then the run (billable).
const preview = await sr.previewFailedBatchRequeue({ reasonCode: "insufficient_credits", limit: 500 });
console.log(preview.selected, preview.estimated_credits);    // check before you run it
const result = await sr.executeFailedBatchRequeue(preview.preview_id);
console.log(result.requeued, await sr.batchStatuses(result.batch_ids));
```

Photos that failed with `image_fetch_failed` cannot be retried this way:
submit them again in a new batch once your image host answers.

## Failed webhook deliveries

```ts
const { dead_letters } = await sr.listWebhookDeadLetters({ limit: 50 });
for (const d of dead_letters) console.log(d.delivery_id, d.attempts, d.last_status_code);
await sr.replayWebhookDeadLetters(["delivery-1"]);   // these ones
await sr.replayWebhookDeadLetters();                 // every failed delivery
```

## Retries and idempotency

Retries are off by default. Pass `maxRetries` to retry 429/502/503/504,
timeouts and dropped connections with backoff (honouring `Retry-After`). Only
GETs and calls that carry a non-blank `idempotencyKey` are retried (file
uploads included), so a retry is never charged twice. A keyed call that timed
out may already have run; its retry is answered from the key (a selfie replay
returns the stored result, other calls may answer 409). `timeoutMs` covers the
whole response, body included. Deletes, the failed-photo retry and the webhook
replay are never retried for you.

```ts
const sr = new SightRadar({ apiKey: "frs_...", maxRetries: 3 });
await sr.index("event-2026", { url: "https://example.com/a.jpg", idempotencyKey: "photo-a-v1" });
```

## Account

```ts
console.log((await sr.wallet()).balance_credits);
console.log(await sr.usage(30));
const daily = await sr.usageDaily({ from: "2026-11-01", to: "2026-11-30" }); // chart series
console.log(daily.dates, daily.total_credits);
console.log((await sr.usageStorage(90)).series);                          // storage charges per day
```

## Errors

Every non-2xx response rejects with a typed error:

```ts
import { NotFoundError, AuthenticationError } from "sightradar";

try {
  await sr.describeCollection("missing");
} catch (e) {
  if (e instanceof NotFoundError) console.log(e.statusCode, e.message);
}
```

Error classes: `SightRadarError` (base), `AuthenticationError` (401),
`InsufficientCreditsError` (402), `NotFoundError` (404), `RateLimitError` (429).
Every error also carries `code` (the API's `error_code`, for example
`"index_in_progress"`, worth retrying after `retryAfter` seconds, versus
`"already_indexed"`, which is final), `docsUrl` (a link to that code on
[sightradar.com/docs/errors](https://sightradar.com/docs/errors), when sent),
`retryAfter` and `body`. Branch on `code`, not `message`, which may change.
Timeouts and dropped connections reject with `SightRadarError` and no
`statusCode`.

`restorePhoto` rejects with `NotFoundError` and `code` `"photo_not_found"` when
there is nothing to restore: the photo id was never indexed in the collection,
it was already restored, or the grace window has ended. So
repeating a successful restore rejects this way. A missing or inactive
collection is also a 404, without that code.

## Image inputs

Index / search / detect / registerSelfie accept exactly one image source (registerSelfie also needs `userId`):

- `url` — a public image URL
- `gcsKey` — a Google Cloud Storage object key
- `file` — a `Blob`/`File` (browser) or `Buffer`/`Uint8Array` (Node), uploaded as multipart

`search` additionally accepts `embedding` (a 512-number array).

## Resources

- 🌐 **Website:** [sightradar.com](https://sightradar.com)
- 📚 **API documentation:** [sightradar.com/docs](https://sightradar.com/docs)
- 🔑 **Get an API key:** [sightradar.com/login](https://sightradar.com/login)
- 💸 **Pricing:** [sightradar.com/pricing](https://sightradar.com/pricing)
- 🔄 **Migrate from AWS Rekognition:** [sightradar.com/migrate](https://sightradar.com/migrate)
- 🐍 **Python SDK:** [pypi.org/project/sightradar](https://pypi.org/project/sightradar/)

## License

MIT © [SightRadar](https://sightradar.com)

---

<p align="center">
  <sub>
    SightRadar — high-accuracy <a href="https://sightradar.com">face recognition API</a> and <a href="https://sightradar.com/migrate">AWS Rekognition alternative</a>.
    Face detection, facial recognition, 1:1 verification, and 1:N face search for developers.
  </sub>
</p>
