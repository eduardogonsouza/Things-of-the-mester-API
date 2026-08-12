import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { env } from "../../config.js";
import type { SessionDto } from "../../shared/contracts.js";
import { AppError, conflict, unauthorized, upstreamFailure } from "../../shared/errors.js";
import { createAdminClient, createAnonClient } from "../../supabase/client.js";
import {
  decryptSecret,
  encryptSecret,
  findRecoveryCodeIndex,
  generateInternalPassword,
  generateRecoveryCodes,
  hashRecoveryCodes,
} from "./credentials.js";

/**
 * Mensagem unica para qualquer falha de login. Distinguir "e-mail nao existe"
 * de "codigo incorreto" permitiria enumerar contas cadastradas.
 */
const GENERIC_AUTH_FAILURE =
  "Nao foi possivel autenticar. Confira o e-mail e o codigo do autenticador.";

const GENERIC_RECOVERY_FAILURE =
  "Nao foi possivel recuperar o acesso. Confira o e-mail e o codigo de recuperacao.";

export interface TotpEnrollment {
  factorId: string;
  totpUri: string;
  qrCodeSvg: string;
  secret: string;
}

export interface RegisterResult extends TotpEnrollment {
  userId: string;
  recoveryCodes: string[];
}

export interface RecoverResult extends TotpEnrollment {
  remainingRecoveryCodes: number;
}

interface CredentialsRow {
  user_id: string;
  encrypted_password: string;
  recovery_codes_hash: string[] | null;
}

interface Aal1Session {
  client: SupabaseClient;
  userId: string;
  credentials: CredentialsRow;
}

const sleep = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });

/**
 * Garante duracao minima na resposta.
 *
 * Um e-mail desconhecido custa uma consulta; um e-mail real custa consulta,
 * decifragem, login e verificacao TOTP. Sem esse piso, a diferenca de tempo
 * revelaria quais contas existem.
 */
export async function withConstantTime<T>(fn: () => Promise<T>): Promise<T> {
  const startedAt = Date.now();
  try {
    return await fn();
  } finally {
    const remaining = env.AUTH_CONSTANT_RESPONSE_MS - (Date.now() - startedAt);
    if (remaining > 0) {
      await sleep(remaining);
    }
  }
}

async function findUserIdByEmail(
  admin: SupabaseClient,
  email: string,
): Promise<string | null> {
  const { data, error } = await admin.rpc("auth_user_id_by_email", {
    p_email: email,
  });

  if (error) {
    throw upstreamFailure();
  }
  return typeof data === "string" ? data : null;
}

async function findTotpFactorId(
  admin: SupabaseClient,
  userId: string,
): Promise<string | null> {
  const { data, error } = await admin.rpc("auth_totp_factor_id", {
    p_user_id: userId,
  });

  if (error) {
    throw upstreamFailure();
  }
  return typeof data === "string" ? data : null;
}

async function loadCredentials(
  admin: SupabaseClient,
  userId: string,
): Promise<CredentialsRow | null> {
  const { data, error } = await admin
    .from("user_credentials")
    .select("user_id,encrypted_password,recovery_codes_hash")
    .eq("user_id", userId)
    .maybeSingle<CredentialsRow>();

  if (error) {
    throw upstreamFailure();
  }
  return data;
}

/**
 * Abre uma sessao AAL1 usando a senha interna. Devolve `null` quando a conta
 * nao existe, para que o chamador decida a resposta generica adequada.
 */
async function openAal1Session(email: string): Promise<Aal1Session | null> {
  const admin = createAdminClient();

  const userId = await findUserIdByEmail(admin, email);
  if (!userId) return null;

  const credentials = await loadCredentials(admin, userId);
  if (!credentials) return null;

  let password: string;
  try {
    password = decryptSecret(credentials.encrypted_password);
  } catch {
    // Acontece se CREDENTIAL_ENCRYPTION_KEY mudou. Nenhuma conta abre mais.
    throw new AppError(
      500,
      "credential_key_mismatch",
      "Nao foi possivel abrir a credencial da conta. Verifique CREDENTIAL_ENCRYPTION_KEY.",
    );
  }

  const client = createAnonClient();
  const { data, error } = await client.auth.signInWithPassword({
    email,
    password,
  });

  if (error || !data.session) return null;

  return { client, userId, credentials };
}

async function enrollTotp(client: SupabaseClient): Promise<TotpEnrollment> {
  const { data, error } = await client.auth.mfa.enroll({
    factorType: "totp",
    // O Supabase exige nome unico por usuario; o carimbo evita colisao ao
    // reinscrever depois de uma recuperacao.
    friendlyName: `mester-${Date.now()}`,
  });

  if (error || !data) {
    throw upstreamFailure("Nao foi possivel gerar o autenticador.");
  }

  return {
    factorId: data.id,
    totpUri: data.totp.uri,
    qrCodeSvg: data.totp.qr_code,
    secret: data.totp.secret,
  };
}

/**
 * Cria a conta a partir do e-mail e devolve o QR Code do autenticador.
 *
 * O fator TOTP nasce como nao verificado: a conta so fica utilizavel depois de
 * `verifyTotp`, que confirma que o usuario realmente registrou o segredo.
 */
