import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { env } from "../../config.js";
import {
  loginBodySchema,
  recoverMfaBodySchema,
  registerBodySchema,
  verifyTotpBodySchema,
} from "./schemas.js";
import {
  beginLogin,
  recoverMfa,
  registerAccount,
  verifyTotp,
  withConstantTime,
} from "./service.js";

export async function authRoutes(app: FastifyInstance): Promise<void> {
  const routes = app.withTypeProvider<ZodTypeProvider>();

const authRateLimit = {
    rateLimit: {
      max: env.AUTH_RATE_LIMIT_MAX,
      timeWindow: env.AUTH_RATE_LIMIT_WINDOW_MS,
    },
  };

routes.post(
    "/register",
    { schema: { body: registerBodySchema }, config: authRateLimit },
    async (request, reply) => {
      const result = await registerAccount(request.body.email);

      return reply.status(201).send({
        userId: result.userId,
        factorId: result.factorId,
        totpUri: result.totpUri,
        qrCodeSvg: result.qrCodeSvg,
        secret: result.secret,
        recoveryCodes: result.recoveryCodes,
      });
    },
  );

routes.post(
    "/login",
    { schema: { body: loginBodySchema }, config: authRateLimit },
    async (request, reply) => {
      const result = await withConstantTime(() => beginLogin(request.body.email));
      return reply.send(result);
    },
  );

routes.post(
    "/verify-totp",
    { schema: { body: verifyTotpBodySchema }, config: authRateLimit },
    async (request, reply) => {
      const session = await withConstantTime(() =>
        verifyTotp(request.body.email, request.body.code),
      );
      return reply.send({ session });
    },
  );

routes.post(
    "/recover-mfa",
    { schema: { body: recoverMfaBodySchema }, config: authRateLimit },
    async (request, reply) => {
      const result = await withConstantTime(() =>
        recoverMfa(request.body.email, request.body.recoveryCode),
      );

      return reply.send({
        factorId: result.factorId,
        totpUri: result.totpUri,
        qrCodeSvg: result.qrCodeSvg,
        secret: result.secret,
        remainingRecoveryCodes: result.remainingRecoveryCodes,
      });
    },
  );
}
