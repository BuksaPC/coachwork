import { designStore } from '../state/app';
import { withValue } from '../state/design-ops';

interface Kind { id: string; name: string; shifts: string; pro: string; con: string; icon: string }

export const GEARBOX_KINDS: Kind[] = [
  { id: 'manual', name: 'Manual', shifts: 'You press the clutch and move the lever through an H-gate.', pro: 'Engaging, light and cheap.', con: 'Slower, needs skill.', icon: 'M4 6v22M16 6v22M28 6v22M4 17h24' },
  { id: 'sequential', name: 'Sequential', shifts: 'Push the lever forward or back to go up or down one gear at a time (dog-ring box, often no clutch).', pro: 'Very fast, race feel.', con: 'Harsh, noisy, costly.', icon: 'M16 4v8M16 22v8M10 10l6-6 6 6M10 24l6 6 6-6' },
  { id: 'dct', name: 'Dual-clutch (DCT)', shifts: 'Two clutches pre-select the next gear, so the car shifts itself in milliseconds.', pro: 'Fastest shifts, efficient.', con: 'Complex, can be jerky at crawl.', icon: 'M6 6h8v20H6zM18 6h8v20h-8z' },
  { id: 'automatic', name: 'Automatic', shifts: 'A torque converter and planetary gears change gear for you.', pro: 'Smooth and easy.', con: 'Heavier, a bit less efficient.', icon: 'M5 16a11 11 0 1 0 22 0 11 11 0 1 0-22 0M16 5v11l7 5' },
  { id: 'cvt', name: 'CVT', shifts: 'No fixed gears: a belt and cones vary the ratio continuously.', pro: 'Smooth, very economical.', con: 'Drone, rubbery feel.', icon: 'M5 10c8 0 14 4 22 4M5 22c8 0 14-4 22-4M5 10v12M27 14v4' }
];

/** Visual picker for gearbox.type (the same value the Gearbox group's dropdown edits). */
export function GearboxTiles({ value, onPick }: { value: string; onPick(id: string): void }) {
  return (
    <div class="tiles gb-tiles" role="radiogroup" aria-label="Transmission type" data-testid="gearbox-tiles">
      {GEARBOX_KINDS.map((k) => (
        <button key={k.id} type="button" role="radio" aria-checked={value === k.id} class={`tile ${value === k.id ? 'on' : ''}`} data-gearbox={k.id} onClick={() => onPick(k.id)}>
          <svg viewBox="0 0 32 34" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d={k.icon} /></svg>
          <span class="t-name">{k.name}</span>
          <span>{k.shifts}</span>
          <span class="t-pro">+ {k.pro}</span>
          <span class="t-con">- {k.con}</span>
        </button>
      ))}
    </div>
  );
}

export const setGearboxType = (id: string) => designStore.update((d) => withValue(d, { kind: 'drivetrain' }, 'gearbox.type', id));
