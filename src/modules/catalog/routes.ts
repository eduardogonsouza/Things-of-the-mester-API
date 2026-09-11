import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import {
  toCatalogEntryDto,
  type CatalogEntryRow,
} from "../../shared/contracts.js";
import { unwrapList } from "../../shared/db.js";
import { authContext, requireAuth } from "../../supabase/middleware.js";

const CATALOG_COLUMNS =
  "id,kind,slug,name,source,owner_id,campaign_id,data,created_at,updated_at";

const CATALOG_KINDS = [
  "origin",
  "class",
  "power",
  "trail",
  "patente",
  "nex",
] as const;

const listQuerySchema = z.object({
  kind: z.enum(CATALOG_KINDS).optional(),
  campaignId: z.string().uuid().optional(),
});

export async function catalogRoutes(app: FastifyInstance): Promise<void> {
  const routes = app.withTypeProvider<ZodTypeProvider>();
  const guard = requireAuth();

  routes.get(
    "/catalog",
    { schema: { querystring: listQuerySchema }, preHandler: guard },
    async (request, reply) => {
      const { supabase } = authContext(request);
      const { kind, campaignId } = request.query;

      const query = supabase.from("catalog_entries").select(CATALOG_COLUMNS);
      if (kind) query.eq("kind", kind);
      if (campaignId) {
        query.or(`campaign_id.is.null,campaign_id.eq.${campaignId}`);
      } else {
        query.is("campaign_id", null);
      }

      const rows = unwrapList(
        await query.order("name", { ascending: true }).returns<CatalogEntryRow[]>(),
        "Catalogo",
      );

      return reply.send({ entries: rows.map(toCatalogEntryDto) });
    },
  );
}
