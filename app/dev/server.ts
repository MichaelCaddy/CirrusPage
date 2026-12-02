// Local development server: runs the real Lambda handler and a rebuilding client against
// in-memory fakes, so no AWS account is needed. Data is lost when the process stops.
import { addUser, objects, resetContent } from "./fakes";
import { createServer } from "node:http";
import * as esbuild from "esbuild";
import type { APIGatewayProxyEventV2 } from "aws-lambda";
import { clientOptions, DEV_PUBLIC_DIR } from "../build";
import { hashPassword } from "../server/auth";
import { createHandler } from "../server/http";

const PORT = Number(process.env.PORT ?? 5174);
// Like CloudFront, serves the published site at / and the admin at /admin from one origin.
const ORIGIN = `http://localhost:${PORT}`;
const EMAIL = "admin@example.com";
const PASSWORD = "local-dev-password";

// Mirrors the CloudFront response headers policy in template.yaml (keep the two in sync), so a
// rendering change that the live CSP would block also breaks visibly during development.
const PUBLISHED_SITE_HEADERS = {
  "Content-Security-Policy":
    "default-src 'none'; img-src 'self' https:; style-src 'unsafe-inline'; " +
    "base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "strict-origin-when-cross-origin",
};

process.env.PUBLIC_DIR = DEV_PUBLIC_DIR;
addUser(EMAIL, await hashPassword(PASSWORD));

const ctx = await esbuild.context(clientOptions(true));
await ctx.rebuild();
await ctx.watch();

// Stands in for S3's presigned POST endpoint.
const handler = createHandler(async (key, headers) => ({
  url: `${ORIGIN}/__dev/upload`,
  fields: { key, ...headers },
}));

createServer(async (req, res) => {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  const raw = Buffer.concat(chunks);
  const url = new URL(req.url ?? "/", ORIGIN);

  if (url.pathname === "/__dev/upload" && req.method === "POST") {
    const form = await new Response(raw, { headers: { "content-type": req.headers["content-type"]! } }).formData();
    const file = form.get("file") as File;
    objects.set(String(form.get("key")), {
      body: Buffer.from(await file.arrayBuffer()),
      contentType: String(form.get("Content-Type")),
      contentDisposition: form.get("Content-Disposition")?.toString(),
      lastModified: new Date(),
    });
    res.writeHead(204).end();
    return;
  }

  // Lets the browser tests start each test from an empty website. Users are kept.
  if (url.pathname === "/__dev/reset" && req.method === "POST") {
    resetContent();
    res.writeHead(204).end();
    return;
  }

  // Everything outside /admin is the published site, resolved the way the CloudFront function does.
  if (url.pathname !== "/admin" && !url.pathname.startsWith("/admin/")) {
    let key = url.pathname.slice(1);
    if (key === "" || key.endsWith("/")) key += "index.html";
    else if (!key.includes(".")) key += "/index.html";
    const object = objects.get(key);
    // Until the website is set up there is nothing to show, so send people to the admin instead.
    if (!object && url.pathname === "/") return void res.writeHead(302, { Location: "/admin" }).end();
    if (!object) return void res.writeHead(404).end("Not found");
    res
      .writeHead(200, {
        "Content-Type": object.contentType ?? "application/octet-stream",
        ...(object.contentDisposition ? { "Content-Disposition": object.contentDisposition } : {}),
        ...PUBLISHED_SITE_HEADERS,
      })
      .end(object.body);
    return;
  }

  const result = await handler({
    rawPath: url.pathname,
    headers: { authorization: req.headers.authorization },
    body: raw.length ? raw.toString() : undefined,
    isBase64Encoded: false,
    requestContext: { http: { method: req.method, sourceIp: req.socket.remoteAddress } },
  } as unknown as APIGatewayProxyEventV2);

  res.writeHead(result.statusCode ?? 200, result.headers as Record<string, string>);
  res.end(result.isBase64Encoded ? Buffer.from(result.body ?? "", "base64") : result.body);
}).listen(PORT, () => {
  console.log(`\nLambdaHost editor: ${ORIGIN}/admin`);
  console.log(`Sign in with ${EMAIL} / ${PASSWORD}\n`);
});
