import React, { useId } from 'react';

export interface FormFieldControlProps {
  id: string;
  'aria-describedby'?: string;
  'aria-invalid'?: true;
  required?: true;
  'aria-required'?: true;
}

export interface FormFieldProps {
  /** Label text or node rendered inside `<label htmlFor={id}>`. */
  label: React.ReactNode;
  /** Optional explicit id for the control; defaults to a unique React `useId()`. */
  id?: string;
  /** Visually hides the label with `sr-only` for compact toolbars or inline inputs. */
  visuallyHiddenLabel?: boolean;
  /** Marks the control as required by forwarding `required` and `aria-required="true"`. */
  required?: boolean;
  /** Optional helper text linked to the control via `aria-describedby`. */
  hint?: React.ReactNode;
  /** Optional error text linked via `aria-describedby` and sets `aria-invalid`. */
  error?: React.ReactNode;
  /** Optional trailing content rendered next to the visible label (e.g. a status badge). */
  labelAside?: React.ReactNode;
  /** Extra classes for the outer wrapper container. */
  className?: string;
  /** Extra classes for the `<label>` element. */
  labelClassName?: string;
  /** Extra classes for the hint text. */
  hintClassName?: string;
  /** Extra classes for the error text. */
  errorClassName?: string;
  /** Either a direct form control element or a render function receiving control props. */
  children:
    | React.ReactElement<Record<string, unknown>>
    | ((controlProps: FormFieldControlProps) => React.ReactNode);
}

/**
 * Accessible form field wrapper: guarantees a `<label htmlFor={id}>` link using
 * React 19 `useId()` and wires optional `hint` / `error` text via `aria-describedby`.
 */
export const FormField: React.FC<FormFieldProps> = ({
  label,
  id,
  visuallyHiddenLabel = false,
  required = false,
  hint,
  error,
  labelAside,
  className,
  labelClassName = 'block text-sm font-semibold text-on-surface-variant',
  hintClassName = 'text-2xs text-on-surface-variant',
  errorClassName = 'text-2xs text-critical',
  children,
}) => {
  const generatedId = useId();
  const controlId = id ?? generatedId;
  const hintId = hint ? `${controlId}-hint` : undefined;
  const errorId = error ? `${controlId}-error` : undefined;
  const describedBy = [errorId, hintId].filter(Boolean).join(' ') || undefined;

  const controlProps: FormFieldControlProps = {
    id: controlId,
    ...(describedBy ? { 'aria-describedby': describedBy } : {}),
    ...(error ? { 'aria-invalid': true as const } : {}),
    ...(required ? { required: true as const, 'aria-required': true as const } : {}),
  };

  let renderedControl: React.ReactNode;
  if (typeof children === 'function') {
    renderedControl = children(controlProps);
  } else {
    const existingDescribedBy =
      typeof children.props['aria-describedby'] === 'string'
        ? children.props['aria-describedby']
        : undefined;
    const mergedDescribedBy =
      [existingDescribedBy, describedBy].filter(Boolean).join(' ') || undefined;
    renderedControl = React.cloneElement(children, {
      id: controlId,
      ...(mergedDescribedBy ? { 'aria-describedby': mergedDescribedBy } : {}),
      ...(error ? { 'aria-invalid': true } : {}),
      ...(required && children.props.required === undefined ? { required: true } : {}),
      ...(required && children.props['aria-required'] === undefined
        ? { 'aria-required': true }
        : {}),
    });
  }

  const wrapperClassName = className ?? (visuallyHiddenLabel ? '' : 'space-y-1.5');

  return (
    <div className={wrapperClassName || undefined}>
      {visuallyHiddenLabel ? (
        <label htmlFor={controlId} className="sr-only">
          {label}
        </label>
      ) : labelAside ? (
        <div className="flex items-center justify-between gap-2">
          <label htmlFor={controlId} className={labelClassName}>
            {label}
          </label>
          {labelAside}
        </div>
      ) : (
        <label htmlFor={controlId} className={labelClassName}>
          {label}
        </label>
      )}
      {renderedControl}
      {hint && (
        <p id={hintId} className={hintClassName}>
          {hint}
        </p>
      )}
      {error && (
        <p id={errorId} role="alert" className={errorClassName}>
          {error}
        </p>
      )}
    </div>
  );
};
