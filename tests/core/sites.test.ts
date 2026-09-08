import { describe, expect, it } from "vitest";

import { normalizeSiteInput, toPublicSite } from "../../src/core/sites.js";

describe("toPublicSite", () => {
  it("reports hasIngestToken false when no ingest token is set", () => {
    const site = normalizeSiteInput({
      domains: ["example.com"],
      id: "site_marketing",
      name: "Marketing",
    });

    const result = toPublicSite(site, "https://analytics.example.com");

    expect(result.hasIngestToken).toBe(false);
    expect(result.id).toBe("site_marketing");
    expect(result.domains).toEqual(["example.com"]);
    expect(result.snippet).toContain('data-site="site_marketing"');
  });

  it("reports hasIngestToken true when an ingest token is set", () => {
    const site = normalizeSiteInput({
      domains: [],
      id: "site_backend",
      ingestToken: "secret-token",
      name: "Backend",
    });

    const result = toPublicSite(site, "https://analytics.example.com");

    expect(result.hasIngestToken).toBe(true);
  });

  it("does not expose the ingest token value", () => {
    const site = normalizeSiteInput({
      id: "site_backend",
      ingestToken: "secret-token",
      name: "Backend",
    });

    const result = toPublicSite(site, "https://analytics.example.com");

    expect(JSON.stringify(result)).not.toContain("secret-token");
  });
});

describe("normalizeSiteInput", () => {
  it("preserves and trims the ingest token", () => {
    const site = normalizeSiteInput({
      id: "site_backend",
      ingestToken: "  secret-token  ",
      name: "Backend",
    });

    expect(site.ingestToken).toBe("secret-token");
  });

  it("defaults ingestToken to empty string when omitted", () => {
    const site = normalizeSiteInput({
      id: "site_marketing",
      name: "Marketing",
    });

    expect(site.ingestToken).toBe("");
  });

  it("defaults ingestToken to empty string when not a string", () => {
    const site = normalizeSiteInput({
      id: "site_marketing",
      ingestToken: 12345,
      name: "Marketing",
    });

    expect(site.ingestToken).toBe("");
  });

  it("throws when site ID is missing", () => {
    expect(() => normalizeSiteInput({ name: "No ID" })).toThrow("Site ID is required.");
  });

  it("throws when site name is missing and ID is absent", () => {
    expect(() => normalizeSiteInput({})).toThrow("Site ID is required.");
  });

  it("falls back to ID for name when name is empty", () => {
    const site = normalizeSiteInput({ id: "site_unnamed" });

    expect(site.name).toBe("site_unnamed");
  });

  it("normalizes domains to hostnames", () => {
    const site = normalizeSiteInput({
      domains: ["https://example.com", "app.example.com", "https://blog.example.com/path"],
      id: "site_multi",
      name: "Multi",
    });

    expect(site.domains).toEqual(["example.com", "app.example.com", "blog.example.com"]);
  });

  it("handles invalid domain strings with a fallback", () => {
    const site = normalizeSiteInput({
      domains: ["not a url at all"],
      id: "site_fallback",
      name: "Fallback",
    });

    expect(site.domains).toEqual(["not a url at all"]);
  });

  it("deduplicates exact domain strings before normalization", () => {
    const site = normalizeSiteInput({
      domains: ["example.com", "example.com"],
      id: "site_dedup",
      name: "Dedup",
    });

    expect(site.domains).toEqual(["example.com"]);
  });
});
