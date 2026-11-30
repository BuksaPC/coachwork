import { useEffect, useRef, useState } from 'preact/hooks';
import { BODY_TYPES } from '../../body';
import { BODY_GALLERY, BODY_GROUPS } from './body-gallery-data';

export function BodyGallery({ title, current, confirmText, onChoose, onClose }: { confirmText?: string; title: string; current?: string; onChoose: (id: string) => void; onClose: () => void }) {
  // Replacing a body asks first, inside the dialog: window.confirm is blocked or silently false in some webviews and made the tiles look dead.
  const [pending, setPending] = useState<string | null>(null);
  const choose = (id: string) => (confirmText && id !== current ? setPending(id) : onChoose(id));
  const dialog = useRef<HTMLDialogElement>(null);
  const [preview, setPreview] = useState(BODY_TYPES.some((b) => b.id === current) ? current! : 'coupe');
  useEffect(() => { dialog.current?.showModal(); return () => dialog.current?.close(); }, []);
  const selected = BODY_TYPES.find((b) => b.id === preview)!;
  return <dialog ref={dialog} class="body-gallery" aria-label={title} onCancel={onClose} onClick={(e) => { if (e.target === dialog.current) onClose(); }}>
    <div class="gallery-heading"><div><h2>{title}</h2><p class="muted">Explore a silhouette, then choose its tile.</p></div><button class="btn" onClick={onClose} aria-label="Close body gallery">Close</button></div>
    {pending && <div class="gallery-confirm" role="alertdialog" aria-label="Confirm body type" data-testid="gallery-confirm"><div><strong>Switch to {BODY_TYPES.find((b) => b.id === pending)?.label}?</strong><p class="muted">{confirmText}</p></div><div class="row-actions"><button class="btn primary" data-testid="gallery-apply" autofocus onClick={() => onChoose(pending)}>Apply</button><button class="btn" onClick={() => setPending(null)}>Cancel</button></div></div>}
    <div class="gallery-content"><div class="gallery-groups">{BODY_GROUPS.map((g) => <section key={g}><h3>{g}</h3><div class="body-tiles">{BODY_TYPES.filter((b) => BODY_GALLERY[b.id].group === g).map((b) => <button key={b.id} class={`body-tile ${b.id === current ? 'on' : ''}`} onMouseEnter={() => setPreview(b.id)} onFocus={() => setPreview(b.id)} onClick={() => choose(b.id)} aria-label={`Choose ${b.label}`}>
      <img src={`${import.meta.env.BASE_URL}body-types/${b.id}.png`} width="320" height="180" alt={`${b.label} body preview`} loading="lazy" /><strong>{b.label}{b.id === current ? ' · Current' : ''}</strong><span title={BODY_GALLERY[b.id].description}>{BODY_GALLERY[b.id].description}</span>
    </button>)}</div></section>)}</div>
    <figure class="gallery-preview"><img src={`${import.meta.env.BASE_URL}body-types/${preview}.png`} alt={`${selected.label} enlarged preview`} /><figcaption><strong>{selected.label}</strong><p>{BODY_GALLERY[preview].description}</p></figcaption></figure></div>
  </dialog>;
}
