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

describe('lint-a11y WCAG 2.5.8 target size rules', () => {
  it('passes buttons and checkboxes that enforce at least 24x24px targets', () => {
    const code = `
      export function AccessibleTargets() {
        return (
          <div>
            <button
              type="button"
              role="checkbox"
              aria-checked={false}
              aria-label="Auswählen"
              className="focus-ring min-w-6 min-h-6 w-6 h-6 border border-(--field-border)"
            />
            <button
              type="button"
              className="focus-ring min-h-6 px-2 py-0.5 text-2xs rounded-md"
            >
              Heute
            </button>
            <button
              type="button"
              className="focus-ring min-h-[24px] px-2 py-0 text-2xs rounded-md"
            >
              Kompakt
            </button>
            <button
              type="button"
              aria-label="Schließen"
              className="min-w-6 min-h-6 w-5 h-5"
            >
              <X />
            </button>
          </div>
        );
      }
    `;
    assert.deepEqual(lintSourceText(code, 'AccessibleTargets.tsx'), []);
  });

  it('flags role="checkbox" elements with fixed sub-24px dimensions without min-w-6/min-h-6', () => {
    const code = `
      export function SmallCheckboxes() {
        return (
          <div>
            <button
              type="button"
              role="checkbox"
              aria-checked={false}
              aria-label="Klein"
              className="w-5 h-5 border border-(--field-border)"
            />
            <div
              role="checkbox"
              aria-checked={true}
              aria-label="Winzig"
              className="size-4 border border-(--field-border)"
            />
          </div>
        );
      }
    `;
    const violations = lintSourceText(code, 'SmallCheckboxes.tsx');
    assert.equal(violations.length, 2);
    assert.match(violations[0], /violates 24x24px target size minimum.*sub-24px width \(w-5\).*sub-24px height \(h-5\)/);
    assert.match(violations[1], /violates 24x24px target size minimum.*sub-24px width \(size-4\).*sub-24px height \(size-4\)/);
  });

  it('flags <button> elements with text-2xs paired with py-0 or py-0.5 without min-h-6', () => {
    const code = `
      export function CompactButtons() {
        return (
          <div>
            <button type="button" className="px-2 py-0.5 text-2xs rounded-md">
              Heute
            </button>
            <button type="button" className="px-2 py-0 text-2xs rounded-full">
              Anwesenheit fehlt
            </button>
          </div>
        );
      }
    `;
    const violations = lintSourceText(code, 'CompactButtons.tsx');
    assert.equal(violations.length, 2);
    assert.match(violations[0], /text-2xs paired with py-0\.5 without min-h-6/);
    assert.match(violations[1], /text-2xs paired with py-0 without min-h-6/);
  });

  it('flags <button> elements with fixed sub-24px width or height classes', () => {
    const code = `
      export function TinyIconButtons() {
        return (
          <div>
            <button type="button" aria-label="Leeren" className="w-5 h-5">
              <X />
            </button>
            <button type="button" aria-label="Mini" className="w-[22px] h-[22px]">
              <X />
            </button>
          </div>
        );
      }
    `;
    const violations = lintSourceText(code, 'TinyIconButtons.tsx');
    assert.equal(violations.length, 2);
    assert.match(violations[0], /sub-24px width \(w-5\)/);
    assert.match(violations[1], /sub-24px width \(w-\[22px\]\)/);
  });
});
