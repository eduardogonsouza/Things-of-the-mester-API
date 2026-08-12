import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "./app.js";

/**
 * Testes de borda da aplicacao.
 *
 * Cobrem apenas o que o servidor decide antes de falar com o Supabase:
 * validacao de entrada, autenticacao ausente e formato das respostas de erro.
 * Os fluxos que dependem do banco exigem um projeto Supabase provisionado.
 */
describe("aplicacao", () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = await buildApp();
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
  });

  it("responde ao health check sem autenticacao", async () => {
    const response = await app.inject({ method: "GET", url: "/health" });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ status: "ok" });
  });

  it("devolve 404 em rota desconhecida", async () => {
    const response = await app.inject({ method: "GET", url: "/inexistente" });
    expect(response.statusCode).toBe(404);
  });

  describe("validacao de entrada", () => {
    it("recusa e-mail malformado antes de consultar o Supabase", async () => {
      const response = await app.inject({
        method: "POST",
        url: "/auth/login",
        payload: { email: "nao-e-um-email" },
      });

      expect(response.statusCode).toBe(400);
      expect(response.json().error.code).toBe("validation_error");
    });

    it("recusa codigo TOTP fora do formato", async () => {
      const response = await app.inject({
        method: "POST",
        url: "/auth/verify-totp",
        payload: { email: "mestre@exemplo.com", code: "12" },
      });

      expect(response.statusCode).toBe(400);
      expect(response.json().error.code).toBe("validation_error");
    });
  });

  describe("guarda de autenticacao", () => {
    const protectedRoutes = [
      { method: "GET" as const, url: "/profile" },
      { method: "GET" as const, url: "/campaigns" },
      { method: "GET" as const, url: "/library/tokens" },
      { method: "GET" as const, url: "/library/objects" },
    ];

    for (const route of protectedRoutes) {
      it(`exige Authorization em ${route.method} ${route.url}`, async () => {
        const response = await app.inject(route);

        expect(response.statusCode).toBe(401);
        expect(response.json().error.code).toBe("unauthorized");
      });
    }

    it("recusa cabecalho Authorization malformado", async () => {
      const response = await app.inject({
        method: "GET",
        url: "/campaigns",
        headers: { authorization: "Token abc" },
      });

      expect(response.statusCode).toBe(401);
    });
  });

  it("nao expoe detalhes internos no corpo do erro", async () => {
    const response = await app.inject({ method: "GET", url: "/profile" });
    const body = response.json();

    expect(Object.keys(body)).toEqual(["error"]);
    expect(Object.keys(body.error).sort()).toEqual(["code", "message"]);
  });
});
