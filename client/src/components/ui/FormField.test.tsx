import React from 'react';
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
});
