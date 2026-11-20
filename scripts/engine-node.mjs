// Node 22.15+ resolver for the repository's extensionless TypeScript imports.
// Use with: node --experimental-transform-types --import ./scripts/engine-node.mjs scripts/engine-validation.ts
import { registerHooks } from 'node:module';
registerHooks({
  resolve(specifier, context, next) {
    try { return next(specifier, context); }
    catch (error) {
      if (specifier.startsWith('.')) return next(`${specifier}.ts`, context);
      throw error;
    }
  }
});
