// Test-only, in-memory reproduction of the fixes at a936f3c and 347f97f.
// Does not write or change production sources. Use with scripts/body-node.mjs.
import { registerHooks } from 'node:module';
registerHooks({
  load(url, context, next) {
    const result = next(url, context);
    if (!url.endsWith('/src/body/blueprint.ts') || !process.env.BLUEPRINT_REGRESSION) return result;
    let source = typeof result.source === 'string' ? result.source : new TextDecoder().decode(result.source);
    if (process.env.BLUEPRINT_REGRESSION === 'cap') {
      const before = source;
      source = source.replace('Math.abs(pos[l]) < 1e-9 ? 0 : offsets[o] * strength', 'offsets[o] * strength');
      if (source === before) throw new Error('Cap regression reproduction no longer matches source');
    } else if (process.env.BLUEPRINT_REGRESSION === 'plan') {
      const before = source;
      source = source.replace("if (c.id === 'plan' && !curves.some", "if (false && c.id === 'plan' && !curves.some");
      if (source === before) throw new Error('Plan regression reproduction no longer matches source');
    } else throw new Error('Unknown BLUEPRINT_REGRESSION');
    return { ...result, source };
  }
});
