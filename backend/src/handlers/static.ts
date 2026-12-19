// Serves the web app (and scenario results) from the private S3 bucket through API Gateway.
// Used as the HTTPS front door when CloudFront is not available on the account; same origin as /api.
import { gzipSync } from "node:zlib";
import { S3Client, GetObjectCommand, HeadObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import type { APIGatewayProxyEventV2, APIGatewayProxyStructuredResultV2 } from "aws-lambda";

const s3 = new S3Client({});
const BUCKET = process.env.SITE_BUCKET!;

const TYPES: Record<string, string> = {
  html: "text/html; charset=utf-8", js: "text/javascript; charset=utf-8", mjs: "text/javascript; charset=utf-8",
  css: "text/css; charset=utf-8", json: "application/json; charset=utf-8", webmanifest: "application/manifest+json",
  svg: "image/svg+xml", png: "image/png", ico: "image/x-icon", webp: "image/webp", jpg: "image/jpeg",
  txt: "text/plain; charset=utf-8", map: "application/json", woff2: "font/woff2",
  mp4: "video/mp4", webm: "video/webm", onnx: "application/octet-stream", wasm: "application/wasm",
};
const GZ = new Map<string, Buffer>(); // warm-container cache of compressed files
const TEXT = /^(text\/|application\/(json|manifest\+json)|image\/svg)/;

// Cross-origin isolation (multi-threaded WASM for the on-device detector). All cross-origin fetches use CORS.
const ISOLATION = { "cross-origin-opener-policy": "same-origin", "cross-origin-embedder-policy": "require-corp" };

function cacheFor(key: string): string {
  if (key.startsWith("assets/")) return "public, max-age=31536000, immutable"; // hashed file names
  if (key.startsWith("results/")) return "public, max-age=60";
  if (key.startsWith("models/") || key.startsWith("samples/")) return "public, max-age=86400";
  return "no-cache"; // index.html, config.json, sw.js, manifest
}

async function get(key: string) {
  try {
    const o = await s3.send(new GetObjectCommand({ Bucket: BUCKET, Key: key }));
    return { bytes: Buffer.from(await o.Body!.transformToByteArray()), etag: o.ETag };
  } catch (e: any) {
    if (e?.name === "NoSuchKey" || e?.name === "AccessDenied" || e?.$metadata?.httpStatusCode === 404 || e?.$metadata?.httpStatusCode === 403) return null;
    throw e;
  }
}

export const handler = async (event: APIGatewayProxyEventV2): Promise<APIGatewayProxyStructuredResultV2> => {
  const method = event.requestContext.http.method;
  if (method !== "GET" && method !== "HEAD") return { statusCode: 405, body: "Method not allowed" };

  let key = decodeURIComponent(event.rawPath || "/").replace(/^\/+/, "");
  if (key.includes("..")) return { statusCode: 400, body: "Bad path" };
  if (key === "" || key.endsWith("/")) key += "index.html";

  // Lambda responses are capped at 6 MB: large files (the ONNX detection models) get a short-lived signed S3 link.
  if (/^(models|samples)\//.test(key)) {
    const head = await s3.send(new HeadObjectCommand({ Bucket: BUCKET, Key: key })).catch(() => null);
    if (head && (head.ContentLength ?? 0) > 4_500_000) {
      const url = await getSignedUrl(s3, new GetObjectCommand({ Bucket: BUCKET, Key: key }), { expiresIn: 3600 });
      return { statusCode: 302, headers: { location: url, "cache-control": "private, max-age=600" } };
    }
  }

  let file = await get(key);
  // SPA fallback: extension-less paths (/drive, /ops, ...) render the app shell.
  if (!file && !/\.[a-z0-9]+$/i.test(key)) { key = "index.html"; file = await get(key); }
  if (!file) return { statusCode: 404, headers: { "content-type": "text/plain" }, body: "Not found" };

  if (file.etag && event.headers?.["if-none-match"] === file.etag) return { statusCode: 304, headers: { etag: file.etag } };

  const ext = key.split(".").pop()!.toLowerCase();
  const type = TYPES[ext] ?? "application/octet-stream";
  const text = TEXT.test(type);
  // API Gateway does not compress, so gzip text here (the JS bundle drops from ~1.8 MB to ~0.5 MB).
  const gzip = text && file.bytes.length > 1024 && /\bgzip\b/.test(event.headers?.["accept-encoding"] ?? "");
  if (gzip) {
    const cacheKey = `${key}|${file.etag}`;
    let z = GZ.get(cacheKey);
    if (!z) { z = gzipSync(file.bytes, { level: 6 }); GZ.set(cacheKey, z); }
    return {
      statusCode: 200,
      headers: { ...ISOLATION, "content-type": type, "content-encoding": "gzip", vary: "accept-encoding", "cache-control": cacheFor(key), ...(file.etag ? { etag: file.etag } : {}), "x-content-type-options": "nosniff", "referrer-policy": "strict-origin-when-cross-origin" },
      isBase64Encoded: true,
      body: method === "HEAD" ? "" : z.toString("base64"),
    };
  }
  return {
    statusCode: 200,
    headers: {
      ...ISOLATION,
      vary: "accept-encoding",
      "content-type": type,
      "cache-control": cacheFor(key),
      ...(file.etag ? { etag: file.etag } : {}),
      "x-content-type-options": "nosniff",
      "referrer-policy": "strict-origin-when-cross-origin",
    },
    isBase64Encoded: !text,
    body: method === "HEAD" ? "" : text ? file.bytes.toString("utf8") : file.bytes.toString("base64"),
  };
};
