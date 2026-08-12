import cors from "@fastify/cors";
import multipart from "@fastify/multipart";
import rateLimit from "@fastify/rate-limit";
import Fastify, { type FastifyInstance } from "fastify";
import {
  serializerCompiler,
  validatorCompiler,
} from "fastify-type-provider-zod";
import { env } from "./config.js";
import { assetRoutes } from "./modules/assets/routes.js";
import { authRoutes } from "./modules/auth/routes.js";
import { campaignRoutes } from "./modules/campaigns/routes.js";
import { guestRoutes } from "./modules/guest/routes.js";
import { libraryRoutes } from "./modules/library/routes.js";
import { profileRoutes } from "./modules/profile/routes.js";
import { syncRoutes } from "./modules/sync/routes.js";
import { tabletopRoutes } from "./modules/tabletops/routes.js";
import { errorHandler } from "./shared/errors.js";

export async function buildApp(): Promise<FastifyInstance> {
  const app = Fastify({
    logger: { level: env.LOG_LEVEL },
    // Vale para corpos JSON: o maior deles e o snapshot de uma mesa.
    bodyLimit: env.MAX_SNAPSHOT_BYTES,
    trustProxy: true,
  });

  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  app.setErrorHandler(errorHandler);

  await app.register(cors, {
    origin: env.CORS_ORIGINS,
    credentials: true,
    methods: ["GET", "POST", "PATCH", "PUT", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization", "Idempotency-Key"],
  });

  await app.register(rateLimit, {
    max: env.RATE_LIMIT_MAX,
    timeWindow: env.RATE_LIMIT_WINDOW_MS,
  });

  await app.register(multipart, {
    limits: { fileSize: env.MAX_ASSET_BYTES, files: 1 },
  });

  app.get("/health", { config: { rateLimit: false } }, async () => ({
    status: "ok",
    uptimeSeconds: Math.round(process.uptime()),
  }));

  await app.register(authRoutes, { prefix: "/auth" });
  await app.register(profileRoutes);
  await app.register(campaignRoutes);
  await app.register(tabletopRoutes);
  await app.register(syncRoutes);
  await app.register(libraryRoutes);
  await app.register(assetRoutes);
  await app.register(guestRoutes);

  return app;
}
