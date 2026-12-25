import { startCollabServer } from "./server.ts";

const host = process.env.HOST ?? "127.0.0.1";

const port = Number.parseInt(process.env.PORT ?? "4176", 10);

const dbPath = process.env.DB_PATH ?? "./draftroom-collab.sqlite";

const allowedOrigins = process.env.ALLOWED_ORIGINS?.split(",")
  .map((item) => item.trim())
  .filter((item) => item.length > 0);

const server = await startCollabServer({
  host,
  port: Number.isNaN(port) ? 4176 : port,
  dbPath,
  ...(allowedOrigins !== undefined && allowedOrigins.length > 0 && { allowedOrigins }),
});

console.info(
  "Draftroom collaboration server listening on " + server.url + " (ws: " + server.wsUrl + ")",
);

function shutdown(): void {
  void server.close().finally(() => {
    process.exit(0);
  });
}

process.on("SIGINT", shutdown);

process.on("SIGTERM", shutdown);
