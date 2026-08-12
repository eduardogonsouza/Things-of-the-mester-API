import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import { toProfileDto, type ProfileRow } from "../../shared/contracts.js";
import { unwrapRequired } from "../../shared/db.js";
import { badRequest, upstreamFailure } from "../../shared/errors.js";
import { createAdminClient } from "../../supabase/client.js";
import { authContext, requireAuth } from "../../supabase/middleware.js";
import { purgeOwnerObjects } from "../assets/storage.js";
import { verifyTotp } from "../auth/service.js";
import { totpCodeSchema } from "../auth/schemas.js";

const PROFILE_COLUMNS = "id,display_name,created_at,updated_at";

const updateProfileBodySchema = z.object({
  displayName: z.string().trim().min(1).max(80).nullable(),
});

const deleteProfileBodySchema = z.object({
  code: totpCodeSchema,
});

export async function profileRoutes(app: FastifyInstance): Promise<void> {
  const routes = app.withTypeProvider<ZodTypeProvider>();
  const guard = requireAuth("aal2");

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

  /**
   * Exclusao da conta.
   *
   * Exige o codigo do autenticador no momento da acao, e nao apenas uma sessao
   * AAL2 aberta ha horas. A ordem importa: os arquivos do Storage saem antes,
   * porque a cascata do banco apaga as linhas de `assets` e depois nao haveria
   * como descobrir quais objetos ficaram orfaos.
   */
  routes.delete(
    "/profile",
    { schema: { body: deleteProfileBodySchema }, preHandler: guard },
    async (request, reply) => {
      const { userId, email } = authContext(request);

      if (!email) {
        throw badRequest("A conta nao possui e-mail associado.");
      }

      await verifyTotp(email, request.body.code);

      const admin = createAdminClient();
      await purgeOwnerObjects(admin, userId);

      const { error } = await admin.auth.admin.deleteUser(userId);
      if (error) {
        throw upstreamFailure("Nao foi possivel excluir a conta.");
      }

      return reply.status(204).send();
    },
  );
}
