// Wire-format tests against the built package (dist/). Run via `npm test`.
// These assert the exact JSON keys / query strings the gateway and engine read,
// because 1.0.x sent `id` instead of `pointId` and never sent `userId`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import {
  SightRadar,
  SightRadarError,
  AuthenticationError,
  InsufficientCreditsError,
  NotFoundError,
  verifyWebhookSignature,
} from "../dist/index.js";

function capture(payload, status = 200) {
  const seen = {};
  globalThis.fetch = async (url, init) => {
    const u = new URL(url);
    seen.method = init.method;
    seen.path = u.pathname;
    seen.query = Object.fromEntries(u.searchParams);
    seen.headers = init.headers;
    seen.body = init.body;
    return new Response(JSON.stringify(payload), {
      status,
      headers: { "content-type": "application/json" },
    });
  };
  return seen;
}

const sr = new SightRadar({ apiKey: "frs_test" });

test("searchById sends pointId (not id)", async () => {
  const seen = capture({ collection_id: "c", matches: [{ photo_id: "p", score: 0.9 }], photo_ids: ["p"] });
  const res = await sr.searchById("c", "11111111-2222-4333-8444-555555555555", { threshold: 0.5, limit: 3 });
  const body = JSON.parse(seen.body);
  assert.equal(body.pointId, "11111111-2222-4333-8444-555555555555");
  assert.equal("id" in body, false);
  assert.equal(body.threshold, 0.5);
  assert.equal(seen.path, "/v1/collections/c/search-by-id");
  assert.equal(res.matches[0].score, 0.9);
  assert.equal(res.matches[0].similarity, 0.9);
});

test("registerSelfie sends userId in JSON and requires it", async () => {
  const seen = capture({ face_found: true, point_id: "pt1", user_id: "u1" });
  const r = await sr.registerSelfie("c", { userId: "u1", selfieId: "s1", url: "https://x/s.jpg" });
  assert.deepEqual(JSON.parse(seen.body), { url: "https://x/s.jpg", userId: "u1", selfieId: "s1" });
  assert.equal(r.point_id, "pt1");
  assert.throws(() => sr.registerSelfie("c", { userId: "", url: "https://x/s.jpg" }), SightRadarError);
});

test("registerSelfie multipart carries userId field", async () => {
  const seen = capture({ face_found: true, point_id: "pt1" });
  await sr.registerSelfie("c", { userId: "u1", file: new Uint8Array([0xff, 0xd8]), filename: "s.jpg" });
  assert.ok(seen.body instanceof FormData);
  assert.equal(seen.body.get("userId"), "u1");
  assert.equal(seen.body.has("selfieId"), false);
  assert.equal(seen.body.get("file").name, "s.jpg");
});

test("deleteCollection is soft by default and maps flags to query", async () => {
  let seen = capture({ status: "deletion_pending", mode: "soft", restorable: true }, 202);
  const r = await sr.deleteCollection("c");
  assert.equal(seen.method, "DELETE");
  assert.deepEqual(seen.query, {});
  assert.equal(r.restorable, true);
  seen = capture({ status: "deleting", mode: "immediate", restorable: false }, 202);
  await sr.deleteCollection("c", { immediate: true, compliance: true, intent: "erase" });
  assert.deepEqual(seen.query, { immediate: "true", compliance: "true", intent: "erase" });
});

test("restore / deletion status / photo delete paths", async () => {
  let seen = capture({ status: "active" });
  await sr.restoreCollection("c");
  assert.equal(seen.method + " " + seen.path, "POST /v1/collections/c/restore");
  seen = capture({ collection_id: "c", phase: "completed", verified_zero: true, collection_status: "deleted", attempts: 1 });
  const st = await sr.deletionStatus("c");
  assert.equal(seen.path, "/v1/collections/c/deletion");
  assert.equal(st.verified_zero, true);
  seen = capture({ deleted: true });
  await sr.deletePhoto("c", "a/b c", { immediate: true });
  assert.equal(seen.path, "/v1/collections/c/photos/a%2Fb%20c");
  assert.deepEqual(seen.query, { immediate: "true" });
  await sr.restorePhoto("c", "a/b c");
  assert.equal(seen.path, "/v1/collections/c/photos/a%2Fb%20c/restore");
});

