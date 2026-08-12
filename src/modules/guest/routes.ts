import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import { toCampaignDto, type CampaignRow, type TabletopRow } from "../../shared/contracts.js";
import { unwrap, unwrapRequired } from "../../shared/db.js";
import { conflict } from "../../shared/errors.js";
import { runIdempotent } from "../../shared/idempotency.js";
import { createAdminClient } from "../../supabase/client.js";
import { authContext, requireAuth } from "../../supabase/middleware.js";
import { TABLETOP_COLUMNS } from "../tabletops/routes.js";

const CAMPAIGN_COLUMNS = "id,owner_id,name,description,created_at,updated_at";

const snapshotSchema = z
  .object({ version: z.union([z.literal(1), z.literal(2)]) })
  .passthrough();

const uploadCampaignBodySchema = z.object({
  campaign: z.object({
    id: z.string().uuid().optional(),
    name: z.string().trim().min(1).max(120),
    description: z.string().trim().max(2000).nullable().optional(),
  }),
  tabletops: z
    .array(
      z.object({
        id: z.string().uuid().optional(),
        name: z.string().trim().min(1).max(120),
        snapshot: snapshotSchema,
      }),
    )
    .max(200),
});

const headersSchema = z.object({
  "idempotency-key": z.string().min(8).max(128).optional(),
});

export async function guestRoutes(app: FastifyInstance): Promise<void> {
  const routes = app.withTypeProvider<ZodTypeProvider>();
  const guard = requireAuth("aal2");

  /**
   * Sobe uma campanha inteira criada no modo convidado.
   *
   * As imagens ja devem ter sido enviadas por `/assets/upload` e substituidas
   * no snapshot por referencias `asset://`; aqui trafegam apenas os documentos.
   *
   * O envio e idempotente pelo cabecalho `Idempotency-Key`: se a conexao cair
   * no meio, repetir a mesma chave devolve o resultado ja gravado em vez de
   * duplicar a campanha.
   */
  routes.post(
    "/guest/upload-campaign",
    {
      schema: { body: uploadCampaignBodySchema, headers: headersSchema },
      preHandler: guard,
    },
    async (request, reply) => {
      const { supabase, userId } = authContext(request);
      const { campaign, tabletops } = request.body;

      const result = await runIdempotent({
        admin: createAdminClient(),
        userId,
        key: request.headers["idempotency-key"],
        scope: "guest:upload-campaign",
        requestBody: request.body,
        handler: async () => {
          // O plano pede para nao sobrescrever em silencio uma campanha
          // homonima: o usuario decide se renomeia ou cancela.
          const duplicate = unwrap(
            await supabase
              .from("campaigns")
              .select("id")
              .eq("name", campaign.name)
              .maybeSingle<{ id: string }>(),
            "Campanha",
          );

          if (duplicate) {
            throw conflict(
              `Ja existe uma campanha chamada "${campaign.name}". Escolha outro nome.`,
            );
          }

          const campaignRow = unwrapRequired(
            await supabase
              .from("campaigns")
              .insert({
                ...(campaign.id ? { id: campaign.id } : {}),
                owner_id: userId,
                name: campaign.name,
                description: campaign.description ?? null,
              })
              .select(CAMPAIGN_COLUMNS)
              .maybeSingle<CampaignRow>(),
            "Campanha",
          );

          const now = new Date().toISOString();
          const created: { localId: string | null; id: string; name: string }[] = [];

          for (const tabletop of tabletops) {
            const row = unwrapRequired(
              await supabase
                .from("tabletops")
                .insert({
                  ...(tabletop.id ? { id: tabletop.id } : {}),
                  campaign_id: campaignRow.id,
                  owner_id: userId,
                  name: tabletop.name,
                  snapshot: tabletop.snapshot,
                  revision: 1,
                  snapshot_updated_at: now,
                })
                .select(TABLETOP_COLUMNS)
                .maybeSingle<TabletopRow>(),
              "Mesa",
            );

            created.push({
              localId: tabletop.id ?? null,
              id: row.id,
              name: row.name,
            });
          }

          return {
            campaign: toCampaignDto(campaignRow),
            tabletops: created,
          };
        },
      });

      return reply.status(201).send(result);
    },
  );
}
