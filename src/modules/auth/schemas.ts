import { z } from "zod";

export const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .pipe(z.string().email("Informe um e-mail valido.").max(255));

/** Codigos TOTP do Supabase tem 6 digitos; espacos digitados sao ignorados. */
export const totpCodeSchema = z
  .string()
  .transform((value) => value.replace(/\s/g, ""))
  .pipe(z.string().regex(/^\d{6}$/, "O codigo do autenticador tem 6 digitos."));

export const recoveryCodeSchema = z
  .string()
  .trim()
  .min(1, "Informe o codigo de recuperacao.")
  .max(32);

export const registerBodySchema = z.object({
  email: emailSchema,
});

export const loginBodySchema = z.object({
  email: emailSchema,
});

export const verifyTotpBodySchema = z.object({
  email: emailSchema,
  code: totpCodeSchema,
});

export const recoverMfaBodySchema = z.object({
  email: emailSchema,
  recoveryCode: recoveryCodeSchema,
});

export type RegisterBody = z.infer<typeof registerBodySchema>;
export type LoginBody = z.infer<typeof loginBodySchema>;
export type VerifyTotpBody = z.infer<typeof verifyTotpBodySchema>;
export type RecoverMfaBody = z.infer<typeof recoverMfaBodySchema>;
