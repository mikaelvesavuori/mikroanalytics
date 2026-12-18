import { createReadStream, existsSync, statSync } from "node:fs";
import { createHash, timingSafeEqual } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { extname, normalize, resolve, sep } from "node:path";

export async function readJson<T>(request: IncomingMessage, maxBytes = 32_768): Promise<T> {
  const chunks: Buffer[] = [];
  let bytes = 0;

  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    bytes += buffer.length;

    if (bytes > maxBytes) {
      throw new HttpError(413, "Payload is too large.");
    }

    chunks.push(buffer);
  }

  const body = Buffer.concat(chunks).toString("utf8");
  if (!body.trim()) {
    return {} as T;
  }

  try {
    return JSON.parse(body) as T;
  } catch {
    throw new HttpError(400, "Request body must be valid JSON.");
  }
}

export class HttpError extends Error {
  constructor(
    readonly statusCode: number,
    message: string,
  ) {
    super(message);
    this.name = "HttpError";
  }
}

export function sendJson(
  response: ServerResponse,
  statusCode: number,
  data: unknown,
  headers: Record<string, string> = {},
): void {
  const body = JSON.stringify(data);
  response.writeHead(statusCode, {
    "Cache-Control": "no-store",
    "Content-Length": Buffer.byteLength(body),
    "Content-Type": "application/json; charset=utf-8",
    "X-Content-Type-Options": "nosniff",
    ...headers,
  });
  response.end(body);
}

export function sendNoContent(response: ServerResponse, statusCode = 204): void {
  response.writeHead(statusCode, {
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });
  response.end();
}

export interface CorsOptions {
  /** True for the public ingest endpoint, which must be callable from any site. */
  open: boolean;
  /** Configured public URL of this app; used to allow same-origin credentialed requests. */
  appUrl: string;
}

export function applyCors(
  request: IncomingMessage,
  response: ServerResponse,
  options: CorsOptions,
): void {
  const origin = getHeader(request, "origin");

  response.setHeader(
    "Access-Control-Allow-Headers",
    "Content-Type, Authorization, X-MikroAnalytics-Token",
  );
  response.setHeader("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS");
  response.setHeader("Access-Control-Max-Age", "600");

  if (options.open) {
    // The collect endpoint is embedded on arbitrary customer sites. It does not rely on
    // cookies, but credentialed collection is supported for compatibility.
    response.setHeader("Access-Control-Allow-Origin", origin || "*");
    if (origin) {
      response.setHeader("Access-Control-Allow-Credentials", "true");
      response.setHeader("Vary", "Origin");
    }
    return;
  }

  // Everything else is same-origin dashboard/API traffic. Never reflect arbitrary
  // origins with credentials: only allow the configured app origin itself.
  if (origin && isSameOrigin(origin, options.appUrl)) {
    response.setHeader("Access-Control-Allow-Origin", origin);
    response.setHeader("Access-Control-Allow-Credentials", "true");
    response.setHeader("Vary", "Origin");
  }
}

export function isSameOrigin(origin: string, appUrl: string): boolean {
  try {
    return normalizeOrigin(origin) === normalizeOrigin(appUrl);
  } catch {
    return false;
  }
}

function normalizeOrigin(value: string): string {
  const url = new URL(value);
  return url.origin.toLowerCase();
}

export function serveStatic(root: string, requestPath: string, response: ServerResponse): boolean {
  const safePath = requestPath === "/" ? "/index.html" : requestPath;
  const resolvedRoot = resolve(root);
  const filePath = resolve(resolvedRoot, `.${normalize(safePath)}`);

  if (filePath !== resolvedRoot && !filePath.startsWith(`${resolvedRoot}${sep}`)) {
    return false;
  }

  if (!existsSync(filePath)) {
    return false;
  }

  const fileStat = statSync(filePath);
  if (!fileStat.isFile()) {
    return false;
  }

  response.writeHead(200, {
    "Cache-Control": filePath.endsWith("m.js") ? "public, max-age=3600" : "no-store",
    "Content-Length": fileStat.size,
    "Content-Type": contentType(filePath),
    "X-Content-Type-Options": "nosniff",
  });
  createReadStream(filePath).pipe(response);
  return true;
}

export function isValidTokenEqual(provided: string, expected: string): boolean {
  if (!provided || !expected) {
    return false;
  }

  // Hash both sides so timingSafeEqual does not leak the expected token's length.
  const providedDigest = createHash("sha256").update(provided).digest();
  const expectedDigest = createHash("sha256").update(expected).digest();
  return timingSafeEqual(providedDigest, expectedDigest);
}

export function getHeader(request: IncomingMessage, name: string): string {
  const value = request.headers[name.toLowerCase()];
  if (Array.isArray(value)) return value[0] ?? "";
  return value ?? "";
}

function contentType(filePath: string): string {
  switch (extname(filePath).toLowerCase()) {
    case ".css":
      return "text/css; charset=utf-8";
    case ".html":
      return "text/html; charset=utf-8";
    case ".js":
    case ".mjs":
      return "text/javascript; charset=utf-8";
    case ".json":
      return "application/json; charset=utf-8";
    case ".webmanifest":
      return "application/manifest+json; charset=utf-8";
    case ".map":
      return "application/json; charset=utf-8";
    case ".svg":
      return "image/svg+xml";
    case ".png":
      return "image/png";
    case ".jpg":
    case ".jpeg":
      return "image/jpeg";
    case ".gif":
      return "image/gif";
    case ".webp":
      return "image/webp";
    case ".avif":
      return "image/avif";
    case ".ico":
      return "image/x-icon";
    case ".woff":
      return "font/woff";
    case ".woff2":
      return "font/woff2";
    case ".txt":
      return "text/plain; charset=utf-8";
    case ".xml":
      return "application/xml; charset=utf-8";
    default:
      return "application/octet-stream";
  }
}
