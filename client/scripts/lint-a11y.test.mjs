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

describe('lint-a11y WCAG 1.4.10 reflow guardrails', () => {
  it('allows responsive 5/6-column grids, fullscreen-modal-shell, and responsive date grids', () => {
    const code = `
      export function ReflowSafeView() {
        return (
          <div className="fullscreen-modal-shell fixed inset-0 flex flex-col h-screen overflow-hidden">
            <div className="grid grid-cols-3 sm:grid-cols-6 gap-2" />
            <MiniBars colsClass="grid-cols-3 sm:grid-cols-5" />
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <input id="d1" type="date" />
            </div>
          </div>
        );
      }
    `;
    assert.deepEqual(lintSourceText(code, 'ReflowSafeView.tsx'), []);
  });

  it('flags unguarded grid-cols-5 and grid-cols-6 in className and colsClass', () => {
    const code = `
      export function FixedGrids() {
        return (
          <div>
            <div className="grid grid-cols-5 gap-1.5" />
            <MiniBars colsClass="grid-cols-6" />
          </div>
        );
      }
    `;
    const violations = lintSourceText(code, 'FixedGrids.tsx');
    assert.equal(violations.length, 2);
    assert.match(violations[0], /unguarded grid-cols-5/);
    assert.match(violations[1], /unguarded grid-cols-6/);
  });

  it('flags h-screen overflow-hidden containers missing fullscreen-modal-shell', () => {
    const code = `
      export function LockedModal() {
        return <div className="fixed inset-0 h-screen overflow-hidden flex flex-col" />;
      }
    `;
    const violations = lintSourceText(code, 'LockedModal.tsx');
    assert.equal(violations.length, 1);
    assert.match(violations[0], /h-screen overflow-hidden without fullscreen-modal-shell/);
  });

  it('flags <input type="date"> inside unguarded grid-cols-2 containers', () => {
    const code = `
      export function SqueezedDatePicker() {
        return (
          <div className="grid grid-cols-2 gap-2">
            <label>
              Datum
              <input type="date" />
            </label>
          </div>
        );
      }
    `;
    const violations = lintSourceText(code, 'SqueezedDatePicker.tsx');
    assert.equal(violations.length, 1);
    assert.match(violations[0], /<input type="date"> inside unguarded grid-cols-2/);
  });
});
