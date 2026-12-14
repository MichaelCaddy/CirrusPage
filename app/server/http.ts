import { timingSafeEqual } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { APIGatewayProxyEventV2, APIGatewayProxyStructuredResultV2 as Result } from "aws-lambda";
import { handleApi } from "./api";
import { LOGO_DATA_URI } from "../shared/logo";
import { env } from "./aws";
import type { Presign } from "./media";
import { HttpError } from "./validate";

const API_PREFIX = "/admin/api";
const ASSET_PREFIX = "/admin/assets/";

const json = (statusCode: number, body: unknown): Result => ({
  statusCode,
  headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  body: JSON.stringify(body),
});

// ---------- static client ----------
const SECURITY_HEADERS = {
  // Inline styles are needed because the preview iframe inherits this policy and published
  // pages carry their CSS inline. Uploads post directly to S3, hence the amazonaws.com host.
  "Content-Security-Policy":
    "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' https: data:; " +
    "connect-src 'self' https://*.amazonaws.com; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "same-origin",
};

const CONTENT_TYPES: Record<string, string> = {
  js: "text/javascript; charset=utf-8",
  css: "text/css; charset=utf-8",
};

const publicDir = () =>
  process.env.PUBLIC_DIR ?? join(dirname(fileURLToPath(import.meta.url)), "public");

function shell(): Result {
  const manifest = JSON.parse(readFileSync(join(publicDir(), "manifest.json"), "utf8"));
  return {
    statusCode: 200,
    headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-cache", ...SECURITY_HEADERS },
    body: `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex">
<title>CirrusPage Admin</title>
<link rel="icon" type="image/svg+xml" href="${LOGO_DATA_URI}">
<link rel="stylesheet" href="${ASSET_PREFIX}${manifest.css}">
</head>
<body>
<div id="root"></div>
<script type="module" src="${ASSET_PREFIX}${manifest.js}"></script>
</body>
</html>`,
  };
}

function asset(path: string): Result {
  const name = basename(path); // no directory traversal
  const ext = name.split(".").pop() ?? "";
  const file = join(publicDir(), name);
  if (!CONTENT_TYPES[ext] || !existsSync(file)) return json(404, { error: "Not found" });
  return {
    statusCode: 200,
    headers: {
      "Content-Type": CONTENT_TYPES[ext],
      "Content-Encoding": "gzip",
      // File names contain a content hash, so browsers never need to ask Lambda twice.
      "Cache-Control": "public, max-age=31536000, immutable",
    },
    isBase64Encoded: true,
    body: readFileSync(file).toString("base64"),
  };
}

// ---------- CloudFront ----------
// CloudFront adds a secret header to every request it sends to API Gateway, and its viewer-request
// function puts the visitor's IP in another (template.yaml). When a secret is configured,
// requests without it are refused, so the admin can only be reached through CloudFront and the
// IP header can be trusted. Without this, every sign-in would appear to come from a CloudFront
// server, and people sharing one would also share the per-IP sign-in limit.
const ORIGIN_HEADER = "x-origin-verify";
const VIEWER_IP_HEADER = "x-viewer-ip";

const fromCloudFront = (event: APIGatewayProxyEventV2) => {
  const given = Buffer.from(event.headers?.[ORIGIN_HEADER] ?? "");
  const expected = Buffer.from(env.originSecret);
  return given.length === expected.length && timingSafeEqual(given, expected);
};

// ---------- entry point ----------
export const createHandler =
  (presign: Presign) =>
  async (event: APIGatewayProxyEventV2): Promise<Result> => {
    const path = event.rawPath;
    const method = event.requestContext.http.method;
    const behindCloudFront = Boolean(env.originSecret);

    if (behindCloudFront && !fromCloudFront(event)) return json(403, { error: "Forbidden" });

    if (path.startsWith(ASSET_PREFIX)) return asset(path);

    if (path === API_PREFIX || path.startsWith(`${API_PREFIX}/`)) {
      try {
        let body: unknown = {};
        if (event.body) {
          const text = event.isBase64Encoded ? Buffer.from(event.body, "base64").toString() : event.body;
          try {
            body = JSON.parse(text);
          } catch {
            throw new HttpError(400, "Invalid request");
          }
        }
        const { status, body: out } = await handleApi(
          {
            method,
            parts: path.slice(API_PREFIX.length).split("/").filter(Boolean).map(decodeURIComponent),
            authorization: event.headers.authorization ?? "",
            sourceIp: behindCloudFront
              ? event.headers?.[VIEWER_IP_HEADER]
              : event.requestContext.http.sourceIp,
            body: body ?? {},
          },
          presign
        );
        return json(status, out);
      } catch (err) {
        if (err instanceof HttpError) return json(err.status, { error: err.message });
        console.error(err);
        return json(500, { error: "Something went wrong" });
      }
    }

    if (method === "GET") return shell();
    return json(404, { error: "Not found" });
  };
