import { bodyParamDefs } from '../../body';
import { paintParamDefs } from '../../parts';
import { ValuesPanel } from '../components/ValuesPanel';
import { useEffect, useState } from 'preact/hooks';
import { lintVehicle, type SettleResult } from '../../beamng';
import { helpTitle } from '../help-text';
import * as exportMod from '../../export';
import { buildCar } from '../../core/pipeline';
import type { Issue } from '../../core/contracts';
import { beamngModsDirs, isDesktop, pickFolder, writeModToMods } from '../../desktop/tauri';
import { buildStore, designStore, downloadBlob, notify, service } from '../state/app';
import { validVehicleId } from '../state/design-ops';
import { useStore } from '../state/store';
import { humanizeIdentifier } from '../components/display-labels';

const hasDirPicker = isDesktop() || (typeof window !== 'undefined' && 'showDirectoryPicker' in window);
const writeObj = exportMod.writeObj;

function Field({ label, value, onInput, type = 'text', error, id }: { label: string; value: string | number; onInput(v: string): void; type?: string; error?: string; id: string }) {
  return (
    <label class={`field ${error ? 'bad' : ''}`}>
      <span>{label}</span>
      <input data-field={id} type={type} value={value} onInput={(e) => onInput((e.target as HTMLInputElement).value)} onBlur={() => designStore.endCoalesce()} aria-invalid={!!error} />
      {error && <em class="err">{error}</em>}
    </label>
  );
}

