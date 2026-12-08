import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { getContext } from '../_shared/context.js';
import { IdParams } from '../_shared/schemas.js';

const ConventionsQuery = z.object({
  limit: z.coerce.number().int().min(1).max(50).default(10),
  samples: z.coerce.number().int().min(0).max(30).default(10),
});

/**
 * conventions module.
 *   GET /repos/:id/conventions?limit&samples → RepoConventions
 *     (stored rules + top-ranked sample files; 404 for an unknown repo)
 */
export default async function conventionsRoutes(appBase: FastifyInstance) {
  const app = appBase.withTypeProvider<ZodTypeProvider>();
  const { container } = app;

  app.get(
    '/repos/:id/conventions',
    { schema: { params: IdParams, querystring: ConventionsQuery } },
    async (req) => {
      const { workspaceId } = await getContext(container, req);
      return container.conventions.get(workspaceId, req.params.id, req.query);
    },
  );
}
