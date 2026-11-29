import {
  FOCAL_MAX, FOCAL_MIN, PHOTO_BACKGROUNDS, PHOTO_GROUNDS, PHOTO_LIGHTING, PHOTO_SCALES, PHOTO_VIEWS,
  type PhotoBackground, type PhotoGround, type PhotoLighting, type PhotoScale, type PhotoSettings, type PhotoView
} from './photo';
import './photo-panel.css';

interface Props {
  settings: PhotoSettings;
  status: string;
  busy: boolean;
  onChange: (patch: Partial<PhotoSettings>) => void;
  onView: (view: PhotoView) => void;
  onSave: () => void;
  onExit: () => void;
}

export function PhotoPanel({ settings: s, status, busy, onChange, onView, onSave, onExit }: Props) {
  return (
    <aside class="photo-panel" aria-label="Photo mode" data-testid="photo-panel">
      <header>
        <strong>Photo mode</strong>
        <button type="button" onClick={onExit} title="Leave photo mode (Esc)">Exit</button>
      </header>
      <fieldset>
        <legend>Camera</legend>
        <div class="photo-views">
          {PHOTO_VIEWS.map(([id, label]) => (
            <button key={id} type="button" class={s.view === id ? 'on' : ''} aria-pressed={s.view === id} onClick={() => onView(id)}>{label}</button>
          ))}
        </div>
        <label class="photo-field">
          <span>Focal length <output>{Math.round(s.focalMm)} mm</output></span>
          <input type="range" min={FOCAL_MIN} max={FOCAL_MAX} step="1" value={s.focalMm} aria-label="Focal length"
            onInput={(e) => onChange({ focalMm: Number(e.currentTarget.value) })} />
        </label>
      </fieldset>
      <fieldset>
        <legend>Scene</legend>
        <label class="photo-field">
          <span>Background</span>
          <select aria-label="Background" value={s.background} onChange={(e) => onChange({ background: e.currentTarget.value as PhotoBackground })}>
            {PHOTO_BACKGROUNDS.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </select>
        </label>
        {s.background === 'colour' && (
          <label class="photo-field">
            <span>Colour</span>
            <input type="color" value={s.colour} aria-label="Background colour" onInput={(e) => onChange({ colour: e.currentTarget.value })} />
          </label>
        )}
        <label class="photo-field">
          <span>Ground</span>
          <select aria-label="Ground" value={s.ground} onChange={(e) => onChange({ ground: e.currentTarget.value as PhotoGround })}>
            {PHOTO_GROUNDS.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </select>
        </label>
        <label class="photo-field">
          <span>Lighting</span>
          <select aria-label="Lighting" value={s.lighting} onChange={(e) => onChange({ lighting: e.currentTarget.value as PhotoLighting })}>
            {PHOTO_LIGHTING.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </select>
        </label>
      </fieldset>
      <fieldset>
        <legend>Save PNG</legend>
        <div class="photo-scales" role="group" aria-label="Output size">
          {PHOTO_SCALES.map((k: PhotoScale) => (
            <button key={k} type="button" class={s.scale === k ? 'on' : ''} aria-pressed={s.scale === k} onClick={() => onChange({ scale: k })}>{k}x</button>
          ))}
        </div>
        <label class="photo-check">
          <input type="checkbox" checked={s.transparent} onChange={(e) => onChange({ transparent: e.currentTarget.checked })} />
          <span>Transparent background</span>
        </label>
        <button type="button" class="photo-save" onClick={onSave} disabled={busy}>Save image</button>
        <p class="photo-status" role="status">{status}</p>
      </fieldset>
    </aside>
  );
}
