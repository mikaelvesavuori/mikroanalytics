import { describe, expect, it } from "vitest";

import type { MikroAnalyticsConfig } from "../../src/core/config.js";
import { sanitizeCollectPayload, sanitizeProperties } from "../../src/core/sanitize.js";
import type { MikroAnalyticsSite } from "../../src/core/sites.js";

const config: MikroAnalyticsConfig = {
  adminToken: "secret",
  appUrl: "http://127.0.0.1:3000",
  auth: {
    allowedDomains: [],
    allowedEmails: [],
    enabled: false,
    jwtExpirySeconds: 3600,
    jwtSecret: "change-this-secret-before-enabling-auth",
    magicLinkExpirySeconds: 900,
    maxActiveSessions: 3,
    refreshTokenExpirySeconds: 604800,
  },
  databasePath: ":memory:",
  email: {
    debug: false,
    emailSubject: "Sign in to MikroAnalytics",
    host: "",
    maxRetries: 2,
    password: "",
    port: 587,
    secure: false,
    user: "",
  },
  host: "127.0.0.1",
  port: 0,
  privacy: {
    aggregateRetentionDays: 395,
    blockedEventProperties: ["email", "name", "token", "user"],
    collectUniqueVisitors: false,
    geo: { countryHeader: "cf-ipcountry", enabled: true },
    honorDoNotTrack: true,
    maxEventProperties: 20,
    maxPropertyLength: 80,
    rawEventRetentionHours: 24,
    referrerPolicy: "origin",
    storeRawEvents: false,
    trustProxy: false,
    uniqueVisitorSalt: "",
  },
  staticRoot: "dist/public",
};

const site: MikroAnalyticsSite = {
  allowedEventProperties: [],
  domains: ["example.com"],
  id: "site_1",
  ingestToken: "",
  name: "Example",
};

describe("sanitizeCollectPayload", () => {
  it("stores only safe aggregate dimensions", () => {
    const result = sanitizeCollectPayload(
      config,
      site,
      {
        campaign: { utm_campaign: "Launch!", utm_medium: "email", utm_source: "newsletter" },
        path: "/pricing?email=person@example.com#section",
        properties: { email: "person@example.com", plan: "Team", seats: 12 },
        referrer: "https://google.com/search?q=mikro",
        site: "site_1",
      },
      {
        headers: new Headers({ "cf-ipcountry": "SE" }),
        originHost: "example.com",
        userAgent:
          "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/125.0",
      },
    );

    expect(result.ignored).toBe(false);
    if (result.ignored) return;
    expect(result.event.path).toBe("/pricing");
    expect(result.event.referrer).toBe("https://google.com");
    expect(result.event.country).toBe("SE");
    expect(result.event.browser).toBe("Chrome");
    expect(result.event.properties).toEqual({ plan: "Team", seats: 12 });
  });

  it("honors privacy signals", () => {
    const result = sanitizeCollectPayload(
      config,
      site,
      { path: "/", site: "site_1" },
      {
        headers: new Headers({ dnt: "1" }),
        originHost: "example.com",
        userAgent: "",
      },
    );

    expect(result).toEqual({ ignored: true, reason: "privacy_signal" });
  });

  it("honors Global Privacy Control (sec-gpc) signals", () => {
    const result = sanitizeCollectPayload(
      config,
      site,
      { path: "/", site: "site_1" },
      {
        headers: new Headers({ "sec-gpc": "1" }),
        originHost: "example.com",
        userAgent: "",
      },
    );

    expect(result).toEqual({ ignored: true, reason: "privacy_signal" });
  });

  it("ignores privacy signals when honorDoNotTrack is disabled", () => {
    const result = sanitizeCollectPayload(
      { ...config, privacy: { ...config.privacy, honorDoNotTrack: false } },
      site,
      { path: "/", site: "site_1" },
      {
        headers: new Headers({ dnt: "1", "sec-gpc": "1" }),
        originHost: "example.com",
        userAgent: "",
      },
    );

    expect(result.ignored).toBe(false);
  });

  it("rejects requests from disallowed hosts", () => {
    const result = sanitizeCollectPayload(
      config,
      site,
      { host: "evil.example.org", path: "/", site: "site_1" },
      {
        headers: new Headers(),
        originHost: "evil.example.org",
        userAgent: "",
      },
    );

    expect(result).toEqual({ ignored: true, reason: "host_not_allowed" });
  });

  it("accepts any host when site has no domains configured", () => {
    const openSite: MikroAnalyticsSite = { ...site, domains: [] };

    const result = sanitizeCollectPayload(
      config,
      openSite,
      { host: "storage.internal", path: "/", site: "site_1" },
      {
        headers: new Headers(),
        originHost: "storage.internal",
        userAgent: "",
      },
    );

    expect(result.ignored).toBe(false);
  });

  it("rejects invalid event kinds", () => {
    const result = sanitizeCollectPayload(
      config,
      site,
      { host: "example.com", kind: "transaction" as unknown as "event", site: "site_1" },
      {
        headers: new Headers(),
        originHost: "example.com",
        userAgent: "",
      },
    );

    expect(result).toEqual({ ignored: true, reason: "invalid_kind" });
  });

  it("rejects events with empty names", () => {
    const result = sanitizeCollectPayload(
      config,
      site,
      { event: "   ", host: "example.com", kind: "event", site: "site_1" },
      {
        headers: new Headers(),
        originHost: "example.com",
        userAgent: "",
      },
    );

    expect(result).toEqual({ ignored: true, reason: "invalid_event_name" });
  });

  it("accepts subdomains of allowed domains", () => {
    const result = sanitizeCollectPayload(
      config,
      site,
      { host: "blog.example.com", path: "/", site: "site_1" },
      {
        headers: new Headers(),
        originHost: "blog.example.com",
        userAgent: "",
      },
    );

    expect(result.ignored).toBe(false);
    if (!result.ignored) {
      expect(result.event.host).toBe("blog.example.com");
    }
  });
});

describe("sanitizeProperties", () => {
  it("honors site-level property allowlists", () => {
    const siteWithAllowlist = { ...site, allowedEventProperties: ["plan"] };

    expect(
      sanitizeProperties(
        { cta: "hero", plan: "team", user: "123" },
        siteWithAllowlist,
        config.privacy,
      ),
    ).toEqual({ plan: "team" });
  });

  it("blocks properties whose configured blocked keys contain separators", () => {
    const privacy = { ...config.privacy, blockedEventProperties: ["user_id"] };

    expect(
      sanitizeProperties({ plan: "team", user_id: "123", userid: "456" }, site, privacy),
    ).toEqual({ plan: "team" });
  });

  it("clamps far-future timestamps to the current time", () => {
    const future = new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString();
    const result = sanitizeCollectPayload(
      config,
      site,
      { path: "/", site: "site_1", timestamp: future },
      { headers: new Headers(), originHost: "example.com", userAgent: "" },
    );

    expect(result.ignored).toBe(false);
    if (result.ignored) return;
    expect(result.event.date).toBe(new Date().toISOString().slice(0, 10));
  });
});
