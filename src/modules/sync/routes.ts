import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import {
  toTabletopDto,
  type TabletopRow,
  type TabletopWithSnapshotRow,
} from "../../shared/contracts.js";
import { unwrap, unwrapRequired } from "../../shared/db.js";
import { conflict, notFound } from "../../shared/errors.js";
import { authContext, requireAuth } from "../../supabase/middleware.js";
import { TABLETOP_COLUMNS } from "../tabletops/routes.js";
import { assertCampaignMaster } from "../members/access.js";

const idParamsSchema = z.object({ id: z.string().uuid() });

const snapshotSchema = z
  .object({ version: z.union([z.literal(1), z.literal(2)]) })
  .passthrough();

const putSnapshotBodySchema = z.object({

  expectedRevision: z.number().int().nonnegative(),
  snapshot: snapshotSchema,
});

export async function syncRoutes(app: FastifyInstance): Promise<void> {
  const routes = app.withTypeProvider<ZodTypeProvider>();
  const guard = requireAuth();

  routes.get(
    "/tabletops/:id/snapshot",
    { schema: { params: idParamsSchema }, preHandler: guard },
    async (request, reply) => {
      const { supabase } = authContext(request);

      const row = unwrapRequired(
        await supabase
          .from("tabletops")
          .select(`${TABLETOP_COLUMNS},snapshot`)
          .eq("id", request.params.id)
          .maybeSingle<TabletopWithSnapshotRow>(),
        "Mesa",
      );

      await assertCampaignMaster(supabase, row.campaign_id);

      return reply.send({
        ...toTabletopDto(row),
        snapshot: row.snapshot ?? null,
      });
    },
  );

routes.put(
    "/tabletops/:id/snapshot",
    {
      schema: { params: idParamsSchema, body: putSnapshotBodySchema },
      preHandler: guard,
    },
    async (request, reply) => {
      const { supabase } = authContext(request);
      const { id } = request.params;
      const { expectedRevision, snapshot } = request.body;
      const now = new Date().toISOString();

      const updated = unwrap(
        await supabase
          .from("tabletops")
          .update({
            snapshot,
            revision: expectedRevision + 1,
            snapshot_updated_at: now,
            updated_at: now,
          })
          .eq("id", id)
          .eq("revision", expectedRevision)
          .select(TABLETOP_COLUMNS)
          .returns<TabletopRow[]>(),
        "Mesa",
      );

      const row = updated?.[0];
      if (row) {
        return reply.send(toTabletopDto(row));
      }

const current = unwrap(
        await supabase
          .from("tabletops")
          .select("revision")
          .eq("id", id)
          .maybeSingle<{ revision: number }>(),
        "Mesa",
      );

      if (!current) {
        throw notFound("Mesa nao encontrada.");
      }

      throw conflict(
        "A mesa foi alterada em outra sessao. Recarregue o snapshot remoto antes de gravar.",
        {
          expectedRevision,
          currentRevision: Number(current.revision),
        },
      );
    },
  );

  routes.post(
    "/tabletops/:id/snapshot/undo",
    { schema: { params: idParamsSchema }, preHandler: guard },
    async (request, reply) => {
      const { supabase } = authContext(request);
      const { id } = request.params;

      const stored = unwrapRequired(
        await supabase
          .from("tabletops")
          .select("revision,previous_snapshot,previous_snapshot_at")
          .eq("id", id)
          .maybeSingle<{
            revision: number;
            previous_snapshot: unknown;
            previous_snapshot_at: string | null;
          }>(),
        "Mesa",
      );

      if (!stored.previous_snapshot) {
        throw notFound("Esta mesa nao tem uma versao anterior guardada.");
      }

      const now = new Date().toISOString();
      const updated = unwrap(
        await supabase
          .from("tabletops")
          .update({
            snapshot: stored.previous_snapshot,
            revision: Number(stored.revision) + 1,
            snapshot_updated_at: now,
            updated_at: now,
          })
          .eq("id", id)
          .eq("revision", stored.revision)
          .select(TABLETOP_COLUMNS)
          .returns<TabletopRow[]>(),
        "Mesa",
      );

      const row = updated?.[0];
      if (!row) {
        throw conflict(
          "A mesa foi alterada em outra sessao. Recarregue antes de desfazer.",
          { expectedRevision: Number(stored.revision) },
        );
      }

      return reply.send(toTabletopDto(row));
    },
  );
}
