import { describe, expect, it } from "vitest";
import { hashRequest, stableStringify } from "./idempotency.js";

describe("serializacao canonica", () => {
  it("ignora a ordem das chaves", () => {
    expect(stableStringify({ b: 1, a: 2 })).toBe(stableStringify({ a: 2, b: 1 }));
  });

  it("preserva a ordem dos arrays", () => {
    expect(stableStringify([1, 2])).not.toBe(stableStringify([2, 1]));
  });

  it("descarta propriedades indefinidas", () => {
    expect(stableStringify({ a: 1, b: undefined })).toBe(
      stableStringify({ a: 1 }),
    );
  });

  it("percorre objetos aninhados", () => {
    expect(stableStringify({ outer: { z: 1, a: 2 } })).toBe(
      stableStringify({ outer: { a: 2, z: 1 } }),
    );
  });
});

describe("hash da requisicao", () => {
  it("reconhece o mesmo corpo com chaves reordenadas", () => {
    const campaign = { name: "Campanha", description: null };
    const reordered = { description: null, name: "Campanha" };

    expect(hashRequest("guest:upload-campaign", campaign)).toBe(
      hashRequest("guest:upload-campaign", reordered),
    );
  });

  it("separa corpos diferentes", () => {
    expect(hashRequest("guest:upload-campaign", { name: "A" })).not.toBe(
      hashRequest("guest:upload-campaign", { name: "B" }),
    );
  });

  it("separa escopos diferentes", () => {
    // A mesma chave reutilizada em outra rota nao pode devolver o resultado
    // gravado pela primeira.
    expect(hashRequest("escopo:um", { id: 1 })).not.toBe(
      hashRequest("escopo:dois", { id: 1 }),
    );
  });
});
