import { describe, expect, it } from "vitest";
import {
  hashInviteToken,
  inviteStatus,
  maskEmail,
  sameAddress,
} from "./invite-rules.js";

const NOW = Date.parse("2026-09-10T12:00:00.000Z");
const FUTURE = "2026-09-17T12:00:00.000Z";
const PAST = "2026-09-09T12:00:00.000Z";
const OPEN_CAMPAIGN = { deleted_at: null };

describe("inviteStatus", () => {
  it("considera pendente um convite dentro do prazo numa campanha ativa", () => {
    expect(
      inviteStatus({ status: "pending", expires_at: FUTURE, campaign: OPEN_CAMPAIGN }, NOW),
    ).toBe("pending");
  });

  it("marca como expirado um convite pendente vencido", () => {
    expect(
      inviteStatus({ status: "pending", expires_at: PAST, campaign: OPEN_CAMPAIGN }, NOW),
    ).toBe("expired");
  });

  it("expira exatamente no instante do prazo", () => {
    expect(
      inviteStatus(
        {
          status: "pending",
          expires_at: new Date(NOW).toISOString(),
          campaign: OPEN_CAMPAIGN,
        },
        NOW,
      ),
    ).toBe("expired");
  });

  it("mantem usado um convite aceito, mesmo depois do prazo", () => {
    expect(
      inviteStatus({ status: "accepted", expires_at: PAST, campaign: OPEN_CAMPAIGN }, NOW),
    ).toBe("accepted");
  });

  it("trata como cancelado um convite revogado", () => {
    expect(
      inviteStatus({ status: "revoked", expires_at: FUTURE, campaign: OPEN_CAMPAIGN }, NOW),
    ).toBe("revoked");
  });

  it("trata como cancelado o convite de uma campanha na lixeira", () => {
    expect(
      inviteStatus(
        { status: "pending", expires_at: FUTURE, campaign: { deleted_at: PAST } },
        NOW,
      ),
    ).toBe("revoked");
  });

  it("trata como cancelado o convite cuja campanha nao existe mais", () => {
    expect(
      inviteStatus({ status: "pending", expires_at: FUTURE, campaign: null }, NOW),
    ).toBe("revoked");
  });
});

describe("maskEmail", () => {
  it("mostra so o comeco do nome e o dominio inteiro", () => {
    expect(maskEmail("eduardo@gmail.com")).toBe("ed***@gmail.com");
  });

  it("mostra um caractere so quando o nome e curto", () => {
    expect(maskEmail("ab@x.com")).toBe("a***@x.com");
    expect(maskEmail("a@x.com")).toBe("a***@x.com");
  });

  it("nao vaza nada de um endereco sem arroba", () => {
    expect(maskEmail("sem-arroba")).toBe("***");
  });
});

describe("sameAddress", () => {
  it("ignora maiusculas e espacos", () => {
    expect(sameAddress("Jogador@Exemplo.com", " jogador@exemplo.com ")).toBe(true);
  });

  it("recusa outro endereco", () => {
    expect(sameAddress("jogador@exemplo.com", "outro@exemplo.com")).toBe(false);
  });

  it("recusa uma conta sem e-mail", () => {
    expect(sameAddress("jogador@exemplo.com", null)).toBe(false);
  });
});

describe("hashInviteToken", () => {
  it("gera um sha256 hexadecimal estavel por token", () => {
    const token = "a".repeat(64);
    const hash = hashInviteToken(token);

    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hashInviteToken(token)).toBe(hash);
    expect(hashInviteToken("b".repeat(64))).not.toBe(hash);
  });
});