test("index forwards Idempotency-Key", async () => {
  const seen = capture({ collection_id: "c", indexed: 1 });
  await sr.index("c", { url: "https://x/a.jpg", idempotencyKey: "k-1" });
  assert.equal(seen.headers["Idempotency-Key"], "k-1");
});

test("batch photos path and cursor; submit payload shape", async () => {
  let seen = capture({ batch_id: "b1", photos: [], has_more: false });
  await sr.getBatchPhotos("b1", { limit: 100, afterIndex: 499 });
  assert.equal(seen.path, "/v1/batches/b1/photos");
  assert.deepEqual(seen.query, { limit: "100", after_index: "499" });
  seen = capture({ batch_id: "b1", total_photos: 1, status: "pending" }, 202);
  const b = await sr.submitBatch({ collectionId: "c", op: "index", photos: [{ url: "https://x/1.jpg", external_id: "e1" }], webhookEndpointId: "we1" });
  assert.deepEqual(JSON.parse(seen.body), { collection_id: "c", op: "index", photos: [{ url: "https://x/1.jpg", external_id: "e1" }], webhook_endpoint_id: "we1" });
  assert.equal(b.batch_id, "b1");
});

test("verifyWebhookSignature matches the gateway HMAC format", () => {
  const secret = "whsec_x", ts = Math.floor(Date.now() / 1000), body = '{"batch_id":"b1"}';
  const sig = createHmac("sha256", secret).update(`${ts}.${body}`).digest("hex");
  assert.equal(verifyWebhookSignature({ secret, timestamp: ts, body, signature: sig }), true);
  assert.equal(verifyWebhookSignature({ secret, timestamp: ts, body, signature: "00" }), false);
});

test("registerSelfie never forwards photoId (not a field this endpoint accepts)", async () => {
  const seen = capture({ face_found: true, point_id: "pt1" });
  // A plain-JS caller has no type to stop them sending photoId; both the JSON
  // and multipart paths must drop it so the endpoint sees the same shape.
  await sr.registerSelfie("c", { userId: "u1", url: "https://x/a.jpg", photoId: "img-42" });
  assert.equal("photoId" in JSON.parse(seen.body), false);
  await sr.registerSelfie("c", { userId: "u1", file: new Uint8Array([1]), photoId: "img-42" });
  assert.equal(seen.body.has("photoId"), false);
});

test("registerSelfie fails locally when userId is missing, without a round-trip", () => {
  let calls = 0;
  globalThis.fetch = async () => { calls++; return new Response("{}"); };
  assert.throws(() => sr.registerSelfie("c", { file: new Uint8Array([1]) }), SightRadarError);
  assert.equal(calls, 0);
});

test("verifyWebhookSignature HMAC matches node:crypto across key/body sizes", () => {
  const ts = Math.floor(Date.now() / 1000);
  const cases = [
    ["s", ""],
    ["whsec_short", "{}"],
    ["k".repeat(64), "x".repeat(55)],                       // one-block boundary
    ["k".repeat(65), "x".repeat(56)],                       // key > block, two-block message
    ["whsec_" + "a".repeat(200), JSON.stringify({ batch_id: "b1", photos: Array(40).fill("p") })],
    ["ünïcödé-secret", '{"name":"Zoë ☃ 日本"}'],
  ];
  for (const [secret, body] of cases) {
    const sig = createHmac("sha256", secret).update(`${ts}.${body}`).digest("hex");
    assert.equal(verifyWebhookSignature({ secret, timestamp: ts, body, signature: sig }), true, `case ${JSON.stringify([secret.length, body.length])}`);
    const tampered = sig.slice(0, -1) + (sig.endsWith("0") ? "1" : "0");
    assert.equal(verifyWebhookSignature({ secret, timestamp: ts, body, signature: tampered }), false);
  }
  // Upper-case hex from a proxy still verifies; stale timestamps do not.
  const sig = createHmac("sha256", "whsec_x").update(`${ts}.{}`).digest("hex");
  assert.equal(verifyWebhookSignature({ secret: "whsec_x", timestamp: ts, body: "{}", signature: sig.toUpperCase() }), true);
  assert.equal(verifyWebhookSignature({ secret: "whsec_x", timestamp: ts - 3600, body: "{}", signature: createHmac("sha256", "whsec_x").update(`${ts - 3600}.{}`).digest("hex") }), false);
});

