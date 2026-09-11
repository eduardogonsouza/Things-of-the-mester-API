import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../../app.js";

const CHARACTER_ID = "11111111-1111-4111-8111-111111111111";

describe("rotas de fichas", () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = await buildApp();
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
  });

  const protectedRoutes = [
    { method: "GET" as const, url: "/characters" },
    { method: "GET" as const, url: `/characters/${CHARACTER_ID}` },
    { method: "POST" as const, url: `/characters/${CHARACTER_ID}/restore` },
    { method: "DELETE" as const, url: `/characters/${CHARACTER_ID}` },
  ];

  for (const route of protectedRoutes) {
    it(`exige Authorization em ${route.method} ${route.url}`, async () => {
      const response = await app.inject(route);

      expect(response.statusCode).toBe(401);
      expect(response.json().error.code).toBe("unauthorized");
    });
  }

  it("exige Authorization ao gravar o conteudo da ficha", async () => {
    const response = await app.inject({
      method: "PUT",
      url: `/characters/${CHARACTER_ID}/data`,
      payload: { expectedRevision: 0, data: { v: 1 } },
    });

    expect(response.statusCode).toBe(401);
  });

  it("recusa conteudo de ficha sem versao", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/characters",
      payload: { name: "Agente", data: {} },
    });

    expect(response.statusCode).toBe(400);
  });

  it("recusa versao de conteudo fora da faixa aceita", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/characters",
      payload: { name: "Agente", data: { v: 0 } },
    });

    expect(response.statusCode).toBe(400);
  });

  it("recusa gravar conteudo sem revisao esperada", async () => {
    const response = await app.inject({
      method: "PUT",
      url: `/characters/${CHARACTER_ID}/data`,
      payload: { data: { v: 1 } },
    });

    expect(response.statusCode).toBe(400);
  });

  it("nao expoe detalhes internos no corpo do erro", async () => {
    const response = await app.inject({ method: "GET", url: "/characters" });
    const body = response.json();

    expect(Object.keys(body)).toEqual(["error"]);
    expect(Object.keys(body.error).sort()).toEqual(["code", "message"]);
  });
});
