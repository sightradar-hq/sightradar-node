// Transport, retries, idempotency keys, error fields and default ids (1.2.1).
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { SightRadar, SightRadarError } from "../dist/index.js";

// A fresh Response per call (a cloned body is a tee, whose cancel never settles alone).
const json = (payload, status = 200, headers = {}) => () =>
  new Response(JSON.stringify(payload), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });

// Each fetch call takes the next outcome: an Error to throw, or a function
// (url, init) => Response | Promise<Response>.
function script(...outcomes) {
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url, init });
    const out = outcomes[Math.min(calls.length - 1, outcomes.length - 1)];
    if (out instanceof Error) throw out;
    return out(url, init);
  };
  return calls;
}

const sha32 = (bytes) => createHash("sha256").update(Buffer.from(bytes)).digest("hex").slice(0, 32);

test("timeout covers the body read, maps to SightRadarError, and a GET is retried", async () => {
  // A response whose headers arrive at once but whose body never ends.
  const stalled = (url, init) =>
    new Response(
      new ReadableStream({
        start(controller) {
          init.signal.addEventListener("abort", () =>
            controller.error(new DOMException("aborted", "AbortError")),
          );
        },
      }),
      { status: 200 },
    );
  const calls = script(stalled, json({ balance_credits: 5 }));
  const sr = new SightRadar({ apiKey: "frs_test", timeoutMs: 50, maxRetries: 1 });
  const w = await sr.wallet();
  assert.equal(w.balance_credits, 5);
  assert.equal(calls.length, 2);

  script(stalled);
  const once = new SightRadar({ apiKey: "frs_test", timeoutMs: 50 });
  await assert.rejects(once.wallet(), (e) => {
    assert.ok(e instanceof SightRadarError);
    assert.equal(e.statusCode, undefined);
    assert.match(e.message, /timed out/);
    return true;
  });
});

test("keyed multipart upload is retried and resends the file", async () => {
  const bodies = [];
  const calls = script(
    async (url, init) => {
      bodies.push(await new Response(init.body).arrayBuffer());
      return json({ error: "busy" }, 503, { "retry-after": "0" })();
    },
    async (url, init) => {
      bodies.push(await new Response(init.body).arrayBuffer());
      return json({ collection_id: "c", indexed: 1 })();
    },
  );
  const sr = new SightRadar({ apiKey: "frs_test", maxRetries: 2 });
  const file = new Uint8Array([0xff, 0xd8, 1, 2, 3]);
  await sr.index("c", { file, filename: "a.jpg", idempotencyKey: "k-1" });
  assert.equal(calls.length, 2);
  assert.equal(calls[1].init.headers["Idempotency-Key"], "k-1");
  for (const b of bodies) assert.ok(Buffer.from(b).includes(Buffer.from(file)));
});

test("a blank idempotency key sends no header and turns on no retries", async () => {
  for (const blank of ["", "   "]) {
    const calls = script(json({ error: "busy" }, 503));
    const sr = new SightRadar({ apiKey: "frs_test", maxRetries: 3 });
    await assert.rejects(
      sr.index("c", { url: "https://x/a.jpg", photoId: "p1", idempotencyKey: blank }),
      SightRadarError,
    );
    assert.equal(calls.length, 1);
    assert.equal("Idempotency-Key" in calls[0].init.headers, false);
  }
  const calls = script(json({}));
  await new SightRadar({ apiKey: "frs_test" }).index("c", {
    url: "https://x/a.jpg",
    photoId: "p1",
    idempotencyKey: "  k-2 ",
  });
  assert.equal(calls[0].init.headers["Idempotency-Key"], "k-2");
});

test("504 is retried for a GET", async () => {
  const calls = script(json({ error: "engine timeout" }, 504), json({ balance_credits: 1 }));
  await new SightRadar({ apiKey: "frs_test", maxRetries: 1 }).wallet();
  assert.equal(calls.length, 2);
});

