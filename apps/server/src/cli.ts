import { Redacted } from "effect";
import { defaultAdminTokenPath, writeSecureFile } from "./file-io.ts";
import { startCollabServer } from "./server.ts";

const host = process.env.HOST ?? "127.0.0.1";

const port = Number.parseInt(process.env.PORT ?? "4176", 10);

const dbPath = process.env.DB_PATH ?? "./draftroom-collab.sqlite";

const allowedOrigins = process.env.ALLOWED_ORIGINS?.split(",")
  .map((item) => item.trim())
  .filter((item) => item.length > 0);

const rawAdminToken = process.env.ADMIN_TOKEN?.trim();

const publicUrl = process.env.PUBLIC_URL?.trim();

const trustProxy = process.env.TRUST_PROXY === "1" || process.env.TRUST_PROXY === "true";

const allowLoopbackCreate = process.env.ALLOW_LOOPBACK_CREATE === "1";

const mailSinkDir = process.env.MAIL_SINK_DIR?.trim();

const server = await startCollabServer({
  host,
  port: Number.isNaN(port) ? 4176 : port,
  dbPath,
  allowLoopbackCreate,
  trustProxy,
  ...(publicUrl !== undefined && publicUrl.length > 0 && { publicUrl }),
  ...(rawAdminToken !== undefined &&
    rawAdminToken.length > 0 && {
      adminToken: Redacted.make(rawAdminToken),
    }),
  ...(mailSinkDir !== undefined && mailSinkDir.length > 0 && { mailSinkDir }),
  ...(allowedOrigins !== undefined && allowedOrigins.length > 0 && { allowedOrigins }),
});

if (server.adminToken !== null && rawAdminToken === undefined) {
  const configuredTokenPath = process.env.ADMIN_TOKEN_PATH?.trim();

  const tokenPath =
    configuredTokenPath !== undefined && configuredTokenPath.length > 0
      ? configuredTokenPath
      : defaultAdminTokenPath(dbPath);

  await writeSecureFile(tokenPath, Redacted.value(server.adminToken) + "\n");
  console.info("Server admin credential generated and saved to " + tokenPath + " (mode 0600)");
}

console.info(
  "Draftroom collaboration server listening on " +
    server.url +
    " (ws: " +
    server.wsUrl +
    ", public: " +
    server.publicUrl +
    ", mail sink: " +
    server.mailSinkDir +
    ")",
);

function shutdown(): void {
  void server.close().finally(() => {
    process.exit(0);
  });
}

process.on("SIGINT", shutdown);

process.on("SIGTERM", shutdown);
