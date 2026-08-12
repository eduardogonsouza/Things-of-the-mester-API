import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { env } from "../config.js";

/**
 * O backend nunca guarda sessao em disco nem renova tokens sozinho: cada
 * requisicao carrega o proprio JWT.
 */
const statelessAuth = {
  autoRefreshToken: false,
  persistSession: false,
  detectSessionInUrl: false,
} as const;

let cachedAdminClient: SupabaseClient | null = null;

/**
 * Cliente com `service_role`. Ignora RLS por completo.
 *
 * Use apenas onde o usuario ainda nao tem sessao ou onde a operacao e
 * administrativa: criar conta, ler `user_credentials`, gerenciar fatores MFA,
 * excluir conta. Para qualquer leitura ou escrita em nome do usuario, prefira
 * `createUserClient`, que passa pela RLS.
 */
export function createAdminClient(): SupabaseClient {
  cachedAdminClient ??= createClient(
    env.SUPABASE_URL,
    env.SUPABASE_SERVICE_ROLE_KEY,
    { auth: statelessAuth },
  );
  return cachedAdminClient;
}

/**
 * Cliente com a chave publica agindo em nome do usuario. Toda consulta
 * atravessa a RLS, entao o isolamento entre contas continua garantido pelo
 * banco mesmo que uma rota esqueca de filtrar por owner.
 */
export function createUserClient(accessToken: string): SupabaseClient {
  return createClient(env.SUPABASE_URL, env.SUPABASE_ANON_KEY, {
    auth: statelessAuth,
    global: { headers: { Authorization: `Bearer ${accessToken}` } },
  });
}

/**
 * Cliente anonimo e isolado, usado nos fluxos de autenticacao que precisam
 * carregar uma sessao com `setSession` antes de chamar a API de MFA.
 * Sempre devolve uma instancia nova para nao vazar sessao entre requisicoes.
 */
export function createAnonClient(): SupabaseClient {
  return createClient(env.SUPABASE_URL, env.SUPABASE_ANON_KEY, {
    auth: statelessAuth,
  });
}
