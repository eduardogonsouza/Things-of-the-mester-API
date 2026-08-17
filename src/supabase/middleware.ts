import type { SupabaseClient, User } from "@supabase/supabase-js";
import type { FastifyReply, FastifyRequest } from "fastify";
import { env } from "../config.js";
import {
  mfaRequired,
  reauthenticationRequired,
  unauthorized,
  upstreamFailure,
} from "../shared/errors.js";
import { createAdminClient, createUserClient } from "./client.js";

export type AssuranceLevel = "aal1" | "aal2";

export interface AuthenticationMethod {
  method: string;
  timestamp: number;
}

export interface AuthTokenClaims {
  subject: string;
  assuranceLevel: AssuranceLevel;
  expiresAt: number;
  issuedAt: number;
  sessionId: string | null;
  authenticationMethods: AuthenticationMethod[];
}

export interface AuthContext {
  userId: string;
  email: string | null;
  accessToken: string;
  aal: AssuranceLevel;
  sessionId: string | null;
  authenticatedAt: number | null;
  authenticationMethods: AuthenticationMethod[];
  hasVerifiedMfa: boolean;
  supabase: SupabaseClient;
}

declare module "fastify" {
  interface FastifyRequest {
    auth?: AuthContext;
  }
}

interface SupabaseJwtClaims {
  aal?: unknown;
  amr?: unknown;
  aud?: unknown;
  exp?: unknown;
  iat?: unknown;
  nbf?: unknown;
  role?: unknown;
  session_id?: unknown;
  sub?: unknown;
}

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const JWT_SEGMENT_PATTERN = /^[A-Za-z0-9_-]+$/;