test("transient retry cancels the abandoned response body", async () => {
  let cancelled = 0;
  let calls = 0;
  globalThis.fetch = async () => {
    calls++;
    if (calls === 1) {
      const stream = new ReadableStream({ cancel() { cancelled++; } });
      return new Response(stream, { status: 429, headers: { "retry-after": "0" } });
    }
    return new Response(JSON.stringify({ balance_credits: 7 }), { status: 200, headers: { "content-type": "application/json" } });
  };
  const retrying = new SightRadar({ apiKey: "frs_test", maxRetries: 2 });
  const w = await retrying.wallet();
  assert.equal(w.balance_credits, 7);
  assert.equal(calls, 2);
  assert.equal(cancelled, 1);
});

test("mutations without an idempotencyKey are not retried", async () => {
  let calls = 0;
  globalThis.fetch = async () => {
    calls++;
    return new Response(JSON.stringify({ error: "busy" }), { status: 503, headers: { "content-type": "application/json" } });
  };
  const retrying = new SightRadar({ apiKey: "frs_test", maxRetries: 3 });
  await assert.rejects(() => retrying.createCollection("c"), SightRadarError);
  assert.equal(calls, 1);
});

// ---------------------------------------------------------------------------
// 1.2.0: the routes the SDK did not cover before. Shapes are from the gateway's
// OpenAPI spec (https://api.sightradar.com/openapi.json).
// ---------------------------------------------------------------------------

import { readFileSync } from "node:fs";

test("User-Agent reports the version in package.json", async () => {
  const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  const seen = capture({ balance_credits: 1 });
  await sr.wallet();
  assert.equal(seen.headers["User-Agent"], `sightradar-node/${pkg.version}`);
});

test("recreateCollection posts without a body", async () => {
  const seen = capture({ collection_id: "event-2026", status: "active", photo_count: 0, face_count: 0, selfie_count: 0 });
  const c = await sr.recreateCollection("event-2026");
  assert.equal(seen.method + " " + seen.path, "POST /v1/collections/event-2026/recreate");
  assert.deepEqual(seen.query, {});
  assert.equal(seen.body, undefined);
  assert.equal(c.status, "active");
});

test("describeCollection / collectionMetrics send verify only when asked", async () => {
  for (const [fn, path] of [
    [(o) => sr.describeCollection("c", o), "/v1/collections/c"],
    [(o) => sr.collectionMetrics("c", o), "/v1/collections/c/metrics"],
  ]) {
    let seen = capture({ collection_id: "c", status: "active", face_count: 3 });
    await fn();
    assert.equal(seen.path, path);
    assert.deepEqual(seen.query, {});
    await fn({ verify: false });
    assert.deepEqual(seen.query, {});
    seen = capture({ collection_id: "c", status: "active", face_count: 3, counts_source: "engine" });
    const got = await fn({ verify: true });
    assert.equal(seen.path, path);
    assert.deepEqual(seen.query, { verify: "true" });
    assert.equal(got.counts_source, "engine");
  }
});

const SUBJECT = {
  collection_id: "c", selfie_id: "s1", user_id: "u1",
  deleted: ["p1", "p2"], deleted_selfie_ids: ["s1"], deleted_user_ids: ["u1"],
  unsuccessful: [], deleted_count: 2, mode: "immediate",
  compliance: true, verified: true, restorable: false,
};

test("deleteSelfie path, userId and compliance query", async () => {
  const seen = capture(SUBJECT);
  let r = await sr.deleteSelfie("c", "selfie 1");
  assert.equal(seen.method + " " + seen.path, "DELETE /v1/collections/c/selfies/selfie%201");
  assert.deepEqual(seen.query, {});
  assert.equal(seen.body, undefined);
  assert.deepEqual(r.deleted, ["p1", "p2"]);
  assert.equal(r.restorable, false);
  r = await sr.deleteSelfie("c", "s1", { userId: "u1", compliance: true });
  assert.deepEqual(seen.query, { userId: "u1", compliance: "true" });
  assert.equal(r.deleted_count, 2);
});

