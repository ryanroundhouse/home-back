const pino = require("pino");

function createLogger(level = "info") {
  return pino({
    level,
    base: undefined,
    timestamp: pino.stdTimeFunctions.epochTime
  });
}

module.exports = { createLogger };
