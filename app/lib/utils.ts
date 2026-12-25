/**
 * Joins truthy CSS class names into a single space-delimited string.
 * Lightweight zero-dependency helper matching shadcn/ui component ergonomics.
 *
 * @param inputs - Class name strings or falsy values to omit.
 * @returns Combined class string.
 * @example
 * cn('rounded-2xl', isActive && 'opacity-100', undefined); // 'rounded-2xl opacity-100'
 */
export function cn(...inputs: Array<string | false | null | undefined>): string {
  return inputs.filter(Boolean).join(' ');
}
