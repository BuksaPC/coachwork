/** Repeatable geometric regression runner, optionally disabling historical fixes in memory.
 * BLUEPRINT_REGRESSION=plan node --experimental-transform-types --import ./scripts/body-node.mjs --import ./scripts/blueprint-regression-loader.mjs scripts/blueprint-defect-check.ts artifacts/alfa159-blueprint.coachwork.json
 */
import { readFileSync } from 'node:fs';
import { normalizeDesign } from '../src/core/pipeline';
import { fitDesign } from '../src/ui/state/blueprint-ops';
import { blueprintDefects } from '../src/body/blueprint-defects';
const design = normalizeDesign(JSON.parse(readFileSync(process.argv[2], 'utf8')));
const fit = process.env.BLUEPRINT_REGRESSION === 'plan' ? fitDesign(design).design : design;
console.log(JSON.stringify(blueprintDefects(fit)));
