import { config as loadEnvFile } from "dotenv";
import { z } from "zod";

loadEnvFile();

/** Le uma variavel com valores separados por virgula, ja sem espacos e vazios. */
const csvList = (fallback: string) =>
  z
    .string()
    .default(fallback)
    .transform((value) =>
      value
        .split(",")
        .map((entry) => entry.trim())
        .filter((entry) => entry.length > 0),
    )
    .pipe(z.array(z.string()).min(1));

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  HOST: z.string().min(1).default("0.0.0.0"),
  PORT: z.coerce.number().int().positive().max(65535).default(3333),
  LOG_LEVEL: z
    .enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"])
    .default("info"),

  CORS_ORIGINS: csvList("http://localhost:5173,http://localhost:4173"),

  SUPABASE_URL: z.string().url(),
  SUPABASE_ANON_KEY: z.string().min(1),
  SUPABASE_SERVICE_ROLE_KEY: z.string().min(1),
  SUPABASE_STORAGE_BUCKET: z.string().min(1).default("user-assets"),

  // 32 bytes em hexadecimal, exigidos pelo AES-256-GCM.
  CREDENTIAL_ENCRYPTION_KEY: z
    .string()
    .regex(
      /^[0-9a-fA-F]{64}$/,
      "CREDENTIAL_ENCRYPTION_KEY precisa ter 64 caracteres hexadecimais (32 bytes)",
    ),

  MAX_ASSET_BYTES: z.coerce.number().int().positive().default(52_428_800),
  MAX_SNAPSHOT_BYTES: z.coerce.number().int().positive().default(26_214_400),
  ACCOUNT_STORAGE_QUOTA_BYTES: z.coerce
    .number()
    .int()
    .positive()
    .default(524_288_000),

  RATE_LIMIT_MAX: z.coerce.number().int().positive().default(120),
  RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(60_000),
  AUTH_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(10),
  AUTH_RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(60_000),
  AUTH_CONSTANT_RESPONSE_MS: z.coerce.number().int().nonnegative().default(600),
});

export type Env = z.infer<typeof envSchema>;

function readEnv(): Env {
  const parsed = envSchema.safeParse(process.env);

  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `  - ${issue.path.join(".") || "(raiz)"}: ${issue.message}`)
      .join("\n");

    throw new Error(
      `Configuracao de ambiente invalida. Copie .env.example para .env e preencha os valores.\n${details}`,
    );
  }

  return parsed.data;
}

export const env = readEnv();

export const isProduction = env.NODE_ENV === "production";
