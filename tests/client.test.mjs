// Wire-format tests against the built package (dist/). Run via `npm test`.
// These assert the exact JSON keys / query strings the gateway and engine read,
// because 1.0.x sent `id` instead of `pointId` and never sent `userId`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { SightRadar, SightRadarError, verifyWebhookSignature } from "../dist/index.js";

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
