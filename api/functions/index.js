const { onRequest } = require("firebase-functions/v2/https");
const logger = require("firebase-functions/logger");
const cors = require("cors");
const { createRegistry, sendRegistry } = require("./registry");

const corsFunc = cors({ origin: true });

const REPO = "chase-manning/open-dog-registry";
const DATA_URL = `https://raw.githubusercontent.com/${REPO}/main/data/v1.json`;

const getRegistry = createRegistry({
  url: DATA_URL,
  onError: (error) => logger.error(error),
});

exports.v1 = onRequest(async (request, response) => {
  corsFunc(request, response, async () => {
    try {
      await sendRegistry(request, response, getRegistry);
    } catch (error) {
      logger.error(error);
      response.set("Cache-Control", "no-store");
      response.status(500).send({ status: "error", error });
    }
  });
});
