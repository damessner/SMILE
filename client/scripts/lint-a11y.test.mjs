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

describe('lint-a11y table, th, and Meter decorative rules', () => {
  it('passes valid <table>, <th>, and <Meter> usages', () => {
    const code = `
      export function AccessibleTableAndMeters({
        tableProps,
        thProps,
      }: {
        tableProps: Record<string, unknown>;
        thProps: Record<string, unknown>;
      }) {
        return (
          <div>
            <table>
              <caption>Grades</caption>
              <thead>
                <tr>
                  <th scope="col">Name</th>
                  <th scope="row">Row</th>
                  <th {...thProps}>Spread</th>
                  <th scope="col" />
                  <th {...thProps} />
                </tr>
              </thead>
            </table>
            <table aria-label="Summary">
              <tbody />
            </table>
            <table aria-labelledby="tbl-heading">
              <tbody />
            </table>
            <table {...tableProps}>
              <tbody />
            </table>
            <table aria-label="Self-closing summary" />
            <table aria-labelledby="tbl-heading" />
            <table {...tableProps} />
            <Meter decorative value={50} />
            <Meter decorative value={50}>
              {null}
              {false}
            </Meter>
            <Meter value={75}>75%</Meter>
            <Meter decorative={false} value={75}>
              75%
            </Meter>
          </div>
        );
      }
    `;
    assert.deepEqual(lintSourceText(code, 'AccessibleTableAndMeters.tsx'), []);
  });

  it('flags paired <table>, <th>, and <Meter decorative> violations', () => {
    const code = `
      export function BadPairedElements() {
        return (
          <div>
            <table>
              <thead>
                <tr>
                  <th>Name</th>
                </tr>
              </thead>
            </table>
            <Meter decorative value={50}>
              <span>50%</span>
            </Meter>
            <Meter decorative={true} children="50%" value={50}></Meter>
          </div>
        );
      }
    `;
    const violations = lintSourceText(code, 'BadPairedElements.tsx');
    assert.equal(violations.length, 4);
    assert.match(violations[0], /<table> without <caption>, aria-label, or aria-labelledby/);
    assert.match(violations[1], /<th> without scope attribute \(use scope="col" or scope="row"\)/);
    assert.match(violations[2], /<Meter decorative> must not contain children/);
    assert.match(violations[3], /<Meter decorative> must not contain children/);
  });

  it('flags self-closing <table>, <th>, and <Meter decorative> violations', () => {
    const code = `
      export function BadSelfClosingElements() {
        return (
          <div>
            <table />
            <th />
            <Meter decorative children="50%" value={50} />
          </div>
        );
      }
    `;
    const violations = lintSourceText(code, 'BadSelfClosingElements.tsx');
    assert.equal(violations.length, 3);
    assert.match(violations[0], /<table> without <caption>, aria-label, or aria-labelledby/);
    assert.match(violations[1], /<th> without scope attribute \(use scope="col" or scope="row"\)/);
    assert.match(violations[2], /<Meter decorative> must not contain children/);
  });

  it('collects multiple paired and self-closing violations in a single file', () => {
    const code = `
      export function MixedViolations() {
        return (
          <div>
            <table>
              <thead>
                <tr>
                  <th>One</th>
                  <th />
                </tr>
              </thead>
            </table>
            <table />
            <Meter decorative value={20}>20%</Meter>
            <Meter decorative={true} children={<span>20%</span>} value={20} />
          </div>
        );
      }
    `;
    const violations = lintSourceText(code, 'MixedViolations.tsx');
    assert.equal(violations.length, 6);
    assert.match(violations[0], /<table> without <caption>, aria-label, or aria-labelledby/);
    assert.match(violations[1], /<th> without scope attribute/);
    assert.match(violations[2], /<th> without scope attribute/);
    assert.match(violations[3], /<table> without <caption>, aria-label, or aria-labelledby/);
    assert.match(violations[4], /<Meter decorative> must not contain children/);
    assert.match(violations[5], /<Meter decorative> must not contain children/);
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

  it('flags <button> elements with text-xs paired with py-0 or py-0.5 without min-h-6, while allowing min-h-6 and non-compact wrapped buttons', () => {
    const code = `
      export function TextXsCompactButtons() {
        return (
          <div>
            <button type="button" className="focus-ring px-2 py-0.5 text-xs font-semibold">
              E-Mail ändern
            </button>
            <button type="button" className="px-2 py-0 text-xs rounded-md">
              Kompakt
            </button>
            <button type="button" className="min-h-6 px-2 py-0.5 text-xs rounded-md">
              Sicher
            </button>
            <button type="button" className="inline-flex items-center gap-1.5 rounded-lg px-1 py-0.5 text-left">
              <span className="px-1.5 py-0.5 text-2xs">1. Jg.</span>
            </button>
          </div>
        );
      }
    `;
    const violations = lintSourceText(code, 'TextXsCompactButtons.tsx');
    assert.equal(violations.length, 2);
    assert.match(violations[0], /text-xs paired with py-0\.5 without min-h-6/);
    assert.match(violations[1], /text-xs paired with py-0 without min-h-6/);
  });

  it('flags <InfoPopover> triggerClassName with explicit sub-24px overrides while allowing compact default triggers', () => {
    const code = `
      export function PopoverTriggers() {
        return (
          <div>
            <InfoPopover
              label="Gültig"
              triggerClassName="px-2 py-0.5 rounded-lg text-2xs font-bold"
              trigger="Stufe +1"
            >
              Details
            </InfoPopover>
            <InfoPopover
              label="Gültig groß"
              triggerClassName="min-h-8 min-w-8 px-2 py-0.5 text-xs"
              trigger="Rückstufung"
            >
              Details
            </InfoPopover>
            <InfoPopover
              label="Zu niedrig"
              triggerClassName="h-5 px-2 text-2xs"
              trigger="Kurz"
            >
              Details
            </InfoPopover>
            <InfoPopover
              label="Min-Height Override"
              triggerClassName="min-h-0 px-2 py-0.5 text-2xs"
              trigger="Reset"
            >
              Details
            </InfoPopover>
            <InfoPopover
              label="Self-closing Override"
              triggerClassName="w-4 h-4 min-w-0 min-h-auto"
              trigger="Winzig"
            />
          </div>
        );
      }
    `;
    const violations = lintSourceText(code, 'PopoverTriggers.tsx');
    assert.equal(violations.length, 3);
    assert.match(violations[0], /<InfoPopover> violates 24x24px target size minimum.*sub-24px height override \(h-5\) in triggerClassName/);
    assert.match(violations[1], /<InfoPopover> violates 24x24px target size minimum.*sub-24px min-height override \(min-h-0\) in triggerClassName/);
    assert.match(
      violations[2],
      /<InfoPopover> violates 24x24px target size minimum.*sub-24px width override \(w-4\).*sub-24px height override \(h-4\).*sub-24px min-width override \(min-w-0\).*sub-24px min-height override \(min-h-auto\)/,
    );
  });
});

describe('lint-a11y hover-only disclosure guardrails', () => {
  it('flags hover:line-clamp-none when focus-within:line-clamp-none is missing', () => {
    const code = `
      export function ClampedCard({ text }: { text: string }) {
        return <p className="line-clamp-2 hover:line-clamp-none">{text}</p>;
      }
    `;
    const violations = lintSourceText(code, 'ClampedCard.tsx');
    assert.equal(violations.length, 1);
    assert.match(violations[0], /hover:line-clamp-none without focus-within:line-clamp-none/);
  });

  it('passes hover:line-clamp-none paired with focus-within:line-clamp-none or group-focus-within:line-clamp-none', () => {
    const code = `
      export function AccessibleClampedCard({ text }: { text: string }) {
        return (
          <div className="group" role="region" aria-label="Notiz" tabIndex={0}>
            <p className="line-clamp-2 hover:line-clamp-none group-focus-within:line-clamp-none">{text}</p>
            <p className="line-clamp-2 hover:line-clamp-none focus-within:line-clamp-none">{text}</p>
          </div>
        );
      }
    `;
    assert.deepEqual(lintSourceText(code, 'AccessibleClampedCard.tsx'), []);
  });

  it('flags empty <span> elements with a title attribute (open/close and self-closing)', () => {
    const code = `
      export function EmptyTitleSpans() {
        return (
          <div>
            <span className="text-critical" title="Hidden explanation">   </span>
            <span title="Self-closing explanation" />
          </div>
        );
      }
    `;
    const violations = lintSourceText(code, 'EmptyTitleSpans.tsx');
    assert.equal(violations.length, 2);
    assert.match(violations[0], /empty <span> with title attribute/);
    assert.match(violations[1], /empty <span> with title attribute/);
  });

  it('allows non-empty <span> elements with text content and explicitly sized decorative dots', () => {
    const code = `
      export function VisibleSpan() {
        return (
          <>
            <span title="Detail">Visible label</span>
            <span className="w-2 h-2 rounded-full bg-positive" aria-hidden="true" />
          </>
        );
      }
    `;
    assert.deepEqual(lintSourceText(code, 'VisibleSpan.tsx'), []);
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

describe('lint-a11y form error linkage rules', () => {
  it('flags input, select, and textarea controls that set aria-invalid without aria-describedby', () => {
    const code = `
      export function UnlinkedInvalidControls({ err }: { err: string | null }) {
        return (
          <form>
            <input id="email" type="email" aria-invalid={Boolean(err) || undefined} />
            <select id="role" aria-invalid="true">
              <option value="a">A</option>
            </select>
            <textarea id="notes" aria-invalid />
            <textarea id="comment" aria-invalid={true}></textarea>
          </form>
        );
      }
    `;
    const violations = lintSourceText(code, 'UnlinkedInvalidControls.tsx');
    assert.equal(violations.length, 4);
    assert.match(violations[0], /<input> sets aria-invalid without aria-describedby/);
    assert.match(violations[1], /<select> sets aria-invalid without aria-describedby/);
    assert.match(violations[2], /<textarea> sets aria-invalid without aria-describedby/);
    assert.match(violations[3], /<textarea> sets aria-invalid without aria-describedby/);
  });

  it('allows aria-invalid when aria-describedby is wired, when wrapped directly in FormField, when using spread props, or when statically false', () => {
    const code = `
      export function ValidInvalidControls({
        err,
        errId,
        controlProps,
      }: {
        err: string | null;
        errId: string;
        controlProps: Record<string, unknown>;
      }) {
        return (
          <form>
            <input
              id="linked-input"
              aria-invalid={Boolean(err) || undefined}
              aria-describedby={err ? errId : undefined}
            />
            <select
              id="linked-select"
              aria-invalid={Boolean(err) || undefined}
              aria-describedby={err ? errId : undefined}
            >
              <option value="a">A</option>
            </select>
            <textarea
              id="linked-textarea"
              aria-invalid={Boolean(err) || undefined}
              aria-describedby={err ? errId : undefined}
            />
            <FormField label="Email" error={err}>
              <input type="email" aria-invalid={Boolean(err) || undefined} />
            </FormField>
            <FormField label="Render prop" error={err}>
              {(fieldProps) => <input {...fieldProps} aria-invalid={Boolean(err) || undefined} />}
            </FormField>
            <input {...controlProps} aria-invalid={Boolean(err) || undefined} />
            <input id="explicit-false" aria-invalid={false} />
            <input id="explicit-false-str" aria-invalid="false" />
          </form>
        );
      }
    `;
    assert.deepEqual(lintSourceText(code, 'ValidInvalidControls.tsx'), []);
  });
});
