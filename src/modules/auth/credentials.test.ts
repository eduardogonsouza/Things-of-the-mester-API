import { describe, expect, it } from "vitest";
import {
  decryptSecret,
  encryptSecret,
  findRecoveryCodeIndex,
  generateInternalPassword,
  generateRecoveryCodes,
  hashRecoveryCodes,
  normalizeRecoveryCode,
} from "./credentials.js";

describe("cifragem da senha interna", () => {
  it("recupera o valor original", () => {
    const secret = "senha-interna-da-conta";
    expect(decryptSecret(encryptSecret(secret))).toBe(secret);
  });

  it("preserva conteudo nao ASCII", () => {
    const secret = "sen#ha-com-acentuacao-ção-e-emoji-🎲";
    expect(decryptSecret(encryptSecret(secret))).toBe(secret);
  });

  it("produz criptogramas diferentes para o mesmo texto", () => {
    // O IV aleatorio impede que dois usuarios com a mesma senha gerem o
    // mesmo registro, o que revelaria a coincidencia a quem lesse a tabela.
    const first = encryptSecret("mesmo-valor");
    const second = encryptSecret("mesmo-valor");

    expect(first).not.toBe(second);
    expect(decryptSecret(first)).toBe(decryptSecret(second));
  });

  it("recusa criptograma adulterado", () => {
    const payload = encryptSecret("valor-integro");
    const parts = payload.split(".");
    const ciphertext = Buffer.from(parts[3] ?? "", "base64url");
    ciphertext.writeUInt8(ciphertext.readUInt8(0) ^ 0xff, 0);

    const tampered = [
      parts[0],
      parts[1],
      parts[2],
      ciphertext.toString("base64url"),
    ].join(".");

    // A tag de autenticacao do GCM torna a alteracao detectavel.
    expect(() => decryptSecret(tampered)).toThrow();
  });

  it("recusa formato desconhecido", () => {
    expect(() => decryptSecret("v9.aaa.bbb.ccc")).toThrow(
      /formato invalido/i,
    );
    expect(() => decryptSecret("sem-separadores")).toThrow(/formato invalido/i);
  });
});

describe("senha interna", () => {
  it("gera valores distintos e longos", () => {
    const generated = new Set(
      Array.from({ length: 50 }, () => generateInternalPassword()),
    );

    expect(generated.size).toBe(50);
    for (const password of generated) {
      expect(password.length).toBeGreaterThanOrEqual(43);
    }
  });
});

describe("codigos de recuperacao", () => {
  it("gera a quantidade pedida no formato esperado", () => {
    const codes = generateRecoveryCodes(10);

    expect(codes).toHaveLength(10);
    for (const code of codes) {
      // Sem I, O, 0 e 1, que se confundem na transcricao manual.
      expect(code).toMatch(/^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{8}$/);
    }
  });

  it("normaliza caixa e separadores digitados pelo usuario", () => {
    expect(normalizeRecoveryCode(" abcd-2345 ")).toBe("ABCD2345");
  });

  it("localiza o codigo correto e ignora os demais", async () => {
    const codes = generateRecoveryCodes(3);
    const hashes = await hashRecoveryCodes(codes);

    expect(await findRecoveryCodeIndex(codes[1] ?? "", hashes)).toBe(1);
    // Aceita o codigo mesmo digitado com separador e em minusculas.
    expect(
      await findRecoveryCodeIndex(
        (codes[2] ?? "").toLowerCase().replace(/^(.{4})/, "$1-"),
        hashes,
      ),
    ).toBe(2);
    expect(await findRecoveryCodeIndex("ZZZZZZZZ", hashes)).toBe(-1);
  }, 20_000);
});
