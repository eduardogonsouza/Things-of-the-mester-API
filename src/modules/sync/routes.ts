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

const idParamsSchema = z.object({ id: z.string().uuid() });

/**
 * O backend nao revalida o documento campo a campo.
 *
 * A normalizacao completa vive em `model.ts` no frontend e roda tanto ao salvar
 * quanto ao carregar; duplicar aquelas centenas de regras aqui criaria duas
 * fontes de verdade que divergiriam na primeira mudanca de formato. O que o
 * servidor garante e: tamanho maximo do corpo (`MAX_SNAPSHOT_BYTES`), formato
 * JSON de objeto, versao conhecida, e isolamento por RLS.
 */
const snapshotSchema = z
  .object({ version: z.union([z.literal(1), z.literal(2)]) })
  .passthrough();

const putSnapshotBodySchema = z.object({
  /** Revisao que o cliente acredita ser a atual. Zero para a primeira gravacao. */
  expectedRevision: z.number().int().nonnegative(),
  snapshot: snapshotSchema,
});

export async function syncRoutes(app: FastifyInstance): Promise<void> {
  const routes = app.withTypeProvider<ZodTypeProvider>();
  const guard = requireAuth("aal2");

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

      return reply.send({
        ...toTabletopDto(row),
        snapshot: row.snapshot ?? null,
      });
    },
  );

  /**
   * Grava o snapshot com concorrencia otimista.
   *
   * O `eq("revision", expectedRevision)` transforma a escrita em um
   * compare-and-swap: o Postgres resolve tudo em um unico UPDATE, entao duas
   * abas gravando ao mesmo tempo nao se sobrescrevem em silencio. Zero linha
   * afetada significa que outra sessao avancou a revisao antes desta.
   */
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

      // Nenhuma linha mudou: ou a mesa nao existe para este usuario, ou a
      // revisao esperada ficou para tras.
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
}
