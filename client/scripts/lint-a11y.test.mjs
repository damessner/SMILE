import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { lintSourceText } from './lint-a11y.mjs';

describe('lint-a11y heading hierarchy rules', () => {
  it('passes valid sequential headings and h2 dialog titles', () => {
    const code = `
      export function SampleView() {
        return (
          <main>
            <h1>Page Title</h1>
            <h2>Section One</h2>
            <h3>Subsection A</h3>
            <h2>Section Two</h2>
            <Dialog labelledBy="sample-modal-title" onClose={() => {}}>
              <h2 id="sample-modal-title">Modal Title</h2>
              <h3>Modal Section</h3>
              <h4>Modal Detail</h4>
            </Dialog>
          </main>
        );
      }
    `;
    assert.deepEqual(lintSourceText(code, 'SampleView.tsx'), []);
  });

  it('flags a heading that skips a level relative to the previous heading in the same component', () => {
    const code = `
      export function SkippedView() {
        return (
          <main>
            <h1>Title</h1>
            <h3>Skipped Section</h3>
          </main>
        );
      }
    `;
    const violations = lintSourceText(code, 'SkippedView.tsx');
    assert.equal(violations.length, 1);
    assert.match(violations[0], /heading <h3> skips level after <h1>/);
  });

  it('does not leak heading levels across separate components in the same file', () => {
    const code = `
      function SubPanel() {
        return <section><h2>Panel</h2></section>;
      }
      export function MainView() {
        return (
          <main>
            <h1>Main</h1>
            <SubPanel />
            <h2>Overview</h2>
          </main>
        );
      }
    `;
    assert.deepEqual(lintSourceText(code, 'MultiComponent.tsx'), []);
  });

  it('flags non-h2 dialog titles referenced by <Dialog labelledBy> (string and identifier)', () => {
    const code = `
      export function BadDialogs() {
        const titleId = 'dynamic-id';
        return (
          <>
            <Dialog labelledBy="bad-h3-title" onClose={() => {}}>
              <h3 id="bad-h3-title">Wrong Heading</h3>
            </Dialog>
            <Dialog labelledBy={titleId} onClose={() => {}}>
              <p id={titleId}>Paragraph Title</p>
            </Dialog>
          </>
        );
      }
    `;
    const violations = lintSourceText(code, 'BadDialogs.tsx');
    assert.equal(violations.length, 2);
    assert.match(violations[0], /dialog title referenced by <Dialog> uses <h3> instead of <h2>/);
    assert.match(violations[1], /dialog title referenced by <Dialog> uses <p> instead of <h2>/);
  });

  it('flags non-h2 dialog titles referenced by role="dialog" and role="alertdialog" aria-labelledby', () => {
    const code = `
      export function NativeRoleDialogs() {
        return (
          <>
            <div role="dialog" aria-labelledby="dlg-title">
              <h3 id="dlg-title">Dialog</h3>
            </div>
            <div role="alertdialog" aria-labelledby="alert-title">
              <h4 id="alert-title">Alert</h4>
            </div>
          </>
        );
      }
    `;
    const violations = lintSourceText(code, 'NativeRoleDialogs.tsx');
    assert.equal(violations.length, 2);
    assert.match(
      violations[0],
      /dialog title referenced by role="dialog" uses <h3> instead of <h2>/,
    );
    assert.match(
      violations[1],
      /dialog title referenced by role="alertdialog" uses <h4> instead of <h2>/,
    );
  });

  it('flags <h1> elements inside <Dialog>, <PrintReportModalShell>, and .map() callbacks', () => {
    const code = `
      export function InvertedHeadings({ items }: { items: string[] }) {
        return (
          <>
            <Dialog labelledBy="ok-title" onClose={() => {}}>
              <h2 id="ok-title">Dialog</h2>
              <h1>Bad Dialog H1</h1>
            </Dialog>
            <PrintReportModalShell title="Report" onPrint={() => {}} onClose={() => {}}>
              <h1>Bad Print H1</h1>
            </PrintReportModalShell>
            <div>
              {items.map((item) => (
                <section key={item}>
                  <h1>{item}</h1>
                </section>
              ))}
            </div>
          </>
        );
      }
    `;
    const violations = lintSourceText(code, 'InvertedHeadings.tsx');
    assert.equal(violations.length, 3);
    assert.match(violations[0], /<h1> inside dialog or PrintReportModalShell/);
    assert.match(violations[1], /<h1> inside dialog or PrintReportModalShell/);
    assert.match(violations[2], /<h1> inside \.map\(\) callback/);
  });
});

describe('lint-a11y status indicator rules', () => {
  it('flags empty title-only status dot spans (self-closing and empty open/close)', () => {
    const code = `
      export function BadDots({ active }: { active: boolean }) {
        return (
          <div>
            <span className="w-2 h-2 rounded-full bg-amber-400 animate-pulse" title="Lehrstoff fehlt" />
            <span className={\`w-2.5 h-2.5 rounded-full \${active ? 'bg-positive' : 'bg-critical'}\`} title="Aktiv"></span>
            <span className="size-2 rounded-full bg-rose-400" title="Anwesenheit fehlt" />
          </div>
        );
      }
    `;
    const violations = lintSourceText(code, 'BadDots.tsx');
    assert.equal(violations.length, 3);
    for (const v of violations) {
      assert.match(v, /empty <span> status dot with title lacks visible or sr-only text/);
    }
  });

  it('allows decorative dots without title and dot spans containing visible or sr-only text', () => {
    const code = `
      export function GoodDots() {
        return (
          <div>
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" aria-hidden="true" />
            <span className="w-2 h-2 rounded-full bg-amber-400" title="Warnung">
              <span className="sr-only">Warnung</span>
            </span>
            <span className="w-5 h-5 rounded-full bg-surface-2" title="Initialen">M</span>
          </div>
        );
      }
    `;
    assert.deepEqual(lintSourceText(code, 'GoodDots.tsx'), []);
  });

  it('flags <StatusIndicator> elements missing a non-empty label prop', () => {
    const code = `
      export function BadStatusIndicators() {
        return (
          <div>
            <StatusIndicator tone="caution" />
            <StatusIndicator label="" tone="error" />
            <StatusIndicator label="   " tone="success" />
            <StatusIndicator label={undefined} tone="info" />
            <StatusIndicator tone="muted"></StatusIndicator>
          </div>
        );
      }
    `;
    const violations = lintSourceText(code, 'BadStatusIndicators.tsx');
    assert.equal(violations.length, 5);
    for (const v of violations) {
      assert.match(v, /<StatusIndicator> requires a non-empty label prop/);
    }
  });

  it('allows <StatusIndicator> with non-empty static or dynamic label props', () => {
    const code = `
      export function GoodStatusIndicators({ count }: { count: number }) {
        return (
          <div>
            <StatusIndicator label="Aktuelle Stunde" labelVisibility="sr-only" />
            <StatusIndicator label={\`\${count}x Lehrstoff fehlt\`} count={count} labelVisibility="sr-only" />
            <StatusIndicator label="Time-Out" count={count} labelVisibility="visible" />
          </div>
        );
      }
    `;
    assert.deepEqual(lintSourceText(code, 'GoodStatusIndicators.tsx'), []);
  });
});
