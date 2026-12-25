// @vitest-environment node
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { build } from 'vite';
import { describe, expect, it } from 'vitest';

const clientRoot = path.resolve(import.meta.dirname, '..');
const MAX_ENTRY_GZIP_BYTES = 45_000;

describe('Production entry bundle hygiene', () => {
  it('emits separate vendor-react, Schulalltag, and WebUntisOutboxDrawer chunks and enforces entry exclusions and gzip ceiling', async () => {
    const previousNodeEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    let result: Awaited<ReturnType<typeof build>>;
    try {
      result = await build({
        configFile: path.join(clientRoot, 'vite.config.ts'),
        mode: 'production',
        logLevel: 'silent',
        build: {
          write: false,
        },
      });
    } finally {
      if (previousNodeEnv === undefined) {
        delete process.env.NODE_ENV;
      } else {
        process.env.NODE_ENV = previousNodeEnv;
      }
    }

    const outputs = Array.isArray(result) ? result : [result];
    const chunks = outputs.flatMap((out) =>
      'output' in out ? out.output.filter((item) => item.type === 'chunk') : [],
    );

    const vendorReactChunk = chunks.find((c) => /^assets\/vendor-react-.*\.js$/.test(c.fileName));
    expect(vendorReactChunk, 'Expected a dedicated vendor-react-*.js chunk').toBeDefined();
    expect(vendorReactChunk!.code.length).toBeGreaterThan(50_000);

    const schulalltagChunk = chunks.find((c) => /^assets\/Schulalltag-.*\.js$/.test(c.fileName));
    expect(schulalltagChunk, 'Expected a dedicated Schulalltag-*.js chunk').toBeDefined();

    const webUntisOutboxChunk = chunks.find((c) =>
      /^assets\/WebUntisOutboxDrawer-.*\.js$/.test(c.fileName),
    );
    expect(
      webUntisOutboxChunk,
      'Expected a dedicated WebUntisOutboxDrawer-*.js chunk',
    ).toBeDefined();

    const entryChunk = chunks.find((c) => c.isEntry && /^assets\/index-.*\.js$/.test(c.fileName));
    expect(entryChunk, 'Expected an index-*.js entry chunk').toBeDefined();

    const entryCode = entryChunk!.code;
    const entryGzipBytes = gzipSync(entryCode).byteLength;
    expect(
      entryGzipBytes,
      `Expected entry chunk gzip size (${entryGzipBytes} B) to stay below ${MAX_ENTRY_GZIP_BYTES} B`,
    ).toBeLessThan(MAX_ENTRY_GZIP_BYTES);

    // Guard against tailwind-merge re-entering the bundle
    expect(entryCode).not.toContain('tailwind-merge');
    expect(entryCode).not.toContain('createTailwindMerge');

    // Guard against the RELEASES changelog array re-entering the entry bundle
    expect(entryCode).not.toContain('Klassen-Schnellwahl & Änderungsinfos');
    expect(entryCode).not.toContain('Sicherheits-Review & Stabilität');

    // Guard against lazy-loaded / split modules re-entering the entry bundle
    expect(entryCode).not.toContain('Schulweite Verhaltenstags');
    expect(entryCode).not.toContain('Lernwerkstatt – Aktive Time-Out');
    expect(entryCode).not.toContain('Das bisherige Startpasswort gilt für mehrere Konten');
    expect(entryCode).not.toContain('Lernwerkstatt-Verlauf');
    expect(entryCode).not.toContain('lernwerkstatt_verlauf_');
    expect(entryCode).not.toContain('Zurück in die Klasse');
    expect(entryCode).not.toContain('Warteschlange schließen');
    expect(entryCode).not.toContain('Lokal auf diesem Gerät gespeichert · Übersteht Neuladen');
    expect(entryCode).not.toContain('Auswahl aufheben');
    expect(entryCode).not.toContain('Notiz bearbeiten');
    expect(entryCode).not.toContain('Klassenbuch-Spiegelung auf dem Server');
    expect(entryCode).not.toContain('WebUntis-Synchronisation schließen');
    expect(entryCode).not.toContain('Rang (Meister → Lehrling)');
    expect(entryCode).not.toContain('smile_single_key_shortcuts');
  }, 30_000);
});
