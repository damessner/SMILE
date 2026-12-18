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

describe('lint-a11y active opacity contrast rules', () => {
  it('flags opacity-50 and opacity-60 on interactive containers and active text elements', () => {
    const code = `
      export function DimmedControls({ multiSelectMode, isAbsent }: { multiSelectMode: boolean; isAbsent: boolean }) {
        return (
          <div>
            <div className={isAbsent ? 'opacity-60' : ''}>
              <span>Noah Abwesend</span>
            </div>
            <div className={multiSelectMode ? 'opacity-50' : ''}>
              <button type="button">Grün</button>
            </div>
            <span className="tabular opacity-70">12</span>
            <p className="text-2xs opacity-80">Hinweis</p>
          </div>
        );
      }
    `;
    const violations = lintSourceText(code, 'DimmedControls.tsx');
    assert.equal(violations.length, 4);
    assert.match(violations[0], /opacity-60/);
    assert.match(violations[1], /opacity-50/);
    assert.match(violations[2], /opacity-70/);
    assert.match(violations[3], /opacity-80/);
  });

  it('allows disabled:opacity-*, aria-hidden="true" elements, opacity-0, and opacity-100', () => {
    const code = `
      export function AllowedOpacity({ hidden }: { hidden: boolean }) {
        return (
          <div>
            <button type="button" disabled className="disabled:opacity-40 disabled:cursor-not-allowed">
              Speichern
            </button>
            <span aria-hidden="true" className="opacity-60">
              0
            </span>
            <div aria-hidden="true">
              <span className="opacity-75">Dekorativ</span>
            </div>
            <div className={hidden ? 'opacity-0' : 'opacity-100'}>
              <span>Sichtbar</span>
            </div>
          </div>
        );
      }
    `;
    assert.deepEqual(lintSourceText(code, 'AllowedOpacity.tsx'), []);
  });
});
