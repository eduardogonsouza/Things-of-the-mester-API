import type { SupabaseClient } from "@supabase/supabase-js";
import type { FastifyReply, FastifyRequest } from "fastify";
import { forbidden, unauthorized } from "../shared/errors.js";
import { createAdminClient, createUserClient } from "./client.js";

export type AssuranceLevel = "aal1" | "aal2";

export interface AuthContext {
  userId: string;
  email: string | null;
  accessToken: string;
  aal: AssuranceLevel;

  supabase: SupabaseClient;
}

declare module "fastify" {
  interface FastifyRequest {
    auth?: AuthContext;
  }
}

interface SupabaseJwtClaims {
  aal?: unknown;
}

function readAssuranceLevel(token: string): AssuranceLevel | null {
  const payload = token.split(".")[1];
  if (!payload) return null;

  try {
    const decoded: unknown = JSON.parse(
      Buffer.from(payload, "base64url").toString("utf8"),
    );
    if (typeof decoded !== "object" || decoded === null) return null;

    const { aal } = decoded as SupabaseJwtClaims;
    return aal === "aal1" || aal === "aal2" ? aal : null;
  } catch {
    return null;
  }
}

function readBearerToken(request: FastifyRequest): string {
  const header = request.headers.authorization;
  if (!header) {
    throw unauthorized("Cabecalho Authorization ausente.");
  }

  const [scheme, token] = header.split(" ");
  if (scheme?.toLowerCase() !== "bearer" || !token) {
    throw unauthorized("Cabecalho Authorization malformado.");
  }

  return token;
}

export function requireAuth(minimumAal: AssuranceLevel = "aal1") {
  return async function authGuard(
    request: FastifyRequest,
    _reply: FastifyReply,
  ): Promise<void> {
    const accessToken = readBearerToken(request);

    const { data, error } = await createAdminClient().auth.getUser(accessToken);
    if (error || !data.user) {
      throw unauthorized("Sessao invalida ou expirada.");
    }

    const aal = readAssuranceLevel(accessToken);
    if (!aal) {
      throw unauthorized("Sessao sem nivel de garantia reconhecido.");
    }

    if (minimumAal === "aal2" && aal !== "aal2") {
      throw forbidden(
        "Esta operacao exige a verificacao do codigo do autenticador.",
      );
    }

    request.auth = {
      userId: data.user.id,
      email: data.user.email ?? null,
      accessToken,
      aal,
      supabase: createUserClient(accessToken),
    };
  };
}

export function authContext(request: FastifyRequest): AuthContext {
  if (!request.auth) {
    throw unauthorized();
  }
  return request.auth;
}
