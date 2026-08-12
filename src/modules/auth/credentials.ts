import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
  randomInt,
} from "node:crypto";
import bcrypt from "bcryptjs";
import { env } from "../../config.js";

const ALGORITHM = "aes-256-gcm";
const IV_BYTES = 12;
const FORMAT_VERSION = "v1";

function encryptionKey(): Buffer {
  return Buffer.from(env.CREDENTIAL_ENCRYPTION_KEY, "hex");
}

/**
 * Cifra a senha interna da conta.
 *
 * O usuario nunca ve nem digita essa senha: ela existe apenas para que o
 * backend consiga abrir uma sessao AAL1 no Supabase antes de exigir o codigo
 * TOTP. Guardar em claro daria acesso direto a todas as contas caso a tabela
 * vaze, entao o valor vai cifrado com uma chave que vive so no ambiente do
 * servidor.
 *
 * Formato: `v1.<iv>.<tag>.<ciphertext>`, todos em base64url.
 */
export function encryptSecret(plaintext: string): string {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALGORITHM, encryptionKey(), iv);
  const ciphertext = Buffer.concat([
    cipher.update(plaintext, "utf8"),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();

  return [
    FORMAT_VERSION,
    iv.toString("base64url"),
    tag.toString("base64url"),
    ciphertext.toString("base64url"),
  ].join(".");
}

export function decryptSecret(payload: string): string {
  const [version, encodedIv, encodedTag, encodedCiphertext] = payload.split(".");

  if (
    version !== FORMAT_VERSION ||
    !encodedIv ||
    !encodedTag ||
    !encodedCiphertext
  ) {
    throw new Error("Credencial armazenada em formato invalido.");
  }

  const decipher = createDecipheriv(
    ALGORITHM,
    encryptionKey(),
    Buffer.from(encodedIv, "base64url"),
  );
  decipher.setAuthTag(Buffer.from(encodedTag, "base64url"));

  return Buffer.concat([
    decipher.update(Buffer.from(encodedCiphertext, "base64url")),
    decipher.final(),
  ]).toString("utf8");
}

/**
 * Senha interna de 256 bits. Nunca e digitada por uma pessoa, entao pode ser
 * bem maior que a sugestao original de `randomUUID()` sem custo de usabilidade.
 */
export function generateInternalPassword(): string {
  return randomBytes(32).toString("base64url");
}

export const RECOVERY_CODE_COUNT = 10;
const RECOVERY_CODE_LENGTH = 8;
/** Sem I, O, 0 e 1 para evitar erro de transcricao manual. */
const RECOVERY_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const BCRYPT_ROUNDS = 10;

export function generateRecoveryCodes(count = RECOVERY_CODE_COUNT): string[] {
  return Array.from({ length: count }, () => {
    let code = "";
    for (let index = 0; index < RECOVERY_CODE_LENGTH; index += 1) {
      code += RECOVERY_ALPHABET[randomInt(RECOVERY_ALPHABET.length)];
    }
    return code;
  });
}

/** Remove separadores e uniformiza a caixa antes de comparar. */
export function normalizeRecoveryCode(code: string): string {
  return code.replace(/[^0-9a-zA-Z]/g, "").toUpperCase();
}

export async function hashRecoveryCodes(codes: string[]): Promise<string[]> {
  return Promise.all(
    codes.map((code) => bcrypt.hash(normalizeRecoveryCode(code), BCRYPT_ROUNDS)),
  );
}

/**
 * Devolve o indice do hash correspondente ao codigo, ou -1.
 *
 * Todos os hashes sao percorridos mesmo apos encontrar o par correto para que
 * o tempo de resposta nao revele a posicao do codigo consumido.
 */
export async function findRecoveryCodeIndex(
  code: string,
  hashes: string[],
): Promise<number> {
  const normalized = normalizeRecoveryCode(code);
  let matchedIndex = -1;

  for (const [index, hash] of hashes.entries()) {
    const matches = await bcrypt.compare(normalized, hash);
    if (matches && matchedIndex === -1) {
      matchedIndex = index;
    }
  }

  return matchedIndex;
}
