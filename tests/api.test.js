const zlib = require("zlib");
const {
  createRegistry,
  sendRegistry,
  FRESH_MS,
} = require("../api/functions/registry");

const DATA = [{ id: "beagle" }];
const ok = (data) => ({ ok: true, json: async () => data });

const setup = (responses) => {
  let time = 0;
  const errors = [];
  const fetch = jest.fn(async () => {
    const next = responses.length > 1 ? responses.shift() : responses[0];
    if (next instanceof Error) throw next;
    return next;
  });
  const get = createRegistry({
    url: "https://example.test",
    fetch,
    now: () => time,
    onError: (e) => errors.push(e),
  });
  return { get, fetch, errors, wait: (ms) => (time += ms) };
};

const read = (bodies) => JSON.parse(bodies.identity.toString());

test("the response keeps its shape in every encoding", async () => {
  const { get } = setup([ok(DATA)]);
  const bodies = await get();
  const expected = JSON.stringify({ status: "success", data: DATA });
  expect(bodies.identity.toString()).toBe(expected);
  expect(zlib.gunzipSync(bodies.gzip).toString()).toBe(expected);
  expect(zlib.brotliDecompressSync(bodies.br).toString()).toBe(expected);
});

test("requests share one copy until it is a minute old", async () => {
  const { get, fetch, wait } = setup([ok(DATA), ok([{ id: "pug" }])]);
  await Promise.all([get(), get(), get()]);
  expect(fetch).toHaveBeenCalledTimes(1);
  wait(FRESH_MS - 1);
  await get();
  expect(fetch).toHaveBeenCalledTimes(1);
  wait(1);
  expect(read(await get()).data[0].id).toBe("pug");
  expect(fetch).toHaveBeenCalledTimes(2);
});

test.each([
  ["a failed request", new Error("offline")],
  ["an error status", { ok: false, status: 503, json: async () => DATA }],
  ["something that is not a list", ok({ message: "nope" })],
  ["an empty list", ok([])],
])("%s serves the last good copy, or fails without one", async (_, bad) => {
  const later = setup([ok(DATA), bad]);
  await later.get();
  later.wait(FRESH_MS);
  expect(read(await later.get()).data).toEqual(DATA);
  expect(later.errors).toHaveLength(1);

  const first = setup([bad, ok(DATA)]);
  await expect(first.get()).rejects.toThrow();
  expect(read(await first.get()).data).toEqual(DATA);
});

test.each([
  ["br", "br"],
  ["gzip", "gzip"],
  ["identity", undefined],
])("sends %s when that is what the caller accepts", async (encoding, header) => {
  const { get } = setup([ok(DATA)]);
  const headers = {};
  const response = {
    vary: (v) => (headers.Vary = v),
    set: (k, v) => (headers[k] = v),
    status: jest.fn(() => response),
    send: jest.fn(),
  };
  await sendRegistry({ acceptsEncodings: () => encoding }, response, get);
  expect(headers["Content-Encoding"]).toBe(header);
  expect(headers.Vary).toBe("Accept-Encoding");
  expect(response.status).toHaveBeenCalledWith(200);
  expect(response.send).toHaveBeenCalledWith((await get())[encoding]);
});
