import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../../app.js";

const CAMPAIGN_ID = "22222222-2222-4222-8222-222222222222";
const INVITE_ID = "44444444-4444-4444-8444-444444444444";
const TOKEN = "a".repeat(64);

describe("rotas de convite", () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = await buildApp();
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
  });

  const protectedRoutes = [
    { method: "GET" as const, url: `/campaigns/${CAMPAIGN_ID}/invites` },
    { method: "POST" as const, url: `/campaigns/${CAMPAIGN_ID}/invites`, payload: {} },
    { method: "DELETE" as const, url: `/invites/${INVITE_ID}` },
    { method: "POST" as const, url: `/invites/${TOKEN}/accept` },
  ];

  for (const route of protectedRoutes) {
    it(`exige Authorization em ${route.method} ${route.url}`, async () => {
      const response = await app.inject(route);

      expect(response.statusCode).toBe(401);
      expect(response.json().error.code).toBe("unauthorized");
    });
  }

  it("recusa convite com e-mail invalido", async () => {
    const response = await app.inject({
      method: "POST",
      url: `/campaigns/${CAMPAIGN_ID}/invites`,
      payload: { email: "isto-nao-e-um-email" },
    });

    expect(response.statusCode).toBe(400);
  });

  const malformedTokens = ["curto", "g".repeat(64), "A".repeat(64)];

  for (const token of malformedTokens) {
    it(`recusa o token "${token.slice(0, 8)}" ao aceitar`, async () => {
      const response = await app.inject({
        method: "POST",
        url: `/invites/${token}/accept`,
      });

      expect(response.statusCode).toBe(400);
    });

    it(`recusa o token "${token.slice(0, 8)}" na previa publica`, async () => {
      const response = await app.inject({
        method: "GET",
        url: `/invites/${token}`,
      });

      expect(response.statusCode).toBe(400);
    });
  }
});
