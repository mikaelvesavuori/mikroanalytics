import { describe, expect, it } from "vitest";

import { MikroAnalyticsAuth } from "../../src/auth/MikroAnalyticsAuth.js";
import type { MikroAnalyticsConfig } from "../../src/core/config.js";
import { AppServer } from "../../src/server/AppServer.js";
import { MikroAnalyticsDatabase } from "../../src/storage/MikroAnalyticsDatabase.js";

describe("AppServer", () => {
  it("collects events and protects reports", async () => {
    const database = new MikroAnalyticsDatabase(":memory:");
    database.migrate();
    createSite(database);
    const config = createConfig();
    const auth = new MikroAnalyticsAuth(config);
    const server = new AppServer({ auth, config, database });
    await server.start();

    try {
      const baseUrl = server.getBaseUrl();
      const collectResponse = await fetch(`${baseUrl}/api/collect`, {
        body: JSON.stringify({
          event: "signup",
          host: "example.com",
          kind: "event",
          path: "/",
          site: "site_1",
        }),
        headers: {
          "Content-Type": "application/json",
          Origin: "https://example.com",
          "User-Agent": "Mozilla/5.0 Chrome/125.0",
        },
        method: "POST",
      });

      expect(collectResponse.status).toBe(202);
      expect(collectResponse.headers.get("access-control-allow-origin")).toBe(
        "https://example.com",
      );
      expect(collectResponse.headers.get("access-control-allow-credentials")).toBe("true");
      await expect(fetch(`${baseUrl}/api/report?site=site_1`)).resolves.toHaveProperty(
        "status",
        401,
      );

      const runtimeConfigResponse = await fetch(`${baseUrl}/config.json`);
      expect(runtimeConfigResponse.status).toBe(200);
      await expect(runtimeConfigResponse.json()).resolves.toMatchObject({
        auth: {
          enabled: true,
          mode: "magic-link",
          routes: {
            logout: "/api/auth/logout",
            magicLink: "/api/auth/magic-link",
            me: "/api/auth/me",
            verify: "/api/auth/verify",
          },
        },
        mode: "api",
      });

      const reportResponse = await fetch(`${baseUrl}/api/report?site=site_1`, {
        headers: { Authorization: "Bearer secret" },
      });
      const report = await reportResponse.json();
      expect(report.totals.events).toBe(1);

      const attemptsResponse = await fetch(`${baseUrl}/api/collect-attempts?site=site_1`, {
        headers: { Authorization: "Bearer secret" },
      });
      await expect(attemptsResponse.json()).resolves.toMatchObject({
        attempts: [
          {
            accepted: true,
            eventName: "signup",
            host: "example.com",
            kind: "event",
            path: "/",
            reason: "accepted",
            siteId: "site_1",
          },
        ],
      });
    } finally {
      await server.stop();
      auth.close();
      database.close();
    }
  });

  it("returns opaque auth responses for magic-link requests", async () => {
    const database = new MikroAnalyticsDatabase(":memory:");
    database.migrate();
    const config = createConfig();
    const auth = new MikroAnalyticsAuth(config);
    const server = new AppServer({ auth, config, database });
    await server.start();

    try {
      const baseUrl = server.getBaseUrl();
      const deniedResponse = await fetch(`${baseUrl}/api/auth/magic-link`, {
        body: JSON.stringify({ email: "other@example.com" }),
        headers: { "Content-Type": "application/json" },
        method: "POST",
      });
      await expect(deniedResponse.json()).resolves.toEqual({
        message: "If this email can sign in, you will receive a link shortly.",
      });
      expect(deniedResponse.status).toBe(202);

      const allowedResponse = await fetch(`${baseUrl}/api/auth/magic-link`, {
        body: JSON.stringify({ email: "admin@example.com" }),
        headers: { "Content-Type": "application/json" },
        method: "POST",
      });
      await expect(allowedResponse.json()).resolves.toEqual({
        message: "If this email can sign in, you will receive a link shortly.",
      });
      expect(allowedResponse.status).toBe(202);
    } finally {
      await server.stop();
      auth.close();
      database.close();
    }
  });

  it("manages sites through the authenticated API", async () => {
    const database = new MikroAnalyticsDatabase(":memory:");
    database.migrate();
    const config = createConfig({ authEnabled: false });
    const auth = new MikroAnalyticsAuth(config);
    const server = new AppServer({ auth, config, database });
    await server.start();

    try {
      const baseUrl = server.getBaseUrl();
      const createResponse = await fetch(`${baseUrl}/api/sites`, {
        body: JSON.stringify({
          domains: ["https://example.com", "app.example.com"],
          id: "site_marketing",
          name: "Marketing",
        }),
        headers: { "Content-Type": "application/json" },
        method: "POST",
      });

      expect(createResponse.status).toBe(201);
      await expect(createResponse.json()).resolves.toMatchObject({
        site: {
          domains: ["example.com", "app.example.com"],
          hasIngestToken: false,
          id: "site_marketing",
          name: "Marketing",
        },
      });

      const updateResponse = await fetch(`${baseUrl}/api/sites/site_marketing`, {
        body: JSON.stringify({
          allowedEventProperties: ["plan"],
          domains: ["example.com", "www.example.com"],
          name: "Marketing site",
        }),
        headers: { "Content-Type": "application/json" },
        method: "PUT",
      });

      expect(updateResponse.status).toBe(200);
      await expect(updateResponse.json()).resolves.toMatchObject({
        site: {
          allowedEventProperties: ["plan"],
          domains: ["example.com", "www.example.com"],
          hasIngestToken: false,
          id: "site_marketing",
          name: "Marketing site",
        },
      });

      const collectResponse = await fetch(`${baseUrl}/api/collect`, {
        body: JSON.stringify({
          host: "example.com",
          kind: "pageview",
          path: "/pricing",
          site: "site_marketing",
        }),
        headers: {
          "Content-Type": "application/json",
          Origin: "https://example.com",
          "User-Agent": "Mozilla/5.0 Chrome/125.0",
        },
        method: "POST",
      });
      expect(collectResponse.status).toBe(202);

      const deleteResponse = await fetch(`${baseUrl}/api/sites/site_marketing`, {
        method: "DELETE",
      });
      expect(deleteResponse.status).toBe(200);
      await expect(deleteResponse.json()).resolves.toMatchObject({
        id: "site_marketing",
      });

      const listResponse = await fetch(`${baseUrl}/api/sites`);
      await expect(listResponse.json()).resolves.toMatchObject({ sites: [] });

      const reportResponse = await fetch(`${baseUrl}/api/report?site=site_marketing`);
      const report = await reportResponse.json();
      expect(report.totals).toEqual({ events: 0, pageviews: 0, uniques: 0 });

      const missingDeleteResponse = await fetch(`${baseUrl}/api/sites/site_marketing`, {
        method: "DELETE",
      });
      expect(missingDeleteResponse.status).toBe(404);
    } finally {
      await server.stop();
      auth.close();
      database.close();
    }
  });

  it("does not pretend to send email in local auth-disabled mode", async () => {
    const database = new MikroAnalyticsDatabase(":memory:");
    database.migrate();
    const config = createConfig({ authEnabled: false });
    const auth = new MikroAnalyticsAuth(config);
    const server = new AppServer({ auth, config, database });
    await server.start();

    try {
      const response = await fetch(`${server.getBaseUrl()}/api/auth/magic-link`, {
        body: JSON.stringify({ email: "admin@example.com" }),
        headers: { "Content-Type": "application/json" },
        method: "POST",
      });

      await expect(response.json()).resolves.toEqual({
        message: "Authentication is disabled in local mode. No email was sent.",
      });
      expect(response.status).toBe(202);
    } finally {
      await server.stop();
      auth.close();
      database.close();
    }
  });

  it("requires an ingest token when configured and reports hasIngestToken", async () => {
    const database = new MikroAnalyticsDatabase(":memory:");
    database.migrate();
    database.createSite({
      domains: [],
      id: "site_backend",
      ingestToken: "secret-token",
      name: "Backend",
    });
    const config = createConfig({ authEnabled: false });
    const auth = new MikroAnalyticsAuth(config);
    const server = new AppServer({ auth, config, database });
    await server.start();

    try {
      const baseUrl = server.getBaseUrl();
      const basePayload = {
        event: "file_uploaded",
        host: "storage.internal",
        kind: "event" as const,
        path: "/",
        site: "site_backend",
      };

      const missingTokenResponse = await fetch(`${baseUrl}/api/collect`, {
        body: JSON.stringify(basePayload),
        headers: { "Content-Type": "application/json" },
        method: "POST",
      });
      expect(missingTokenResponse.status).toBe(202);
      await expect(missingTokenResponse.json()).resolves.toMatchObject({
        accepted: false,
        reason: "ingest_token_required",
      });

      const wrongTokenResponse = await fetch(`${baseUrl}/api/collect`, {
        body: JSON.stringify(basePayload),
        headers: {
          "Content-Type": "application/json",
          "x-mikroanalytics-token": "wrong",
        },
        method: "POST",
      });
      expect(wrongTokenResponse.status).toBe(202);
      await expect(wrongTokenResponse.json()).resolves.toMatchObject({
        accepted: false,
        reason: "ingest_token_required",
      });

      const validTokenResponse = await fetch(`${baseUrl}/api/collect`, {
        body: JSON.stringify(basePayload),
        headers: {
          "Content-Type": "application/json",
          "x-mikroanalytics-token": "secret-token",
        },
        method: "POST",
      });
      expect(validTokenResponse.status).toBe(202);
      await expect(validTokenResponse.json()).resolves.toMatchObject({
        accepted: true,
      });

      const sitesResponse = await fetch(`${baseUrl}/api/sites`);
      const sitesData = (await sitesResponse.json()) as {
        sites: Array<{ id: string; hasIngestToken: boolean }>;
      };
      const backendSite = sitesData.sites.find((s) => s.id === "site_backend");
      expect(backendSite?.hasIngestToken).toBe(true);
    } finally {
      await server.stop();
      auth.close();
      database.close();
    }
  });

  it("rejects collect requests for unknown sites", async () => {
    const database = new MikroAnalyticsDatabase(":memory:");
    database.migrate();
    const config = createConfig({ authEnabled: false });
    const auth = new MikroAnalyticsAuth(config);
    const server = new AppServer({ auth, config, database });
    await server.start();

    try {
      const response = await fetch(`${server.getBaseUrl()}/api/collect`, {
        body: JSON.stringify({
          event: "test",
          host: "example.com",
          kind: "event",
          site: "does_not_exist",
        }),
        headers: { "Content-Type": "application/json" },
        method: "POST",
      });

      expect(response.status).toBe(202);
      await expect(response.json()).resolves.toMatchObject({
        accepted: false,
        reason: "unknown_site",
      });
    } finally {
      await server.stop();
      auth.close();
      database.close();
    }
  });
  it("falls back to a default range when days is not a number", async () => {
    const database = new MikroAnalyticsDatabase(":memory:");
    database.migrate();
    createSite(database);
    const config = createConfig({ authEnabled: false });
    const auth = new MikroAnalyticsAuth(config);
    const server = new AppServer({ auth, config, database });
    await server.start();

    try {
      const baseUrl = server.getBaseUrl();
      const response = await fetch(`${baseUrl}/api/report?site=site_1&days=not-a-number`);
      expect(response.status).toBe(200);
      await expect(response.json()).resolves.toMatchObject({ range: { days: 30 } });
    } finally {
      await server.stop();
      auth.close();
      database.close();
    }
  });

  it("only reflects origins on the same origin for credentialed API routes", async () => {
    const database = new MikroAnalyticsDatabase(":memory:");
    database.migrate();
    createSite(database);
    const config = createConfig({ authEnabled: false });
    const auth = new MikroAnalyticsAuth(config);
    const server = new AppServer({ auth, config, database });
    await server.start();

    try {
      const baseUrl = server.getBaseUrl();

      const foreign = await fetch(`${baseUrl}/api/report?site=site_1`, {
        headers: { Origin: "https://evil.example.com" },
      });
      expect(foreign.headers.get("access-control-allow-origin")).toBeNull();
      expect(foreign.headers.get("access-control-allow-credentials")).toBeNull();

      const sameOrigin = await fetch(`${baseUrl}/api/report?site=site_1`, {
        headers: { Origin: "http://127.0.0.1:3000" },
      });
      expect(sameOrigin.headers.get("access-control-allow-origin")).toBe("http://127.0.0.1:3000");
      expect(sameOrigin.headers.get("access-control-allow-credentials")).toBe("true");

      const collectForeign = await fetch(`${baseUrl}/api/collect`, {
        body: JSON.stringify({ host: "example.com", path: "/", site: "site_1" }),
        headers: { "Content-Type": "application/json", Origin: "https://evil.example.com" },
        method: "POST",
      });
      expect(collectForeign.headers.get("access-control-allow-origin")).toBe(
        "https://evil.example.com",
      );
    } finally {
      await server.stop();
      auth.close();
      database.close();
    }
  });
});

function createConfig(options: { authEnabled?: boolean } = {}): MikroAnalyticsConfig {
  return {
    adminToken: "secret",
    appUrl: "http://127.0.0.1:3000",
    auth: {
      allowedDomains: [],
      allowedEmails: ["admin@example.com"],
      enabled: options.authEnabled ?? true,
      jwtExpirySeconds: 3600,
      jwtSecret: "test-secret-with-at-least-thirty-two-characters",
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
      geo: { countryHeader: "cf-ipcountry", enabled: false },
      honorDoNotTrack: true,
      maxEventProperties: 20,
      maxPropertyLength: 120,
      rawEventRetentionHours: 24,
      referrerPolicy: "origin",
      storeRawEvents: false,
      trustProxy: false,
      uniqueVisitorSalt: "",
    },
    staticRoot: "dist/public",
  };
}

function createSite(database: MikroAnalyticsDatabase): void {
  database.createSite({
    domains: ["example.com"],
    id: "site_1",
    name: "Example",
  });
}