test("deleteUserSelfies path and compliance query", async () => {
  const seen = capture(SUBJECT);
  await sr.deleteUserSelfies("c", "user/42");
  assert.equal(seen.method + " " + seen.path, "DELETE /v1/collections/c/users/user%2F42");
  assert.deepEqual(seen.query, {});
  const r = await sr.deleteUserSelfies("c", "u1", { compliance: true });
  assert.deepEqual(seen.query, { compliance: "true" });
  assert.deepEqual(r.deleted_selfie_ids, ["s1"]);
});

test("selfie and user deletes reject empty and dot ids before any request", () => {
  // An empty userId must never widen the delete to every user's copy, and
  // `new URL()` collapses a "." or ".." segment into a different route.
  let calls = 0;
  globalThis.fetch = async () => { calls++; return new Response("{}"); };
  for (const bad of ["", "   ", ".", ".."]) {
    assert.throws(() => sr.deleteSelfie("c", bad), SightRadarError);
    assert.throws(() => sr.deleteSelfie("c", "s1", { userId: bad }), SightRadarError);
    assert.throws(() => sr.deleteUserSelfies("c", bad), SightRadarError);
  }
  assert.equal(calls, 0);
});

test("usageDaily and usageStorage window parameters", async () => {
  let seen = capture({ days: 30, dates: [], ops: [] });
  await sr.usageDaily();
  assert.equal(seen.method + " " + seen.path, "GET /v1/usage/daily");
  assert.deepEqual(seen.query, {});
  await sr.usageDaily({ days: 7 });
  assert.deepEqual(seen.query, { days: "7" });
  const d = await sr.usageDaily({ from: "2026-11-01", to: "2026-11-30" });
  assert.deepEqual(seen.query, { from: "2026-11-01", to: "2026-11-30" });
  assert.equal(d.days, 30);

  seen = capture({ days: 90, series: [], total_credits: 0 });
  await sr.usageStorage();
  assert.equal(seen.method + " " + seen.path, "GET /v1/usage/storage");
  assert.deepEqual(seen.query, {});
  const s = await sr.usageStorage(365);
  assert.deepEqual(seen.query, { days: "365" });
  assert.deepEqual(s.series, []);
});

test("listBatches sends the cursor and returns the next one", async () => {
  const seen = capture({
    batches: [{ batch_id: "b2", status: "completed" }],
    has_more: true,
    next_before_created: "2026-11-30T10:00:00.123456Z",
    next_before_id: "0b0e7a52-1111-4222-8333-444455556666",
  });
  const page = await sr.listBatches({ limit: 1 });
  assert.equal(seen.path, "/v1/batches");
  assert.deepEqual(seen.query, { limit: "1" });
  assert.equal(page.has_more, true);
  await sr.listBatches({ limit: 1, beforeCreated: page.next_before_created, beforeId: page.next_before_id });
  assert.deepEqual(seen.query, {
    limit: "1",
    before_created: "2026-11-30T10:00:00.123456Z",
    before_id: "0b0e7a52-1111-4222-8333-444455556666",
  });
});

test("batchStatuses posts batch_ids; an empty list resolves empty without a request", async () => {
  const ids = ["bb237a15-86a2-41d6-af78-a19d4b8f970b", "8c6d8f5d-c8cc-42d2-b04b-4ed45bcebe5e"];
  const seen = capture({ batches: [{ batch_id: ids[0], status: "processing", pending: 3 }] });
  const out = await sr.batchStatuses(ids);
  assert.equal(seen.method + " " + seen.path, "POST /v1/batches/statuses");
  assert.deepEqual(JSON.parse(seen.body), { batch_ids: ids });
  assert.equal(out.batches[0].pending, 3);
  // A retry can requeue nothing (batch_ids: []). Polling that result, as the
  // README shows, must not throw and must not send the 400-bound body.
  let calls = 0;
  globalThis.fetch = async () => { calls++; return new Response("{}"); };
  assert.deepEqual(await sr.batchStatuses([]), { batches: [] });
  assert.throws(() => sr.batchStatuses(undefined), SightRadarError);
  assert.equal(calls, 0);
});

