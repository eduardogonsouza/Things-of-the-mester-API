import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // `config.ts` valida o ambiente na importacao e falha sem estas variaveis.
    // Os valores sao sinteticos: nenhum teste desta suite acessa a rede.
    env: {
      NODE_ENV: "test",
      SUPABASE_URL: "https://exemplo.supabase.co",
      SUPABASE_ANON_KEY: "chave-anon-de-teste",
      SUPABASE_SERVICE_ROLE_KEY: "chave-service-role-de-teste",
      CREDENTIAL_ENCRYPTION_KEY:
        "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
      LOG_LEVEL: "silent",
      AUTH_CONSTANT_RESPONSE_MS: "0",
    },
    include: ["src/**/*.test.ts"],
  },
});