test("search and detect forward the idempotency key", async () => {
  const sr = new SightRadar({ apiKey: "frs_test" });
  let calls = script(json({ matches: [] }));
  await sr.search("c", { url: "https://x/s.jpg", idempotencyKey: "s-1" });
  assert.equal(calls[0].init.headers["Idempotency-Key"], "s-1");
  calls = script(json({ faces: [] }));
  await sr.detect({ url: "https://x/s.jpg", idempotencyKey: "d-1" });
  assert.equal(calls[0].init.headers["Idempotency-Key"], "d-1");
});

test("errors carry code, retryAfter and body", async () => {
  const payload = { error: "photo is being indexed", error_code: "index_in_progress" };
  script(json(payload, 409, { "retry-after": "2" }));
  const sr = new SightRadar({ apiKey: "frs_test" });
  await assert.rejects(sr.index("c", { url: "https://x/a.jpg", photoId: "p1" }), (e) => {
    assert.equal(e.statusCode, 409);
    assert.equal(e.code, "index_in_progress");
    assert.equal(e.retryAfter, 2);
    assert.deepEqual(e.body, payload);
    assert.equal(e.message, "photo is being indexed");
    return true;
  });
  script(json({ detail: "bad field", error_detail: { code: "invalid_request" } }, 422));
  await assert.rejects(sr.wallet(), (e) => {
    assert.equal(e.code, "invalid_request");
    assert.equal(e.message, "bad field");
    return true;
  });
});

test("errors fall back to a top-level code and carry docsUrl", async () => {
  const sr = new SightRadar({ apiKey: "frs_test" });
  script(json({ error: "collection is not writable", code: "collection_not_writable" }, 409));
  await assert.rejects(sr.index("c", { url: "https://x/a.jpg", photoId: "p1" }), (e) => {
    assert.equal(e.code, "collection_not_writable");
    assert.equal(e.docsUrl, undefined);
    return true;
  });
  script(
    json(
      {
        error: "no photo to restore",
        error_code: "",
        error_detail: { code: "photo_not_found", docs_url: "https://sightradar.com/docs/errors#photo_not_found" },
      },
      404,
    ),
  );
  await assert.rejects(sr.restorePhoto("c", "p1"), (e) => {
    assert.equal(e.name, "NotFoundError");
    assert.equal(e.code, "photo_not_found");
    assert.equal(e.docsUrl, "https://sightradar.com/docs/errors#photo_not_found");
    return true;
  });
});

test("file index sends the engine's content id unless photoId is given", async () => {
  const sr = new SightRadar({ apiKey: "frs_test" });
  const file = new Uint8Array([0xff, 0xd8, 9, 9]);
  let calls = script(json({}));
  await sr.index("c", { file });
  assert.equal(calls[0].init.body.get("photoId"), sha32(file));

  calls = script(json({}));
  await sr.index("c", { file: new Blob([file], { type: "image/jpeg" }) });
  assert.equal(calls[0].init.body.get("photoId"), sha32(file));
  assert.equal(calls[0].init.body.get("file").type, "image/jpeg");

  calls = script(json({}));
  await sr.index("c", { file, photoId: "mine" });
  assert.equal(calls[0].init.body.get("photoId"), "mine");
});

test("new ids with a slash are refused before any request", () => {
  const calls = script(json({}));
  const sr = new SightRadar({ apiKey: "frs_test" });
  assert.throws(() => sr.index("c", { url: "https://x/a.jpg", photoId: "album/1.jpg" }), /must not contain '\/'/);
  assert.throws(() => sr.registerSelfie("c", { userId: "u/1", url: "https://x/a.jpg" }), SightRadarError);
  assert.throws(
    () => sr.registerSelfie("c", { userId: "u1", selfieId: "s/1", file: new Uint8Array([1]) }),
    SightRadarError,
  );
  assert.equal(calls.length, 0);
});
