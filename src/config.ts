import { config as loadEnvFile } from "dotenv";
import { z } from "zod";

loadEnvFile();

const corsOriginSchema = z.string().transform((value, context) => {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    context.addIssue({
      code: "custom",
      message: "Informe uma origem HTTP(S) valida, sem caminho.",
    });
    return z.NEVER;
  }

  if (
    (url.protocol !== "http:" && url.protocol !== "https:") ||
    url.username.length > 0 ||
    url.password.length > 0 ||
    url.pathname !== "/" ||
    url.search.length > 0 ||
    url.hash.length > 0
  ) {
    context.addIssue({
      code: "custom",
      message: "Use somente a origem HTTP(S), sem credenciais, caminho, query ou hash.",
    });
    return z.NEVER;
  }

  return url.origin;
});

const corsOrigins = (fallback: string) =>
  z
    .string()
    .default(fallback)
    .transform((value) =>
      value
        .split(",")
        .map((entry) => entry.trim())
        .filter((entry) => entry.length > 0),
    )
    .pipe(z.array(corsOriginSchema).min(1).max(20))
    .transform((origins) => [...new Set(origins)]);

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  HOST: z.string().min(1).default("0.0.0.0"),
  PORT: z.coerce.number().int().positive().max(65535).default(3333),
  LOG_LEVEL: z
    .enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"])
    .default("info"),

  CORS_ORIGINS: corsOrigins("http://localhost:5173,http://localhost:4173"),

  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(8).default(0),

  SUPABASE_URL: z.string().url(),
  SUPABASE_ANON_KEY: z.string().min(1),
  SUPABASE_SERVICE_ROLE_KEY: z.string().min(1),
  SUPABASE_STORAGE_BUCKET: z
    .string()
    .regex(/^[a-z0-9][a-z0-9._-]{0,62}[a-z0-9]$|^[a-z0-9]$/)
    .default("user-assets"),

  MAX_ASSET_BYTES: z.coerce.number().int().positive().default(52_428_800),
  MAX_SNAPSHOT_BYTES: z.coerce.number().int().positive().default(26_214_400),
  ACCOUNT_STORAGE_QUOTA_BYTES: z.coerce
    .number()
    .int()
    .positive()
    .default(524_288_000),

  RATE_LIMIT_MAX: z.coerce.number().int().min(10).max(100_000).default(120),
  RATE_LIMIT_WINDOW_MS: z.coerce
    .number()
    .int()
    .min(1_000)
    .max(3_600_000)
    .default(60_000),

  MAX_AUTH_TOKEN_BYTES: z.coerce
    .number()
    .int()
    .min(1_024)
    .max(65_536)
    .default(16_384),
  AUTH_CLOCK_SKEW_SECONDS: z.coerce
    .number()
    .int()
    .min(0)
    .max(300)
    .default(30),
  SENSITIVE_AUTH_MAX_AGE_SECONDS: z.coerce
    .number()
    .int()
    .min(60)
    .max(86_400)
    .default(900),
}).superRefine((value, context) => {
  if (value.SUPABASE_ANON_KEY === value.SUPABASE_SERVICE_ROLE_KEY) {
    context.addIssue({
      code: "custom",
      path: ["SUPABASE_SERVICE_ROLE_KEY"],
      message: "A service role key nao pode ser igual a anon key.",
    });
  }

  if (value.NODE_ENV !== "production") return;

  if (!value.SUPABASE_URL.startsWith("https://")) {
    context.addIssue({
      code: "custom",
      path: ["SUPABASE_URL"],
      message: "Em producao, SUPABASE_URL precisa usar HTTPS.",
    });
  }

  if (value.CORS_ORIGINS.some((origin) => !origin.startsWith("https://"))) {
    context.addIssue({
      code: "custom",
      path: ["CORS_ORIGINS"],
      message: "Em producao, todas as origens CORS precisam usar HTTPS.",
    });
  }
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
