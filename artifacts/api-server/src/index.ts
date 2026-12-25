import app from "./app";
import { logger } from "./lib/logger";
import { warmCity } from "./lib/live-feeds";

const rawPort = process.env["PORT"];

if (!rawPort) {
  throw new Error(
    "PORT environment variable is required but was not provided.",
  );
}

const port = Number(rawPort);

if (Number.isNaN(port) || port <= 0) {
  throw new Error(`Invalid PORT value: "${rawPort}"`);
}

app.listen(port, (err) => {
  if (err) {
    logger.error({ err }, "Error listening on port");
    process.exit(1);
  }

  logger.info({ port }, "Server listening");

  // One at a time, so the large timetable files are not unpacked together.
  void (async () => {
    for (const city of ["andhra", "telangana"]) {
      await warmCity(city).catch((err) => logger.warn({ err, city }, "Warm-up failed"));
    }
  })();
});