export async function registerAccount(email: string): Promise<RegisterResult> {
  const admin = createAdminClient();

  if (await findUserIdByEmail(admin, email)) {
    throw conflict("Este e-mail ja esta cadastrado.");
  }

  const password = generateInternalPassword();
  const created = await admin.auth.admin.createUser({
    email,
    password,
    // Sem envio de e-mail: a confirmacao e marcada diretamente.
    email_confirm: true,
  });

  if (created.error || !created.data.user) {
    throw conflict("Nao foi possivel criar uma conta com este e-mail.");
  }

  const userId = created.data.user.id;

  try {
    const recoveryCodes = generateRecoveryCodes();
    const stored = await admin.from("user_credentials").insert({
      user_id: userId,
      encrypted_password: encryptSecret(password),
      recovery_codes_hash: await hashRecoveryCodes(recoveryCodes),
    });

    if (stored.error) {
      throw upstreamFailure("Nao foi possivel registrar a credencial da conta.");
    }

    const client = createAnonClient();
    const signIn = await client.auth.signInWithPassword({ email, password });
    if (signIn.error || !signIn.data.session) {
      throw upstreamFailure("Nao foi possivel iniciar a sessao da nova conta.");
    }

    const enrollment = await enrollTotp(client);
    return { userId, recoveryCodes, ...enrollment };
  } catch (error) {
    // Desfaz a conta parcial para que o e-mail continue disponivel.
    // A exclusao em cascata remove user_credentials junto.
    await admin.auth.admin.deleteUser(userId).catch(() => undefined);
    throw error;
  }
}

/**
 * Primeira etapa do login. Responde sempre com o mesmo formato, exista a conta
 * ou nao: um `factorId` aleatorio para e-mails desconhecidos leva o fluxo ate a
 * tela de codigo, onde a falha e generica.
 */
export async function beginLogin(email: string): Promise<{ factorId: string }> {
  const admin = createAdminClient();

  const userId = await findUserIdByEmail(admin, email);
  if (!userId) {
    return { factorId: randomUUID() };
  }

  const factorId = await findTotpFactorId(admin, userId);
  return { factorId: factorId ?? randomUUID() };
}

/**
 * Segunda etapa do login: valida o codigo TOTP e devolve a sessao AAL2.
 *
 * A sessao AAL1 intermediaria nunca sai do backend; o frontend so recebe
 * tokens depois que a posse do autenticador foi comprovada. Serve tanto para
 * ativar o fator recem-criado quanto para os logins seguintes.
 */
export async function verifyTotp(
  email: string,
  code: string,
): Promise<SessionDto> {
  const admin = createAdminClient();

  const opened = await openAal1Session(email);
  if (!opened) {
    throw unauthorized(GENERIC_AUTH_FAILURE);
  }

  const factorId = await findTotpFactorId(admin, opened.userId);
  if (!factorId) {
    throw unauthorized(GENERIC_AUTH_FAILURE);
  }

  const { data, error } = await opened.client.auth.mfa.challengeAndVerify({
    factorId,
    code,
  });

  if (error || !data) {
    throw unauthorized(GENERIC_AUTH_FAILURE);
  }

  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token,
    // A verificacao de MFA devolve apenas a duracao; o instante absoluto
    // poupa o frontend de recalcular o vencimento a cada checagem.
    expiresAt: Math.floor(Date.now() / 1000) + data.expires_in,
    tokenType: data.token_type,
    userId: opened.userId,
  };
}

/**
 * Troca o autenticador usando um codigo de recuperacao.
 *
 * O codigo e consumido mesmo em caso de sucesso parcial, entao cada codigo
 * vale uma unica troca. O fator antigo e removido antes da nova inscricao.
 */
export async function recoverMfa(
  email: string,
  recoveryCode: string,
): Promise<RecoverResult> {
  const admin = createAdminClient();

  const opened = await openAal1Session(email);
  if (!opened) {
    throw unauthorized(GENERIC_RECOVERY_FAILURE);
  }

  const hashes = opened.credentials.recovery_codes_hash ?? [];
  const matchedIndex = await findRecoveryCodeIndex(recoveryCode, hashes);
  if (matchedIndex < 0) {
    throw unauthorized(GENERIC_RECOVERY_FAILURE);
  }

  const remaining = hashes.filter((_, index) => index !== matchedIndex);
  const consumed = await admin
    .from("user_credentials")
    .update({ recovery_codes_hash: remaining })
    .eq("user_id", opened.userId);

  if (consumed.error) {
    throw upstreamFailure("Nao foi possivel consumir o codigo de recuperacao.");
  }

  const previousFactorId = await findTotpFactorId(admin, opened.userId);
  if (previousFactorId) {
    await admin.auth.admin.mfa.deleteFactor({
      id: previousFactorId,
      userId: opened.userId,
    });
  }

  const enrollment = await enrollTotp(opened.client);
  return { ...enrollment, remainingRecoveryCodes: remaining.length };
}
