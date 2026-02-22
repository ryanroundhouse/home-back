require("dotenv").config();

const { loadConfig } = require("./config");
const { ChatServer } = require("./chat-server");

async function main() {
  const config = loadConfig(process.env);
  const server = new ChatServer(config);

  const shutdown = async (signal) => {
    try {
      server.logger.info({ event: "shutdown", signal });
      await server.stop();
      process.exit(0);
    } catch (err) {
      server.logger.error({ event: "shutdown_error", signal, err: err.message });
      process.exit(1);
    }
  };

  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));

  await server.start();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