test("listFailedBatchPhotos query, cursor and required reasonCode", async () => {
  const seen = capture({
    photos: [{ batch_id: "b1", collection_id: "c", external_id: "img-1", photo_index: 0, op: "index",
               image_url: "https://x/1.jpg", reason_code: "image_fetch_failed",
               created_at: "2026-11-30T10:00:00Z", failed_at: "2026-11-30T10:00:04Z" }],
    has_more: true,
    next_after_created: "2026-11-30T10:00:00Z",
    next_after_id: "0b0e7a52-1111-4222-8333-444455556666",
  });
  const page = await sr.listFailedBatchPhotos("image_fetch_failed");
  assert.equal(seen.method + " " + seen.path, "GET /v1/batches/failed");
  assert.deepEqual(seen.query, { reason_code: "image_fetch_failed" });
  assert.equal(page.photos[0].external_id, "img-1");
  await sr.listFailedBatchPhotos("image_fetch_failed", {
    createdAfter: "2026-11-01T00:00:00Z",
    createdBefore: "2026-12-01T00:00:00Z",
    limit: 1000,
    afterCreated: page.next_after_created,
    afterId: page.next_after_id,
  });
  assert.deepEqual(seen.query, {
    reason_code: "image_fetch_failed",
    created_after: "2026-11-01T00:00:00Z",
    created_before: "2026-12-01T00:00:00Z",
    limit: "1000",
    after_created: "2026-11-30T10:00:00Z",
    after_id: "0b0e7a52-1111-4222-8333-444455556666",
  });
  assert.equal("format" in seen.query, false); // JSON only
  assert.throws(() => sr.listFailedBatchPhotos(""), SightRadarError);
});

const PREVIEW_ID = "8c6d8f5d-c8cc-42d2-b04b-4ed45bcebe5e";

test("previewFailedBatchRequeue body, minimal and full", async () => {
  const seen = capture({
    preview_id: PREVIEW_ID, preview_expires_at: "2026-12-03T12:10:00Z",
    reason_code: "insufficient_credits", selected: 500, limit: 500, stagger_seconds: 1,
    execute: false, credits_per_photo: 62, estimated_credits: 31000,
    balance_credits: 5000000, has_estimated_balance: true,
  });
  const p = await sr.previewFailedBatchRequeue({ reasonCode: "insufficient_credits" });
  assert.equal(seen.method + " " + seen.path, "POST /v1/batches/failed/requeue");
  // The gateway rejects unknown fields, so the body must be exactly this.
  assert.deepEqual(JSON.parse(seen.body), { reason_code: "insufficient_credits", execute: false });
  assert.equal(p.preview_id, PREVIEW_ID);
  assert.equal(p.estimated_credits, 31000);
  await sr.previewFailedBatchRequeue({
    reasonCode: "retry_exhausted", limit: 200, createdAfter: "2026-11-01T00:00:00Z",
    createdBefore: "2026-12-01T00:00:00Z", staggerSeconds: 0,
  });
  assert.deepEqual(JSON.parse(seen.body), {
    reason_code: "retry_exhausted", execute: false, limit: 200,
    created_after: "2026-11-01T00:00:00Z", created_before: "2026-12-01T00:00:00Z",
    stagger_seconds: 0, // 0 is a real value and must be sent
  });
  assert.throws(() => sr.previewFailedBatchRequeue({}), SightRadarError);
});

test("executeFailedBatchRequeue sends only preview_id and execute", async () => {
  // The gateway answers 400 if the execute step carries any scope field.
  const seen = capture({
    preview_id: PREVIEW_ID, reason_code: "insufficient_credits", preview_selected: 500,
    requeued: 497, batch_ids: ["bb237a15-86a2-41d6-af78-a19d4b8f970b"], execute: true,
  });
  const r = await sr.executeFailedBatchRequeue(PREVIEW_ID);
  assert.equal(seen.method + " " + seen.path, "POST /v1/batches/failed/requeue");
  assert.deepEqual(JSON.parse(seen.body), { preview_id: PREVIEW_ID, execute: true });
  assert.equal("Idempotency-Key" in seen.headers, false);
  assert.equal(r.requeued, 497);
  assert.deepEqual(r.batch_ids, ["bb237a15-86a2-41d6-af78-a19d4b8f970b"]);
  let calls = 0;
  globalThis.fetch = async () => { calls++; return new Response("{}"); };
  assert.throws(() => sr.executeFailedBatchRequeue(""), SightRadarError);
  assert.equal(calls, 0);
});

