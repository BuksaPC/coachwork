/** Looks up an export that another module may add later, without a static import that the bundler would warn about. */
export function optionalExport<T>(ns: object, name: string): T | undefined {
  const v = (ns as Record<string, unknown>)[name];
  return typeof v === 'function' ? (v as T) : undefined;
}
