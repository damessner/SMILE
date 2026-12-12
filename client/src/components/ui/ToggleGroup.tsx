import { SegmentedTabs, type SegmentedTabsProps } from './SegmentedTabs';

type ToggleGroupLabelProps =
  | { 'aria-label': string; 'aria-labelledby'?: string }
  | { 'aria-label'?: string; 'aria-labelledby': string };

export type ToggleGroupProps<V extends string = string> = Omit<
  SegmentedTabsProps<V>,
  'mode' | 'idPrefix' | 'aria-label' | 'aria-labelledby'
> &
  ToggleGroupLabelProps;

/**
 * Accessible toggle button group (`role="group"` + `aria-pressed`) requiring an
 * accessible group name via `aria-label` or `aria-labelledby`.
 */
export function ToggleGroup<V extends string = string>({
  variant = 'custom',
  ...props
}: ToggleGroupProps<V>) {
  return <SegmentedTabs<V> mode="toggle" variant={variant} {...props} />;
}
