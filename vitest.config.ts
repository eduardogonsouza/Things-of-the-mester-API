import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    env: {
      NODE_ENV: "test",
      SUPABASE_URL: "https://exemplo.supabase.co",
      SUPABASE_ANON_KEY: "chave-anon-de-teste",
      SUPABASE_SERVICE_ROLE_KEY: "chave-service-role-de-teste",
      LOG_LEVEL: "silent",
    },
    include: ["src/**/*.test.ts"],
  },
});
