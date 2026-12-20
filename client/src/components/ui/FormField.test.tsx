import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { FormField } from './FormField';

describe('FormField', () => {
  it('links a generated useId() between label htmlFor and direct control id', () => {
    render(
      <FormField label="Schülername">
        <input type="text" />
      </FormField>,
    );

    const input = screen.getByLabelText('Schülername');
    expect(input.tagName).toBe('INPUT');
    expect(input.id).toBeTruthy();

    const label = screen.getByText('Schülername');
    expect(label).toHaveAttribute('for', input.id);
  });

  it('respects an explicit id prop when provided', () => {
    render(
      <FormField label="Klasse" id="custom-class-select">
        <select>
          <option value="1a">1a</option>
        </select>
      </FormField>,
    );

    const select = screen.getByLabelText('Klasse');
    expect(select).toHaveAttribute('id', 'custom-class-select');
  });

  it('applies sr-only when visuallyHiddenLabel is set while preserving accessible name', () => {
    render(
      <FormField label="Suche" visuallyHiddenLabel>
        <input type="text" placeholder="Suchen..." />
      </FormField>,
    );

    const label = screen.getByText('Suche');
    expect(label).toHaveClass('sr-only');
    expect(screen.getByLabelText('Suche')).toBeInTheDocument();
  });

  it('wires hint and error via aria-describedby and sets aria-invalid on error', () => {
    render(
      <FormField
        label="E-Mail"
        hint="Nur Schuladressen erlaubt"
        error="Bitte gültige Adresse eingeben"
      >
        <input type="email" />
      </FormField>,
    );

    const input = screen.getByLabelText('E-Mail');
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(input).toHaveAccessibleDescription(
      'Bitte gültige Adresse eingeben Nur Schuladressen erlaubt',
    );
    expect(screen.getByRole('alert')).toHaveTextContent('Bitte gültige Adresse eingeben');
  });

  it('supports render-prop children for controls wrapped in icon containers', () => {
    render(
      <FormField label="Kurznotiz" hint="Wird als grüne Karte gespeichert">
        {(fieldProps) => (
          <div data-testid="wrapper">
            <input {...fieldProps} type="text" />
          </div>
        )}
      </FormField>,
    );

    const input = screen.getByLabelText('Kurznotiz');
    expect(input).toHaveAccessibleDescription('Wird als grüne Karte gespeichert');
  });

  it('forwards required and aria-required="true" to direct child controls without overwriting existing attributes', () => {
    render(
      <>
        <FormField label="Pflichtnotiz" required>
          <input type="text" placeholder="Bitte ausfüllen" />
        </FormField>
        <FormField label="Benutzerdefiniert" required>
          <input type="text" required={false} aria-required="false" />
        </FormField>
      </>,
    );

    const requiredInput = screen.getByLabelText('Pflichtnotiz');
    expect(requiredInput).toBeRequired();
    expect(requiredInput).toHaveAttribute('aria-required', 'true');
    expect(requiredInput).toHaveAttribute('placeholder', 'Bitte ausfüllen');

    const preservedInput = screen.getByLabelText('Benutzerdefiniert');
    expect(preservedInput).not.toBeRequired();
    expect(preservedInput).toHaveAttribute('aria-required', 'false');
  });

  it('forwards required and aria-required="true" to render-prop controls', () => {
    render(
      <FormField label="Render-Prop Pflichtfeld" required>
        {(fieldProps) => (
          <div>
            <textarea {...fieldProps} />
          </div>
        )}
      </FormField>,
    );

    const textarea = screen.getByLabelText('Render-Prop Pflichtfeld');
    expect(textarea).toBeRequired();
    expect(textarea).toHaveAttribute('aria-required', 'true');
  });
});
