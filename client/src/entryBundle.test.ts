// @vitest-environment node
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import { describe, expect, it } from 'vitest';

const clientRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

describe('Production entry bundle hygiene', () => {
  it('emits a separate vendor-react chunk and excludes tailwind-merge, RELEASES, auth screens, BehaviorTagPicker, and Lernwerkstatt from index-*.js', async () => {
    const result = await build({
      configFile: path.join(clientRoot, 'vite.config.ts'),
      logLevel: 'silent',
      build: {
        write: false,
      },
    });

    const outputs = Array.isArray(result) ? result : [result];
    const chunks = outputs.flatMap((out) =>
      'output' in out ? out.output.filter((item) => item.type === 'chunk') : [],
    );

    const vendorReactChunk = chunks.find((c) => /^assets\/vendor-react-.*\.js$/.test(c.fileName));
    expect(vendorReactChunk, 'Expected a dedicated vendor-react-*.js chunk').toBeDefined();
    expect(vendorReactChunk!.code.length).toBeGreaterThan(50_000);

    const entryChunk = chunks.find((c) => c.isEntry && /^assets\/index-.*\.js$/.test(c.fileName));
    expect(entryChunk, 'Expected an index-*.js entry chunk').toBeDefined();

    const entryCode = entryChunk!.code;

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
  }, 30_000);
});