test("webhook dead letters: list and replay (selected, all, none)", async () => {
  let seen = capture({ dead_letters: [{ delivery_id: "d1", webhook_endpoint_id: "we1", attempts: 8, last_status_code: 500 }] });
  const list = await sr.listWebhookDeadLetters();
  assert.equal(seen.method + " " + seen.path, "GET /v1/webhooks/dead-letters");
  assert.deepEqual(seen.query, {});
  assert.equal(list.dead_letters[0].delivery_id, "d1");
  await sr.listWebhookDeadLetters({ limit: 200 });
  assert.deepEqual(seen.query, { limit: "200" });

  seen = capture({ requeued: 2 });
  const r = await sr.replayWebhookDeadLetters(["d1", "d2"]);
  assert.equal(seen.method + " " + seen.path, "POST /v1/webhooks/dead-letters/replay");
  assert.deepEqual(JSON.parse(seen.body), { delivery_ids: ["d1", "d2"] });
  assert.equal(r.requeued, 2);
  // No argument: no delivery_ids key at all, which the gateway reads as "all".
  await sr.replayWebhookDeadLetters();
  assert.deepEqual(JSON.parse(seen.body), {});
  // An empty array is not "all": the key is sent and nothing is replayed.
  await sr.replayWebhookDeadLetters([]);
  assert.deepEqual(JSON.parse(seen.body), { delivery_ids: [] });
});

test("new paths percent-encode ids", async () => {
  const cid = "événement 😀/2026?x";
  const enc = encodeURIComponent(cid);
  for (const [fn, want] of [
    [() => sr.recreateCollection(cid), `/v1/collections/${enc}/recreate`],
    [() => sr.deleteSelfie(cid, "s/1"), `/v1/collections/${enc}/selfies/s%2F1`],
    [() => sr.deleteUserSelfies(cid, "u?1"), `/v1/collections/${enc}/users/u%3F1`],
  ]) {
    const seen = capture({});
    await fn();
    assert.equal(seen.path, want);
  }
});

test("new mutating calls are never retried; new reads are", async () => {
  // Only GETs and calls with an Idempotency-Key are retried. None of the new
  // POST/DELETE calls carries a key, so a 503 must surface after ONE attempt.
  const retrying = new SightRadar({ apiKey: "frs_test", maxRetries: 3 });
  let calls = 0;
  const always503 = async () => {
    calls++;
    return new Response(JSON.stringify({ error: "busy" }), { status: 503, headers: { "content-type": "application/json" } });
  };
  for (const fn of [
    () => retrying.recreateCollection("c"),
    () => retrying.deleteSelfie("c", "s1"),
    () => retrying.deleteUserSelfies("c", "u1"),
    () => retrying.batchStatuses(["bb237a15-86a2-41d6-af78-a19d4b8f970b"]),
    () => retrying.previewFailedBatchRequeue({ reasonCode: "internal_error" }),
    () => retrying.executeFailedBatchRequeue(PREVIEW_ID),
    () => retrying.replayWebhookDeadLetters(["d1"]),
  ]) {
    calls = 0;
    globalThis.fetch = always503;
    await assert.rejects(fn, SightRadarError);
    assert.equal(calls, 1);
  }
  for (const fn of [
    () => retrying.usageDaily({ days: 7 }),
    () => retrying.usageStorage(),
    () => retrying.listBatches({ beforeCreated: "2026-11-30T10:00:00Z", beforeId: "b1" }),
    () => retrying.listFailedBatchPhotos("image_fetch_failed"),
    () => retrying.listWebhookDeadLetters(),
    () => retrying.describeCollection("c", { verify: true }),
  ]) {
    calls = 0;
    globalThis.fetch = async () => {
      calls++;
      if (calls === 1) return new Response("{}", { status: 503, headers: { "retry-after": "0" } });
      return new Response("{}", { status: 200, headers: { "content-type": "application/json" } });
    };
    await fn();
    assert.equal(calls, 2);
  }
});

