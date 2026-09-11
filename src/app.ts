import cors from "@fastify/cors";
import multipart from "@fastify/multipart";
import rateLimit from "@fastify/rate-limit";
import Fastify, { type FastifyInstance } from "fastify";
import {
  serializerCompiler,
  validatorCompiler,
} from "fastify-type-provider-zod";
import { env, isProduction } from "./config.js";
import { assetRoutes } from "./modules/assets/routes.js";
import { campaignRoutes } from "./modules/campaigns/routes.js";
import { guestRoutes } from "./modules/guest/routes.js";
import { catalogRoutes } from "./modules/catalog/routes.js";
import { characterRoutes } from "./modules/characters/routes.js";
import { inviteRoutes } from "./modules/members/invites.js";
import { memberRoutes } from "./modules/members/routes.js";
import { bestiaryRoutes } from "./modules/bestiary/routes.js";
import { libraryRoutes } from "./modules/library/routes.js";
import { profileRoutes } from "./modules/profile/routes.js";
import { syncRoutes } from "./modules/sync/routes.js";
import { tabletopRoutes } from "./modules/tabletops/routes.js";
import { errorHandler } from "./shared/errors.js";

export async function buildApp(): Promise<FastifyInstance> {
  const app = Fastify({
    logger: {
      level: env.LOG_LEVEL,
      redact: {
        paths: [
          "req.headers.authorization",
          "req.headers.cookie",
          "request.headers.authorization",
          "request.headers.cookie",
          "headers.authorization",
          "headers.cookie",
        ],
        censor: "[REDACTED]",
      },
    },

    bodyLimit: env.MAX_SNAPSHOT_BYTES,
    trustProxy: env.TRUST_PROXY_HOPS === 0 ? false : env.TRUST_PROXY_HOPS,
    onProtoPoisoning: "error",
    onConstructorPoisoning: "error",
  });

  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  app.setErrorHandler(errorHandler);

  app.addHook("onSend", async (_request, reply, payload) => {
    void reply.header("Cache-Control", "no-store");
    void reply.header("Pragma", "no-cache");
    void reply.header("Referrer-Policy", "no-referrer");
    void reply.header("X-Content-Type-Options", "nosniff");
    void reply.header("X-Frame-Options", "DENY");
    if (isProduction) {
      void reply.header(
        "Strict-Transport-Security",
        "max-age=31536000; includeSubDomains",
      );
    }
    return payload;
  });

  await app.register(cors, {
    origin: env.CORS_ORIGINS,
    credentials: false,
    methods: ["GET", "POST", "PATCH", "PUT", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization", "Idempotency-Key"],
    exposedHeaders: [
      "RateLimit-Limit",
      "RateLimit-Remaining",
      "RateLimit-Reset",
      "Retry-After",
    ],
    maxAge: 600,
    strictPreflight: true,
  });

  await app.register(rateLimit, {
    max: env.RATE_LIMIT_MAX,
    timeWindow: env.RATE_LIMIT_WINDOW_MS,
    enableDraftSpec: true,
    skipOnError: false,
    onExceeded: (request) => {
      request.log.warn({ route: request.routeOptions.url }, "Rate limit excedido");
    },
  });

  await app.register(multipart, {
    limits: { fileSize: env.MAX_ASSET_BYTES, files: 1 },
  });

  app.get("/", { config: { rateLimit: false } }, async () => ({
    service: "things-of-the-mester-api",
    status: "ok",
    health: "/health",
  }));

  app.get("/health", { config: { rateLimit: false } }, async () => ({
    status: "ok",
    uptimeSeconds: Math.round(process.uptime()),
  }));

  await app.register(profileRoutes);
  await app.register(campaignRoutes);
  await app.register(tabletopRoutes);
  await app.register(syncRoutes);
  await app.register(libraryRoutes);
  await app.register(bestiaryRoutes);
  await app.register(characterRoutes);
  await app.register(memberRoutes);
  await app.register(inviteRoutes);
  await app.register(catalogRoutes);
  await app.register(assetRoutes);
  await app.register(guestRoutes);

  return app;
}