export function ExportTab() {
  const design = useStore(designStore.state, (s) => s.design);
  const rev = useStore(designStore.state, (s) => s.rev);
  const car = useStore(buildStore, (s) => s.car);
  const buildError = useStore(buildStore, (s) => s.error);
  const building = useStore(buildStore, (s) => s.building);
  const buildRev = useStore(buildStore, (s) => s.rev);
  const [busy, setBusy] = useState<string | null>(null);
  const [settle, setSettle] = useState<SettleResult | null>(null);
  const [settling, setSettling] = useState(false);
  const [preview, setPreview] = useState<string | null>(null);
  const [previewError, setPreviewError] = useState('');
  const meta = design.meta;
  const setMeta = (p: Partial<typeof meta>) => designStore.update((d) => ({ ...d, meta: { ...d.meta, ...p } }), `meta:${Object.keys(p)[0]}`);
  const idOk = validVehicleId(meta.vehicleId);
  const fresh = car !== null && buildRev === rev;

  const lint: Issue[] = (() => {
    if (!car) return [];
    try {
      return lintVehicle(car.vehicle);
    } catch (e) {
      return [{ level: 'error', where: 'lint', message: String(e) }];
    }
  })();
  const issues = [...(car?.vehicle.issues ?? []), ...lint];
  const errors = issues.filter((i) => i.level === 'error');

  useEffect(() => {
    setSettle(null);
  }, [rev]);
  useEffect(() => {
    setPreviewError('');
    if (!fresh) { setPreview(null); return; }
    let url: string | null = null;
    let live = true;
    service
      .preview(design, rev)
      .then((bytes) => {
        if (!live) return;
        if (!bytes) { setPreview(null); setPreviewError('A preview image is not available for this build.'); return; }
        url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: 'image/png' }));
        setPreview(url);
      })
      .catch((e) => { if (live) { setPreview(null); setPreviewError(`Preview render failed: ${e instanceof Error ? e.message : String(e)}`); } });
    return () => {
      live = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [fresh, rev]);

  const guard = async (name: string, fn: () => Promise<void>) => {
    setBusy(name);
    try {
      await fn();
    } catch (e) {
      notify(`${name} failed: ${e instanceof Error ? e.message : e}`, 'error');
    } finally {
      setBusy(null);
    }
  };

  const zip = () =>
    guard('Package', async () => {
      const bytes = await service.packageMod(design, rev);
      downloadBlob(bytes as BlobPart, `${meta.vehicleId}.zip`, 'application/zip');
      notify(`Saved ${meta.vehicleId}.zip. Put it in the mods folder of BeamNG's user folder.`);
    });
  const toFolder = () =>
    guard('Write', async () => {
      if (isDesktop()) {
        // Desktop app: find BeamNG's mods folder (or ask), then write mods/unpacked/<id>/.
        const found = await beamngModsDirs();
        const modsDir = found[0] ?? (await pickFolder());
        if (!modsDir) return;
        const where = await writeModToMods(modsDir, meta.vehicleId, exportMod.modFiles(buildCar(design)));
        notify(`Mod written to ${where}. In BeamNG press Ctrl+R or restart to load it.`);
        return;
      }
      const dir = await (window as unknown as { showDirectoryPicker(o: object): Promise<FileSystemDirectoryHandle> }).showDirectoryPicker({ mode: 'readwrite' });
      await exportMod.writeModToDirectory(dir, buildCar(design));
      notify('Mod written to the chosen folder.');
    });
  const obj = () =>
    guard('OBJ export', async () => {
      const built = buildCar(design);
      const { obj, mtl } = writeObj(built.meshes, design.paint, `${meta.vehicleId}.mtl`, design);
      downloadBlob(obj, `${meta.vehicleId}.obj`, 'text/plain');
      downloadBlob(mtl, `${meta.vehicleId}.mtl`, 'text/plain');
      if (design.artwork?.layers.length) {
        const { rasterPaint } = await import('../../parts/paint-texture');
        const t = rasterPaint(design, built.meshes, design.exportQuality === 'high' ? 4096 : 2048);
        downloadBlob(exportMod.encodePng(t.size,t.size,t.rgb,undefined,3,true) as BlobPart, 'paint.color.png', 'image/png');
      }
    });
  const runSettle = async () => {
    setSettling(true);
    try {
      setSettle(await service.settle(design, rev));
    } catch (e) {
      notify(`Settle test failed: ${e instanceof Error ? e.message : e}`, 'error');
    } finally {
      setSettling(false);
    }
  };

  return (
    <div class="stack" data-testid="export-tab">
      <h3 class="sub">Vehicle</h3>
      <Field id="name" label="Name" value={meta.name} onInput={(name) => setMeta({ name })} />
      <Field id="brand" label="Brand" value={meta.brand} onInput={(brand) => setMeta({ brand })} />
      <Field id="vehicleId" label="Vehicle id (folder name)" value={meta.vehicleId} onInput={(vehicleId) => setMeta({ vehicleId })} error={idOk ? undefined : 'Use a-z, 0-9 and _, start with a letter, 3-32 characters'} />
      <Field id="author" label="Author" value={meta.author} onInput={(author) => setMeta({ author })} />
      <div class="two">
        <Field id="year" label="Model year" type="number" value={meta.year} onInput={(v) => { const year=Number(v); if(Number.isFinite(year)&&year>=1886&&year<=2200)setMeta({ year: Math.round(year) }); }} />
        <Field id="bodyStyle" label="Body style" value={meta.bodyStyle} onInput={(bodyStyle) => setMeta({ bodyStyle })} />
      </div>
      <label class="check" title="Warn about technology that did not exist in the model year, and adjust the safety rating for the era. Off by default; never blocks."><input type="checkbox" data-testid="era-realism" checked={meta.eraRealism === true} onChange={(e) => setMeta({ eraRealism: (e.target as HTMLInputElement).checked })} /> Era realism (warn about technology newer than the year)</label>

      <h3 class="sub">Checks</h3>
      <ul class="issues" data-testid="checks">
        {issues.length === 0 && <li class={buildError?'error':'ok'}>{buildError ? `Build failed: ${buildError}` : car ? fresh ? 'No problems found.' : 'Rebuilding after your latest change…' : building ? 'Preparing the first build…' : 'Waiting for the first build.'}</li>}
        {issues.map((i, n) => (
          <li key={n} class={i.level}>
            <span class="lvl">{i.level}</span>
            <span class="where">{humanizeIdentifier(i.where)}</span> {i.message}
          </li>
        ))}
      </ul>
      <div class="row-actions">
        <button class="btn" onClick={runSettle} disabled={settling || !fresh} title={helpTitle('export.settleTest')} data-testid="settle-btn">
          {settling ? <span class="spinner" aria-hidden="true" /> : null}
          {settling ? 'Settling…' : 'Run settle test'}
        </button>
      </div>
      {settle && (
        <div class={`settle ${settle.stable ? 'ok' : 'bad'}`} data-testid="settle-result">
          <strong>{settle.stable ? 'Stable' : 'Unstable'}</strong>
          <span class="mono"> sag {(settle.sag * 1000).toFixed(0)} mm, max node speed {settle.maxSpeed.toFixed(2)} m/s, {settle.brokenBeams} broken beams</span>
          {settle.notes.length > 0 && <div class="muted">{settle.notes.join(' ')}</div>}
        </div>
      )}

      <h3 class="sub">Export</h3>
      <label class="field"><span>Export quality</span><select value={design.exportQuality ?? 'standard'} onChange={e => designStore.update(d => ({...d, exportQuality: e.currentTarget.value as 'standard' | 'high'}))}>
        <option value="standard">Standard — L3 subdivision, 2048 px paint atlas</option>
        <option value="high">High — L4 subdivision, 4096 px paint atlas (~4× body triangles)</option>
      </select></label>
      <ValuesPanel defs={bodyParamDefs.map((d) => (d.id === 'surface.triangleBudget' ? { ...d, label: 'Max body triangles', unit: 'tris' } : d))} target={{ kind: 'body' }} id="surface-export" filter={d => d.id === 'surface.adaptiveExport' || d.id === 'surface.triangleBudget'} />
      <ValuesPanel defs={paintParamDefs} target={{ kind: 'paint' }} id="export-materials" filter={d => d.id === 'paint.aoQuality'} />
      <p class="muted">Adaptive export uses L3 away from features and L4 near features, within the body budget. Preview stays L2. Export geometry is bounded by the fixed cage: about 140k / 550k shell triangles before panel edges and fixtures.</p>
      <div class="row-actions wrap">
        <button class="btn primary" data-testid="download-zip" disabled={!idOk || !fresh || busy !== null || errors.length > 0} title={!idOk?'Enter a valid vehicle id':!fresh?'Wait for the latest car build to finish':errors.length?'Fix the errors above before exporting':busy?'An export is already running':''} onClick={zip}>
          {busy === 'Package' ? <span class="spinner" aria-hidden="true" /> : null}Download mod (.zip)
        </button>
        <button class="btn" disabled={!hasDirPicker || !idOk || !fresh || busy !== null} onClick={toFolder} title={hasDirPicker ? '' : 'Not supported in this browser'}>
          Write to BeamNG mods folder
        </button>
        <button class="btn" disabled={!fresh || busy !== null} title={!fresh?'Wait for the latest car build to finish':busy?'An export is already running':''} onClick={obj}>
          Download OBJ for Blender
        </button>
      </div>
      {errors.length > 0 && <p class="muted">Fix the errors above before exporting.</p>}
      <p class="muted">
        {isDesktop()
          ? <>The desktop app finds BeamNG's mods folder by itself (Windows, Linux, or Steam Proton) and writes <span class="mono">mods/unpacked/{meta.vehicleId}</span>. If it can't find one, it asks you to pick the <span class="mono">mods</span> folder.</>
          : hasDirPicker
            ? <>Pick a folder inside BeamNG's user folder: <span class="mono">mods/unpacked/{meta.vehicleId}</span>. To find the user folder, open BeamNG's launcher and choose "Open user folder" (usually <span class="mono">%LOCALAPPDATA%\BeamNG.drive\&lt;version&gt;</span>; with Steam Proton it is inside <span class="mono">steamapps/compatdata/284160/pfx</span>).</>
            : <>Writing straight into the mods folder needs the desktop app or a Chromium-based browser. Download the .zip and put it in the <span class="mono">mods</span> folder of BeamNG's user folder.</>}
      </p>
      {preview && (
        <div class="preview"><img src={preview} alt="Exported preview image" /><span class="muted">default.png</span></div>
      )}
      {!preview && <div class="empty">{previewError || (fresh ? 'Generating the export preview…' : 'The export preview will appear after the latest car build finishes.')}</div>}
    </div>
  );
}
