import type { RequestHandler } from 'express';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { buildOpenApiDocument } from '../openapi/document.js';
import { defineRoutes, type Guards } from './define-routes.js';
import { idParams, pageMeta } from './schemas.js';

const noop: RequestHandler = (_req, _res, next) => {
  next();
};
const guards: Guards = { authenticate: noop, requirePermission: () => noop };

describe('defineRoutes OpenAPI generation', () => {
  it('only emits 400 responses when a route validates params, query, or body', () => {
    const { route, module } = defineRoutes({ basePath: '/items', tag: 'Items', guards });

    route({
      method: 'get',
      path: '/',
      summary: 'No inputs',
      response: z.object({ ok: z.boolean() }),
      handler: () => ({ data: { ok: true } }),
    });

    route({
      method: 'get',
      path: '/:id',
      summary: 'With params',
      request: { params: idParams },
      response: z.object({ id: z.string() }),
      handler: ({ params }) => ({ data: { id: params.id } }),
    });

    const doc = buildOpenApiDocument([module]);
    expect(doc.paths?.['/api/v1/items']?.get?.responses).not.toHaveProperty('400');
    expect(doc.paths?.['/api/v1/items/{id}']?.get?.responses).toHaveProperty('400');
  });

  it('requires meta only on paginated array responses, not plain array responses', () => {
    const itemDto = z.object({ id: z.string() });
    const { route, module } = defineRoutes({ basePath: '/items', tag: 'Items', guards });

    route({
      method: 'get',
      path: '/plain',
      summary: 'Plain list',
      response: z.array(itemDto),
      handler: () => ({ data: [{ id: '1' }] }),
    });

    route({
      method: 'get',
      path: '/paged',
      summary: 'Paged list',
      response: z.array(itemDto),
      paginated: true,
      handler: () => ({ data: [{ id: '1' }], meta: pageMeta(1, 10, 1) }),
    });

    const doc = buildOpenApiDocument([module]);
    const plainSchema =
      doc.paths?.['/api/v1/items/plain']?.get?.responses?.['200']?.content?.['application/json']
        ?.schema;
    const pagedSchema =
      doc.paths?.['/api/v1/items/paged']?.get?.responses?.['200']?.content?.['application/json']
        ?.schema;

    expect(plainSchema).toMatchObject({ required: ['success', 'data'] });
    expect(pagedSchema).toMatchObject({ required: ['success', 'data', 'meta'] });
  });
});
