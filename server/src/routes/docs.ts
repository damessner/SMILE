import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { FastifyPluginAsync } from 'fastify';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DEFAULT_DOCS_DIR = path.resolve(__dirname, '../../../docs');

/**
 * Explicit allowlist of user-facing documentation files served under /docs/:filename.
 * Internal operational docs (e.g. SECURITY.md, BACKUP.md) must never be exposed.
 */
export const ALLOWED_DOCS = new Map<string, string>([
  ['SMILE_Benutzerhandbuch.pdf', 'application/pdf'],
  ['SMILE_Bewertungs_Guide.pdf', 'application/pdf'],
  ['support.html', 'text/html; charset=utf-8'],
  ['privacy.html', 'text/html; charset=utf-8'],
]);

export interface DocsRouteOptions {
  docsDir?: string;
}

export const docsRoutes: FastifyPluginAsync<DocsRouteOptions> = async (fastify, options) => {
  const docsDir = path.resolve(options.docsDir ?? DEFAULT_DOCS_DIR);

  fastify.get<{ Params: { filename: string } }>('/:filename', async (request, reply) => {
    const { filename } = request.params;
    const contentType = ALLOWED_DOCS.get(filename);
    if (!contentType) {
      return reply.status(404).send({ error: 'Dokument nicht gefunden.' });
    }

    const filePath = path.join(docsDir, filename);
    let content: Buffer;
    try {
      content = await fs.readFile(filePath);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        return reply.status(404).send({ error: 'Dokument nicht gefunden.' });
      }
      throw error;
    }

    reply.header('Content-Type', contentType);
    reply.header('Cache-Control', 'public, max-age=0, must-revalidate');
    if (contentType === 'application/pdf') {
      reply.header('Content-Disposition', `inline; filename="${filename}"`);
    }
    return reply.send(content);
  });
};
