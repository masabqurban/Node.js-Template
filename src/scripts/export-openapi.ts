import { writeFile } from 'node:fs/promises';

import { buildAppModules } from '../app.js';
import { parseConfig } from '../config/env.js';
import { createContainer } from '../container.js';
import { buildOpenApiDocument } from '../shared/openapi/document.js';

/**
 * Writes openapi.json without starting a server. Use it to generate typed API
 * clients (openapi-typescript, orval…) or to publish the docs.
 */
const config = parseConfig({
  ...process.env,
  NODE_ENV: 'production',
  API_DOCS_ENABLED: 'true',
  LOG_LEVEL: 'silent',
  JWT_ACCESS_SECRET: process.env.JWT_ACCESS_SECRET ?? 'x'.repeat(32),
});

const container = createContainer(config);
try {
  const document = buildOpenApiDocument(buildAppModules(container));
  await writeFile('openapi.json', `${JSON.stringify(document, null, 2)}\n`);
  console.log('Wrote openapi.json');
} finally {
  await container.dispose();
}