test("errors keep the gateway's error_code and docs_url", async () => {
  capture({
    error: "insufficient credits",
    error_code: "insufficient_credits",
    error_detail: {
      code: "insufficient_credits",
      message: "insufficient credits",
      docs_url: "https://sightradar.com/docs/errors#insufficient_credits",
    },
  }, 402);
  const err = await sr.wallet().catch((e) => e);
  assert.ok(err instanceof InsufficientCreditsError);
  assert.equal(err.message, "insufficient credits");
  assert.equal(err.statusCode, 402);
  assert.equal(err.errorCode, "insufficient_credits");
  assert.equal(err.docsUrl, "https://sightradar.com/docs/errors#insufficient_credits");
});

test("error code falls back to error_detail.code, then top-level code", async () => {
  capture({ error: "x", error_detail: { code: "engine_unavailable" } }, 502);
  let err = await sr.wallet().catch((e) => e);
  assert.equal(err.errorCode, "engine_unavailable");
  assert.equal(err.docsUrl, undefined);

  capture({ error: "collection has photos", code: "confirmation_required" }, 409);
  err = await sr.deleteCollection("c").catch((e) => e);
  assert.ok(err instanceof SightRadarError);
  assert.equal(err.statusCode, 409);
  assert.equal(err.errorCode, "confirmation_required");

  // error_code wins over the others when they disagree.
  capture({ error: "x", error_code: "a", error_detail: { code: "b" }, code: "c" }, 400);
  err = await sr.wallet().catch((e) => e);
  assert.equal(err.errorCode, "a");
});

test("errors without a code leave errorCode undefined", async () => {
  capture({ error: "invalid api key" }, 401);
  let err = await sr.wallet().catch((e) => e);
  assert.ok(err instanceof AuthenticationError);
  assert.equal(err.message, "invalid api key");
  assert.equal(err.errorCode, undefined);
  assert.equal(err.docsUrl, undefined);

  globalThis.fetch = async () => new Response("<html>bad gateway</html>", { status: 502 });
  err = await sr.wallet().catch((e) => e);
  assert.equal(err.statusCode, 502);
  assert.equal(err.message, "<html>bad gateway</html>");
  assert.equal(err.errorCode, undefined);
});

test("restorePhoto returns found and restored_faces on success", async () => {
  const seen = capture({ restored: true, collection_id: "c", photo_id: "p1", found: true, restored_faces: 3 });
  const r = await sr.restorePhoto("c", "p1");
  assert.equal(seen.method + " " + seen.path, "POST /v1/collections/c/photos/p1/restore");
  assert.equal(r.restored, true);
  assert.equal(r.found, true);
  assert.equal(r.restored_faces, 3);
});

test("restorePhoto with nothing to restore rejects with NotFoundError photo_not_found", async () => {
  capture({
    error: "nothing to restore for this photo",
    error_code: "photo_not_found",
    error_detail: {
      code: "photo_not_found",
      message: "nothing to restore for this photo",
      docs_url: "https://sightradar.com/docs/errors#photo_not_found",
    },
    found: false,
    collection_id: "c",
    photo_id: "p1",
  }, 404);
  const err = await sr.restorePhoto("c", "p1").catch((e) => e);
  assert.ok(err instanceof NotFoundError);
  assert.equal(err.statusCode, 404);
  assert.equal(err.errorCode, "photo_not_found");
  assert.equal(err.docsUrl, "https://sightradar.com/docs/errors#photo_not_found");

  // A missing collection is also a 404, told apart by the code.
  capture({ error: "collection not found" }, 404);
  const missing = await sr.restorePhoto("c", "p1").catch((e) => e);
  assert.ok(missing instanceof NotFoundError);
  assert.equal(missing.message, "collection not found");
  assert.notEqual(missing.errorCode, "photo_not_found");
});
