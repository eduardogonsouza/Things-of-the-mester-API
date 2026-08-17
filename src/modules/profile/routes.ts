import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import { toProfileDto, type ProfileRow } from "../../shared/contracts.js";
import { unwrapRequired } from "../../shared/db.js";
import { badRequest, upstreamFailure } from "../../shared/errors.js";
import { createAdminClient } from "../../supabase/client.js";
import {
  authContext,
  requireAuth,
  requireRecentAuthentication,
} from "../../supabase/middleware.js";
import {
  listOwnerObjectPaths,
  removeOwnerObjectPaths,
} from "../assets/storage.js";

const PROFILE_COLUMNS = "id,display_name,created_at,updated_at";

const updateProfileBodySchema = z.object({
  displayName: z.string().trim().min(1).max(80).nullable(),
});

const deleteProfileBodySchema = z.object({
  confirmEmail: z
    .string()
    .trim()
    .toLowerCase()
    .pipe(z.string().email("Informe um e-mail valido.").max(254)),
});

export async function profileRoutes(app: FastifyInstance): Promise<void> {
  const routes = app.withTypeProvider<ZodTypeProvider>();
  const guard = requireAuth("aal1");

  routes.get("/profile", { preHandler: guard }, async (request, reply) => {
    const { supabase, userId } = authContext(request);

    const row = unwrapRequired(
      await supabase
        .from("profiles")
        .select(PROFILE_COLUMNS)
        .eq("id", userId)
        .maybeSingle<ProfileRow>(),
      "Perfil",
    );

    return reply.send(toProfileDto(row));
  });

  routes.patch(
    "/profile",
    { schema: { body: updateProfileBodySchema }, preHandler: guard },
    async (request, reply) => {
      const { supabase, userId } = authContext(request);

      const row = unwrapRequired(
        await supabase
          .from("profiles")
          .update({
            display_name: request.body.displayName,
            updated_at: new Date().toISOString(),
          })
          .eq("id", userId)
          .select(PROFILE_COLUMNS)
          .maybeSingle<ProfileRow>(),
        "Perfil",
      );

      return reply.send(toProfileDto(row));
    },
  );

  routes.delete(
    "/profile",
    { schema: { body: deleteProfileBodySchema }, preHandler: guard },
    async (request, reply) => {
      const { userId, email } = authContext(request);
      requireRecentAuthentication(request);

      if (!email) {
        throw badRequest("A conta nao possui e-mail associado.");
      }

      if (request.body.confirmEmail !== email.trim().toLowerCase()) {
        throw badRequest("O e-mail informado nao confere com o da conta.");
      }

      const admin = createAdminClient();
      const objectPaths = await listOwnerObjectPaths(admin, userId);

      const { error } = await admin.auth.admin.deleteUser(userId);
      if (error) {
        throw upstreamFailure("Nao foi possivel excluir a conta.");
      }

      try {
        await removeOwnerObjectPaths(admin, objectPaths);
      } catch (error) {
        request.log.error(
          { err: error, ownerId: userId, objectCount: objectPaths.length },
          "Conta excluida, mas a limpeza do Storage ficou pendente",
        );
      }

      return reply.status(204).send();
    },
  );
}