function decodeJsonSegment(segment: string): unknown {
  if (!JWT_SEGMENT_PATTERN.test(segment)) return null;

  try {
    return JSON.parse(Buffer.from(segment, "base64url").toString("utf8")) as unknown;
  } catch {
    return null;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasAuthenticatedAudience(audience: unknown): boolean {
  if (audience === "authenticated") return true;
  return (
    Array.isArray(audience) &&
    audience.some((entry) => entry === "authenticated")
  );
}

function isAuthenticationMethod(value: unknown): value is AuthenticationMethod {
  if (!isRecord(value)) return false;

  return (
    typeof value.method === "string" &&
    value.method.length >= 1 &&
    value.method.length <= 64 &&
    typeof value.timestamp === "number" &&
    Number.isSafeInteger(value.timestamp) &&
    value.timestamp >= 0
  );
}

function readAuthenticationMethods(value: unknown): AuthenticationMethod[] {
  if (!Array.isArray(value)) return [];

  return value
    .filter(isAuthenticationMethod)
    .map(({ method, timestamp }) => ({ method, timestamp }));
}

export function parseBearerAuthorization(header: unknown): string | null {
  if (typeof header !== "string" || header.length > env.MAX_AUTH_TOKEN_BYTES + 7) {
    return null;
  }

  const match = /^Bearer ([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/i.exec(
    header,
  );
  if (!match?.[1] || Buffer.byteLength(match[1], "utf8") > env.MAX_AUTH_TOKEN_BYTES) {
    return null;
  }
  return match[1];
}

export function parseAccessTokenClaims(
  token: string,
  nowSeconds = Math.floor(Date.now() / 1_000),
): AuthTokenClaims | null {
  const segments = token.split(".");
  if (segments.length !== 3) return null;

  const protectedHeader = decodeJsonSegment(segments[0] ?? "");
  const payload = decodeJsonSegment(segments[1] ?? "");
  if (!isRecord(protectedHeader) || !isRecord(payload)) return null;

  const algorithm = protectedHeader.alg;
  if (
    typeof algorithm !== "string" ||
    algorithm.length === 0 ||
    algorithm.toLowerCase() === "none"
  ) {
    return null;
  }

  const claims = payload as SupabaseJwtClaims;
  if (
    typeof claims.sub !== "string" ||
    !UUID_PATTERN.test(claims.sub) ||
    (claims.aal !== "aal1" && claims.aal !== "aal2") ||
    claims.role !== "authenticated" ||
    !hasAuthenticatedAudience(claims.aud) ||
    typeof claims.exp !== "number" ||
    !Number.isSafeInteger(claims.exp) ||
    typeof claims.iat !== "number" ||
    !Number.isSafeInteger(claims.iat)
  ) {
    return null;
  }

  const skew = env.AUTH_CLOCK_SKEW_SECONDS;
  if (
    claims.exp <= nowSeconds - skew ||
    claims.iat > nowSeconds + skew ||
    (claims.nbf !== undefined &&
      (typeof claims.nbf !== "number" ||
        !Number.isSafeInteger(claims.nbf) ||
        claims.nbf > nowSeconds + skew))
  ) {
    return null;
  }

  const authenticationMethods = readAuthenticationMethods(claims.amr);
  if (
    authenticationMethods.some(
      (method) => method.timestamp > nowSeconds + skew,
    )
  ) {
    return null;
  }

  const sessionId =
    typeof claims.session_id === "string" && UUID_PATTERN.test(claims.session_id)
      ? claims.session_id
      : null;

  return {
    subject: claims.sub,
    assuranceLevel: claims.aal,
    expiresAt: claims.exp,
    issuedAt: claims.iat,
    sessionId,
    authenticationMethods,
  };
}

function latestAuthenticationTimestamp(
  methods: AuthenticationMethod[],
): number | null {
  if (methods.length === 0) return null;
  return Math.max(...methods.map((method) => method.timestamp));
}

export function hasVerifiedMfaFactor(user: User): boolean {
  return (
    user.factors?.some((factor) => factor.status === "verified") ?? false
  );
}

function readBearerToken(request: FastifyRequest): string {
  const header = request.headers.authorization;
  if (!header) {
    throw unauthorized("Cabecalho Authorization ausente.");
  }

  const token = parseBearerAuthorization(header);
  if (!token) {
    throw unauthorized("Cabecalho Authorization malformado.");
  }
  return token;
}

function isUpstreamAuthFailure(error: { status?: number } | null): boolean {
  return typeof error?.status === "number" && error.status >= 500;
}

export function requireAuth(minimumAal: AssuranceLevel = "aal1") {
  return async function authGuard(
    request: FastifyRequest,
    _reply: FastifyReply,
  ): Promise<void> {
    const accessToken = readBearerToken(request);
    const claims = parseAccessTokenClaims(accessToken);
    if (!claims) {
      throw unauthorized("Sessao invalida ou expirada.");
    }

    let result: Awaited<ReturnType<SupabaseClient["auth"]["getUser"]>>;
    try {
      result = await createAdminClient().auth.getUser(accessToken);
    } catch {
      throw upstreamFailure("Nao foi possivel validar a sessao no momento.");
    }

    if (isUpstreamAuthFailure(result.error)) {
      throw upstreamFailure("Nao foi possivel validar a sessao no momento.");
    }
    if (
      result.error ||
      !result.data.user ||
      result.data.user.id !== claims.subject ||
      result.data.user.is_anonymous === true
    ) {
      throw unauthorized("Sessao invalida ou expirada.");
    }

    const hasVerifiedMfa = hasVerifiedMfaFactor(result.data.user);
    if (
      (minimumAal === "aal2" || hasVerifiedMfa) &&
      claims.assuranceLevel !== "aal2"
    ) {
      throw mfaRequired();
    }

    request.auth = {
      userId: result.data.user.id,
      email: result.data.user.email ?? null,
      accessToken,
      aal: claims.assuranceLevel,
      sessionId: claims.sessionId,
      authenticatedAt: latestAuthenticationTimestamp(
        claims.authenticationMethods,
      ),
      authenticationMethods: claims.authenticationMethods,
      hasVerifiedMfa,
      supabase: createUserClient(accessToken),
    };
  };
}

export function requireRecentAuthentication(
  request: FastifyRequest,
  maxAgeSeconds = env.SENSITIVE_AUTH_MAX_AGE_SECONDS,
): void {
  const { authenticatedAt } = authContext(request);
  const nowSeconds = Math.floor(Date.now() / 1_000);
  if (
    authenticatedAt === null ||
    authenticatedAt > nowSeconds + env.AUTH_CLOCK_SKEW_SECONDS ||
    nowSeconds - authenticatedAt > maxAgeSeconds
  ) {
    throw reauthenticationRequired();
  }
}

export function authContext(request: FastifyRequest): AuthContext {
  if (!request.auth) {
    throw unauthorized();
  }
  return request.auth;
}
