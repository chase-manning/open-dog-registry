const { promisify } = require("util");
const zlib = require("zlib");

const gzip = promisify(zlib.gzip);
const brotli = promisify(zlib.brotliCompress);

// How long an instance reuses its copy before checking GitHub again.
const FRESH_MS = 60 * 1000;
const FETCH_TIMEOUT_MS = 10 * 1000;

const build = async (data) => {
  const identity = Buffer.from(JSON.stringify({ status: "success", data }));
  const [gz, br] = await Promise.all([
    gzip(identity, { level: 9 }),
    brotli(identity, {
      params: {
        [zlib.constants.BROTLI_PARAM_QUALITY]: 9,
        [zlib.constants.BROTLI_PARAM_SIZE_HINT]: identity.length,
      },
    }),
  ]);
  return { identity, gzip: gz, br };
};

/**
 * Loads the registry and keeps the last good copy, so a failed or broken
 * response from GitHub never reaches people using the API.
 */
const createRegistry = ({
  url,
  fetch: fetchImpl = fetch,
  now = Date.now,
  onError = () => {},
}) => {
  let copy = null;
  let checkedAt = -Infinity;
  let pending = null;

  const load = async () => {
    const res = await fetchImpl(url, {
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`GitHub answered ${res.status}`);
    const data = await res.json();
    if (!Array.isArray(data) || data.length === 0)
      throw new Error("The registry data is not a list of breeds");
    return build(data);
  };

  const refresh = async () => {
    try {
      copy = await load();
    } catch (error) {
      if (!copy) throw error;
      onError(error);
    }
    checkedAt = now();
  };

  return async () => {
    if (!copy || now() - checkedAt >= FRESH_MS) {
      pending = pending || refresh().finally(() => (pending = null));
      await pending;
    }
    return copy;
  };
};

const sendRegistry = async (request, response, getRegistry) => {
  const bodies = await getRegistry();
  const encoding =
    request.acceptsEncodings(["br", "gzip", "identity"]) || "identity";
  response.vary("Accept-Encoding");
  response.set("Content-Type", "application/json; charset=utf-8");
  response.set(
    "Cache-Control",
    "public, max-age=120, stale-while-revalidate=600"
  );
  if (encoding !== "identity") response.set("Content-Encoding", encoding);
  response.status(200).send(bodies[encoding]);
};

module.exports = { createRegistry, sendRegistry, FRESH_MS };
