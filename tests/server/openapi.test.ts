import { describe, expect, it } from "vitest";

import { createOpenApiDocument } from "../../src/server/openapi.js";

describe("createOpenApiDocument", () => {
  const doc = createOpenApiDocument();

  it("produces an OpenAPI 3.1 document", () => {
    expect(doc.openapi).toBe("3.1.0");
    expect(doc.info.title).toBe("MikroAnalytics API");
  });

  it("includes ingestToken in the SiteInput schema", () => {
    const schema = doc.components.schemas.SiteInput;
    expect(schema.properties.ingestToken).toBeDefined();
    expect(schema.properties.ingestToken.type).toBe("string");
    expect(schema.properties.ingestToken.description).toContain("x-mikroanalytics-token");
  });

  it("documents the x-mikroanalytics-token header on /api/collect", () => {
    const operation = doc.paths["/api/collect"].post;
    const headerParam = operation.parameters?.find(
      (p: { name: string }) => p.name === "x-mikroanalytics-token",
    );
    expect(headerParam).toBeDefined();
    if (!headerParam) return;
    expect(headerParam.in).toBe("header");
    expect(headerParam.required).toBe(false);
    expect(headerParam.schema.type).toBe("string");
  });

  it("mentions ingest_token_required in the /api/collect response description", () => {
    const response = doc.paths["/api/collect"].post.responses[202];
    expect(response.description).toContain("ingest_token_required");
  });

  it("documents admin token and session cookie security schemes", () => {
    expect(doc.components.securitySchemes.adminToken).toBeDefined();
    expect(doc.components.securitySchemes.adminToken.scheme).toBe("bearer");
    expect(doc.components.securitySchemes.sessionCookie).toBeDefined();
    expect(doc.components.securitySchemes.sessionCookie.type).toBe("apiKey");
  });

  it("protects reporting and management endpoints", () => {
    const paths = ["/api/report", "/api/sites", "/api/collect-attempts", "/api/cleanup"] as const;
    for (const path of paths) {
      const entry = doc.paths[path] as {
        get?: { security?: unknown };
        post?: { security?: unknown };
      };
      const operation = entry.get ?? entry.post;
      expect(operation?.security).toBeDefined();
    }
  });
});
