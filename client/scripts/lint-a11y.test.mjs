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

describe('lint-a11y focusable generic container rules', () => {
  it('flags focusable <div> and <span> without role or accessible name', () => {
    const code = `
      export function FocusableContainers({ locked }: { locked: boolean }) {
        return (
          <>
            <div tabIndex={0}>No role or name</div>
            <div tabIndex={locked ? -1 : 0} role="group">Role but no name</div>
            <span tabIndex={0} aria-label="Named only">Name but no role</span>
          </>
        );
      }
    `;
    const violations = lintSourceText(code, 'FocusableContainers.tsx');
    assert.equal(violations.length, 3);
    assert.match(violations[0], /focusable <div> is missing role and accessible name/);
    assert.match(violations[1], /focusable <div> is missing accessible name/);
    assert.match(violations[2], /focusable <span> is missing role/);
  });

  it('passes focusable <div>/<span> with role and accessible name, and ignores tabIndex={-1}', () => {
    const code = `
      export function ValidContainers({ locked }: { locked: boolean }) {
        return (
          <>
            <div tabIndex={-1}>Programmatic focus target</div>
            <div role="group" aria-labelledby="desc-1" tabIndex={locked ? -1 : 0}>
              <p id="desc-1">Kriterium</p>
            </div>
            <span role="button" aria-label="Aktion" tabIndex={0} />
          </>
        );
      }
    `;
    assert.deepEqual(lintSourceText(code, 'ValidContainers.tsx'), []);
  });
});

describe('lint-a11y mandatory FormField rules', () => {
  it('flags FormField labels mentioning erforderlich without required or aria-required', () => {
    const code = `
      export function UnmarkedRequiredFields({ bulk }: { bulk: boolean }) {
        return (
          <>
            <FormField label="Begründung (zwingend erforderlich)">
              <input type="text" />
            </FormField>
            <FormField label={bulk ? 'Gemeinsame Notiz (erforderlich)' : 'Notiz (erforderlich)'}>
              <textarea />
            </FormField>
            <FormField label="Notiz (erforderlich)" required={false}>
              <input type="text" />
            </FormField>
          </>
        );
      }
    `;
    const violations = lintSourceText(code, 'UnmarkedRequiredFields.tsx');
    assert.equal(violations.length, 3);
    assert.match(violations[0], /<FormField> label indicates a required field/);
    assert.match(violations[1], /<FormField> label indicates a required field/);
    assert.match(violations[2], /<FormField> label indicates a required field/);
  });

  it('passes FormField labels mentioning erforderlich when required or aria-required is provided', () => {
    const code = `
      export function MarkedRequiredFields({ isRequired }: { isRequired: boolean }) {
        return (
          <>
            <FormField label="Begründung (zwingend erforderlich)" required>
              <input type="text" />
            </FormField>
            <FormField label="Arbeitsauftrag (zwingend erforderlich)" required={isRequired}>
              <textarea />
            </FormField>
            <FormField label="Freitext (erforderlich)">
              <input type="text" required />
            </FormField>
            <FormField label="Beschreibung (erforderlich)">
              <textarea aria-required="true" />
            </FormField>
            <FormField label="Hinweis (nicht erforderlich)">
              <input type="text" />
            </FormField>
          </>
        );
      }
    `;
    assert.deepEqual(lintSourceText(code, 'MarkedRequiredFields.tsx'), []);
  });
});
