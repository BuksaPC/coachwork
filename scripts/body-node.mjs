// In-memory TypeScript resolver for Node 22.15+; no Vite server or temporary bundle.
import { registerHooks } from 'node:module';
registerHooks({ load(url, context, next) {
  if (url.includes('?worker&url')) return { format: 'module', source: 'export default "";', shortCircuit: true };
  return next(url, context);
}, resolve(specifier, context, next) {
  try { return next(specifier, context); }
  catch (error) {
    if (specifier.startsWith('.')) {
      for (const suffix of ['.ts', '/index.ts']) {
        try { return next(`${specifier}${suffix}`, context); } catch { /* try the other form */ }
      }
    }
    throw error;
  }
} });
