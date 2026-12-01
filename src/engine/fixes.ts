/** Fix texts name settings by their exact UI label. `ref()` reads the label from the parameter definitions, so a renamed or missing setting fails loudly. */
import { engineParamDefs } from './params';

/** `"Label"` or `"Label: Option"` for a parameter id (and an optional option value). Throws on an unknown id or option. */
export function ref(id: string, option?: string): string {
  const d = engineParamDefs.find((x) => x.id === id);
  if (!d) throw new Error(`fix text references unknown setting ${id}`);
  if (option === undefined) return `"${d.label}"`;
  const o = d.kind === 'choice' ? d.options.find((x) => x.value === option) : undefined;
  if (!o) throw new Error(`fix text references unknown option ${id}=${option}`);
  return `"${d.label}: ${o.label}"`;
}

/** "a, b or c" */
export const orList = (xs: string[]): string => xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} or ${xs[xs.length - 1]}`;

/** Parse every quoted reference of a fix text; returns the ones that do not exist among the engine settings. */
export function unknownRefs(text: string): string[] {
  const bad: string[] = [];
  for (const m of text.matchAll(/"([^"]+)"/g)) {
    const [label, option] = m[1].split(/: (.+)/);
    const d = engineParamDefs.find((x) => x.label === label);
    if (!d || (option !== undefined && !(d.kind === 'choice' && d.options.some((o) => o.label === option)))) bad.push(m[1]);
  }
  return bad;
}
