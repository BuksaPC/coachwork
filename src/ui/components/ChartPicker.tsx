/** Segmented-looking chip row that picks one chart out of several (only the picked chart is drawn). */
export function ChartPicker<T extends string>({ label, testId, options, value, onPick }: { label: string; testId?: string; options: readonly { id: T; label: string; title?: string }[]; value: T; onPick(id: T): void }) {
  return (
    <div class="chips chart-picker" role="group" aria-label={label} data-testid={testId}>
      {options.map((o) => (
        <button key={o.id} type="button" class={`chip ${value === o.id ? 'on' : ''}`} aria-pressed={value === o.id} data-chart={o.id} title={o.title} onClick={() => onPick(o.id)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}
