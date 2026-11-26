import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { placeImage, render, validateLayout, type Drawable } from './core/canvas-renderer';
import { checkFile, decodeImage } from './core/image-import';
import {
  clamp,
  clampSize,
  maxGap,
  moveCell,
  newLayout,
  patchCell,
  rectsOf,
  replaceAsset,
  SIZES,
  TEMPLATES,
  withTemplate,
  type CellContent,
  type Layout,
  type TemplateId,
} from './core/layout-editor';
import {
  clearBackup,
  exportProjectFile,
  importProjectFile,
  normalizeLayout,
  ProjectStore,
  readBackup,
  writeBackup,
  type AssetMeta,
  type Project,
  type StoredAsset,
} from './core/project-store';

const store = new ProjectStore();
const MAX_ASSETS = 30;
const DEMO = ['mug.jpg', 'tshirt.jpg', 'sneakers.webp', 'backpack.png'];
const HARD = ['lamp-portrait-exif6.jpg', 'broken.jpg'];

function safeLocal(): Storage | null {
  try {
    localStorage.getItem('sfc.probe');
    return localStorage;
  } catch {
    return null;
  }
}

let seq = 0;
const newId = () => `a-${Date.now().toString(36)}-${(++seq).toString(36)}`;

const measureCtx = typeof document !== 'undefined' ? document.createElement('canvas').getContext('2d') : null;
function measure(font: string, s: string): number {
  if (!measureCtx) return s.length * 10;
  measureCtx.font = font;
  return measureCtx.measureText(s).width;
}

function kb(n: number) {
  return n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} КБ` : `${(n / 1048576).toFixed(1).replace('.', ',')} МБ`;
}

function downloadBlob(blob: Blob, name: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

export function App() {
  const local = useMemo(safeLocal, []);
  const [layout, setLayout] = useState<Layout>(newLayout);
  const [assets, setAssets] = useState<AssetMeta[]>([]);
  const [drawables, setDrawables] = useState<Map<string, Drawable>>(() => new Map());
  const [broken, setBroken] = useState<Map<string, string>>(() => new Map());
  const [selected, setSelected] = useState(0);
  const [errors, setErrors] = useState<string[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [storageError, setStorageError] = useState<string | null>(null);
  const [showProblems, setShowProblems] = useState(false);
  const [customW, setCustomW] = useState('');
  const [customH, setCustomH] = useState('');
  const [sizeNote, setSizeNote] = useState<string | null>(null);
  const [importing, setImporting] = useState<{ done: number; total: number } | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const projRef = useRef<HTMLInputElement>(null);
  const dirty = useRef(false);
  const latest = useRef<Project>({ layout, assetOrder: [], savedAt: 0 });
  latest.current = { layout, assetOrder: assets.map((a) => a.id), savedAt: Date.now() };

  // ---------- загрузка сохранённого проекта ----------
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [proj, stored] = await Promise.all([store.loadProject(), store.allAssets()]);
        const backup = readBackup(local);
        const p = backup && (!proj || backup.savedAt > proj.savedAt) ? backup : proj;
        const byId = new Map(stored.map((a) => [a.id, a]));
        const order = p ? [...p.assetOrder.filter((id) => byId.has(id)), ...stored.filter((a) => !p.assetOrder.includes(a.id)).map((a) => a.id)] : stored.map((a) => a.id);
        const d = new Map<string, Drawable>();
        const bad = new Map<string, string>();
        await Promise.all(
          order.map(async (id) => {
            try {
              const r = await decodeImage(byId.get(id)!.blob);
              d.set(id, { width: r.width, height: r.height, source: r.bitmap });
            } catch (e) {
              bad.set(id, e instanceof Error ? e.message : 'не открылся');
            }
          }),
        );
        if (cancelled) return;
        setAssets(order.map((id) => {
          const { blob: _b, ...meta } = byId.get(id)!;
          void _b;
          return meta;
        }));
        setDrawables(d);
        setBroken(bad);
        if (p) setLayout(normalizeLayout(p.layout));
      } catch {
        setStorageError('Хранилище браузера недоступно: фото и композиция не сохранятся после перезагрузки. Сохраните проект в файл.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    const onHide = () => {
      if (dirty.current) writeBackup(local, latest.current);
    };
    window.addEventListener('pagehide', onHide);
    return () => {
      cancelled = true;
      window.removeEventListener('pagehide', onHide);
    };
  }, [local]);

  // ---------- автосохранение композиции ----------
  useEffect(() => {
    if (loading) return;
    dirty.current = true;
    const t = window.setTimeout(async () => {
      try {
        await store.saveProject(latest.current);
        dirty.current = false;
        clearBackup(local);
      } catch {
        setStorageError('Не удалось сохранить композицию в браузере. Сохраните проект в файл.');
      }
    }, 300);
    return () => window.clearTimeout(t);
  }, [layout, assets, loading, local]);

  // ---------- предпросмотр: та же функция render, что и экспорт ----------
  useEffect(() => {
    if (canvasRef.current) render(layout, drawables, undefined, canvasRef.current);
  }, [layout, drawables]);

  useEffect(() => {
    if (!notice) return;
    const t = window.setTimeout(() => setNotice(null), 6000);
    return () => window.clearTimeout(t);
  }, [notice]);

  const rects = useMemo(() => rectsOf(layout), [layout]);
  const brokenSet = useMemo(() => new Set(broken.keys()), [broken]);
  const problems = useMemo(() => validateLayout(layout, drawables, brokenSet, measure), [layout, drawables, brokenSet]);
  const sel = Math.min(selected, rects.length - 1);
  const cell = layout.cells[sel];
  const update = useCallback((fn: (l: Layout) => Layout) => setLayout((l) => fn(l)), []);

  // ---------- импорт фото ----------
  // Импорты идут очередью и сливают результат функциональными обновлениями: второй импорт, начатый
  // до конца первого, раньше записывал свою (устаревшую) копию изображений поверх первой (раунд 2).
  const importChain = useRef<Promise<void>>(Promise.resolve());
  const assetCount = useRef(0);
  assetCount.current = assets.length;
  function importBlobs(items: Array<{ name: string; blob: Blob }>) {
    importChain.current = importChain.current.then(() => importNow(items)).catch(() => undefined);
    return importChain.current;
  }
  async function importNow(items: Array<{ name: string; blob: Blob }>) {
    const errs: string[] = [];
    const d = new Map<string, Drawable>();
    const bad = new Map<string, string>();
    let room = MAX_ASSETS - assetCount.current;
    // 1. Быстрая проверка формата и лимитов по порядку.
    const accepted: Array<{ name: string; blob: Blob; type: string; id: string }> = [];
    for (const { name, blob } of items) {
      if (room <= 0) {
        errs.push(`Не больше ${MAX_ASSETS} фото: «${name}» не добавлен`);
        continue;
      }
      const head = new Uint8Array(await blob.slice(0, 16).arrayBuffer());
      const c = checkFile(name, blob.size, head);
      if (!c.ok) {
        errs.push(c.error);
        continue;
      }
      accepted.push({ name, blob, type: c.type, id: newId() });
      room--;
    }
    // 2. Декодирование параллельно, по 3 файла (createImageBitmap декодирует вне главного потока).
    //    Раньше шло строго по очереди: 6 фото 4000×3000 — 1,1–1,2 с без индикатора (раунд 4).
    setImporting({ done: 0, total: accepted.length });
    const metas: AssetMeta[] = new Array(accepted.length);
    let next = 0;
    let done = 0;
    const worker = async () => {
      while (next < accepted.length) {
        const k = next++;
        const a = accepted[k];
        let w = 0;
        let h = 0;
        try {
          const r = await decodeImage(a.blob);
          d.set(a.id, { width: r.width, height: r.height, source: r.bitmap });
          w = r.width;
          h = r.height;
        } catch (e) {
          // Неоткрываемое фото остаётся в списке с пометкой: его видно, его можно удалить, остальная работа идёт.
          bad.set(a.id, e instanceof Error ? e.message : 'не открылся');
          errs.push(`«${a.name}» не открылся: ${e instanceof Error ? e.message : 'ошибка'}`);
        }
        metas[k] = { id: a.id, name: a.name, type: a.type, size: a.blob.size, width: w, height: h, addedAt: Date.now() };
        try {
          await store.putAsset({ ...metas[k], blob: new Blob([a.blob], { type: a.type }) });
        } catch {
          setStorageError('Фото не сохранилось в браузере (нет места или хранилище недоступно). Работа продолжается, но после перезагрузки его не будет.');
        }
        setImporting({ done: ++done, total: accepted.length });
      }
    };
    await Promise.all(Array.from({ length: Math.min(3, accepted.length) }, worker));
    setImporting(null);
    const added = metas.filter(Boolean);
    setDrawables((prev) => new Map([...prev, ...d]));
    setBroken((prev) => new Map([...prev, ...bad]));
    setAssets((a) => [...a, ...added]);
    assetCount.current += added.length;
    setErrors(errs);
    // Новые фото — в пустые ячейки по порядку.
    const fresh = added.filter((a) => d.has(a.id)).map((a) => a.id);
    if (fresh.length)
      update((l) => {
        const q = [...fresh];
        const n = rectsOf(l).length; // только видимые ячейки: скрытые хранят чужое содержимое
        return { ...l, cells: l.cells.map((c, i) => (i < n && !c.assetId && q.length ? { ...c, assetId: q.shift()!, offsetX: 0, offsetY: 0, zoom: 1 } : c)) };
      });
    if (added.length) setNotice(`Добавлено фото: ${added.length}`);
  }

  async function onFiles(list: FileList | null | undefined) {
    if (!list?.length) return;
    await importBlobs([...list].map((f) => ({ name: f.name, blob: f })));
  }

  async function loadDemo(names: string[]) {
    const items = await Promise.all(
      names.map(async (n) => {
        const r = await fetch(`./demo/${n}`);
        return { name: n, blob: await r.blob() };
      }),
    );
    await importBlobs(items);
  }

  async function removeAsset(id: string) {
    setAssets((a) => a.filter((x) => x.id !== id));
    update((l) => ({ ...l, cells: l.cells.map((c) => (c.assetId === id ? { ...c, assetId: null } : c)) }));
    setDrawables((d) => {
      const n = new Map(d);
      n.delete(id);
      return n;
    });
    setBroken((b) => {
      const n = new Map(b);
      n.delete(id);
      return n;
    });
    try {
      await store.deleteAsset(id);
    } catch {
      /* в памяти уже удалено */
    }
  }

  // ---------- кадр ----------
  const nudge = (dx: number, dy: number) =>
    update((l) => patchCell(l, sel, { offsetX: clamp(l.cells[sel].offsetX + dx, -1, 1), offsetY: clamp(l.cells[sel].offsetY + dy, -1, 1) }));

  const drag = useRef<{ i: number; x: number; y: number; ox: number; oy: number; k: number } | null>(null);
  function onPointerDown(i: number, e: React.PointerEvent) {
    setSelected(i);
    const c = layout.cells[i];
    if (!c.assetId || !drawables.has(c.assetId)) return;
    const k = layout.width / (canvasRef.current?.clientWidth || layout.width);
    drag.current = { i, x: e.clientX, y: e.clientY, ox: c.offsetX, oy: c.offsetY, k };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  }
  function onPointerMove(e: React.PointerEvent) {
    const d = drag.current;
    if (!d) return;
    const c = layout.cells[d.i];
    const a = c.assetId ? drawables.get(c.assetId) : undefined;
    if (!a) return;
    const p = placeImage(rects[d.i], a.width, a.height, c);
    const dx = (e.clientX - d.x) * d.k;
    const dy = (e.clientY - d.y) * d.k;
    update((l) =>
      patchCell(l, d.i, {
        offsetX: p.overflowX ? clamp(d.ox + (2 * dx) / p.overflowX, -1, 1) : 0,
        offsetY: p.overflowY ? clamp(d.oy + (2 * dy) / p.overflowY, -1, 1) : 0,
      }),
    );
  }

  // ---------- экспорт ----------
  async function exportPng() {
    setShowProblems(true);
    if (problems.length) {
      setSelected(problems[0].cell);
      return;
    }
    const canvas = render(layout, drawables);
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/png'));
    if (!blob) {
      setErrors(['Браузер не смог создать PNG']);
      return;
    }
    const name = `vitrina-${layout.width}x${layout.height}.png`;
    (window as unknown as { __sfcLastExport?: Blob }).__sfcLastExport = blob;
    downloadBlob(blob, name);
    setNotice(`PNG ${layout.width} × ${layout.height} сохранён: ${name}`);
  }

  async function saveProjectFile() {
    const stored = await store.allAssets().catch(() => [] as StoredAsset[]);
    const text = await exportProjectFile(latest.current, stored);
    downloadBlob(new Blob([text], { type: 'application/json' }), `vitrina-${layout.width}x${layout.height}.collage.json`);
  }

  async function openProjectFile(f: File | undefined) {
    if (!f) return;
    const r = await importProjectFile(await f.text());
    if (!r.ok) {
      setErrors([`Не удалось открыть «${f.name}»: ${r.error}`]);
      return;
    }
    const d = new Map<string, Drawable>();
    const bad = new Map<string, string>();
    for (const a of r.assets) {
      try {
        const x = await decodeImage(a.blob);
        d.set(a.id, { width: x.width, height: x.height, source: x.bitmap });
      } catch (e) {
        bad.set(a.id, e instanceof Error ? e.message : 'не открылся');
      }
      await store.putAsset(a).catch(() => undefined);
    }
    setDrawables(d);
    setBroken(bad);
    setAssets(r.assets.map(({ blob: _b, ...m }) => (void _b, m)));
    setLayout(r.project.layout);
    setSelected(0);
    setNotice(`Открыт проект «${f.name}»`);
  }

  const problemCells = new Set(showProblems ? problems.map((p) => p.cell) : []);
  const sizeKey = SIZES.some((s) => s.w === layout.width && s.h === layout.height) ? `${layout.width}x${layout.height}` : 'custom';
  const limit = maxGap(layout);

  return (
    <div className="app">
      <header className="app__header">
        <div>
          <h1>Сборщик витрин</h1>
          <p className="muted">Соберите товарную подборку из своих фото и скачайте баннер PNG. Всё делается в браузере.</p>
        </div>
        <div className="toolbar">
          <button type="button" className="btn" onClick={() => void saveProjectFile()} disabled={loading}>
            Сохранить проект в файл
          </button>
          <button type="button" className="btn" onClick={() => projRef.current?.click()} disabled={loading}>
            Открыть проект
          </button>
          <input ref={projRef} type="file" accept=".json,application/json" hidden data-testid="project-input" onChange={(e) => (void openProjectFile(e.target.files?.[0]), (e.target.value = ''))} />
        </div>
      </header>
      {storageError ? <p className="warn" role="alert">{storageError}</p> : null}
      {notice ? (
        <p className="notice" role="status" data-testid="notice">
          {notice}
        </p>
      ) : null}

      <main className="layout" aria-busy={loading}>
        <section className="panel photos" aria-labelledby="photos-h">
          <h2 id="photos-h">Фото</h2>
          <div
            className="drop"
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              if (e.dataTransfer.files.length) void onFiles(e.dataTransfer.files);
            }}
          >
            <button type="button" className="btn btn--primary" onClick={() => fileRef.current?.click()} disabled={loading}>
              Добавить фото
            </button>
            <span className="muted">JPEG, PNG, WebP до 25 МБ или перетащите сюда</span>
            <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp" multiple hidden data-testid="file-input" onChange={(e) => (void onFiles(e.target.files), (e.target.value = ''))} />
          </div>
          <div className="demos">
            <button type="button" className="btn" onClick={() => void loadDemo(DEMO)} disabled={loading}>
              4 демофото
            </button>
            <button type="button" className="btn" onClick={() => void loadDemo(HARD)} disabled={loading}>
              Сложные примеры
            </button>
          </div>
          {importing ? (
            <p role="status" data-testid="importing">
              Открываю фото: {importing.done} из {importing.total}
            </p>
          ) : null}
          {errors.length ? (
            <ul className="errors" role="alert" data-testid="import-errors">
              {errors.map((e) => (
                <li key={e}>{e}</li>
              ))}
            </ul>
          ) : null}
          {assets.length === 0 && !loading ? <p className="empty">Добавьте фото товаров или загрузите демофото.</p> : null}
          <ul className="thumbs">
            {assets.map((a) => {
              const err = broken.get(a.id);
              const used = layout.cells.slice(0, rects.length).some((c) => c.assetId === a.id);
              return (
                <li key={a.id} className={`thumb ${err ? 'thumb--broken' : ''}`} data-testid="asset" data-name={a.name} draggable={!err} onDragStart={(e) => e.dataTransfer.setData('text/x-asset', a.id)}>
                  <button
                    type="button"
                    className="thumb__pick"
                    disabled={Boolean(err)}
                    onClick={() => update((l) => replaceAsset(l, sel, a.id))}
                    aria-label={`Поставить «${a.name}» в ячейку ${sel + 1}`}
                  >
                    <Thumb d={drawables.get(a.id)} />
                    <span className="thumb__meta">
                      <span className="thumb__name">{a.name}</span>
                      <span className="muted">{err ? `не открылся: ${err}` : `${a.width} × ${a.height} · ${kb(a.size)}${used ? ' · в витрине' : ''}`}</span>
                    </span>
                  </button>
                  <button type="button" className="btn btn--small" onClick={() => void removeAsset(a.id)} aria-label={`Удалить фото «${a.name}»`}>
                    ✕
                  </button>
                </li>
              );
            })}
          </ul>
        </section>

        <section className="panel stage-panel" aria-labelledby="stage-h">
          <h2 id="stage-h">
            Витрина {layout.width} × {layout.height}
          </h2>
          <div className="stage" ref={stageRef} style={{ aspectRatio: `${layout.width} / ${layout.height}` }}>
            <canvas ref={canvasRef} width={layout.width} height={layout.height} data-testid="preview" aria-label="Предпросмотр витрины" role="img" />
            {rects.map((r, i) => (
              <button
                type="button"
                key={i}
                className={`cell ${i === sel ? 'cell--selected' : ''} ${problemCells.has(i) ? 'cell--problem' : ''}`}
                style={{ left: `${(r.x / layout.width) * 100}%`, top: `${(r.y / layout.height) * 100}%`, width: `${(r.w / layout.width) * 100}%`, height: `${(r.h / layout.height) * 100}%` }}
                data-testid="cell"
                data-cell={i}
                aria-label={`Ячейка ${i + 1}${layout.cells[i].assetId ? '' : ', пусто'}${problemCells.has(i) ? ', есть проблема' : ''}`}
                aria-pressed={i === sel}
                onClick={() => setSelected(i)}
                onPointerDown={(e) => onPointerDown(i, e)}
                onPointerMove={onPointerMove}
                onPointerUp={() => (drag.current = null)}
                onPointerCancel={() => (drag.current = null)}
                onKeyDown={(e) => {
                  const step = e.shiftKey ? 0.25 : 0.05;
                  const map: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
                  if (map[e.key] && i === sel) {
                    e.preventDefault();
                    nudge(...map[e.key]);
                  }
                }}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  const id = e.dataTransfer.getData('text/x-asset');
                  const from = e.dataTransfer.getData('text/x-cell');
                  if (id) update((l) => replaceAsset(l, i, id));
                  else if (from !== '') update((l) => moveCell(l, Number(from), i));
                  setSelected(i);
                }}
              >
                {/* Ручка для перестановки ячеек: сама ячейка тянется указателем для выбора кадра. */}
                <span
                  className="cell__num"
                  draggable
                  title="Перетащите номер на другую ячейку, чтобы поменять их местами"
                  onPointerDown={(e) => e.stopPropagation()}
                  onDragStart={(e) => e.dataTransfer.setData('text/x-cell', String(i))}
                >
                  ⠿ {i + 1}
                </span>
              </button>
            ))}
          </div>
          <p className="muted hint">Перетащите фото внутри ячейки, чтобы выбрать кадр (или стрелки на выбранной ячейке). Ячейки можно перетаскивать друг на друга.</p>
          {showProblems && problems.length ? (
            <ul className="errors" role="alert" data-testid="problems">
              {problems.map((p) => (
                <li key={`${p.cell}-${p.kind}`}>
                  <button type="button" className="linkbtn" onClick={() => setSelected(p.cell)}>
                    {p.message}
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
          <CellInspector
            index={sel}
            count={rects.length}
            cell={cell}
            assets={assets}
            broken={broken}
            problem={showProblems ? problems.filter((p) => p.cell === sel).map((p) => p.message) : []}
            onPatch={(patch) => update((l) => patchCell(l, sel, patch))}
            onAsset={(id) => update((l) => replaceAsset(l, sel, id))}
            onNudge={nudge}
            onMove={(dir) => {
              update((l) => moveCell(l, sel, sel + dir));
              setSelected(sel + dir);
            }}
          />
          <div className="export">
            <button type="button" className="btn btn--primary btn--big" onClick={() => void exportPng()} disabled={loading} data-testid="export">
              Скачать PNG {layout.width} × {layout.height}
            </button>
            {!showProblems && problems.length ? <span className="muted">Перед скачиванием будет проверка: {problems.length} {problems.length === 1 ? 'замечание' : 'замечания'}</span> : null}
          </div>
        </section>

        <section className="panel inspector" aria-labelledby="insp-h">
          <h2 id="insp-h">Настройки</h2>
          <div className="field">
            <label htmlFor="size">Размер баннера</label>
            <select
              id="size"
              value={sizeKey}
              onChange={(e) => {
                if (e.target.value === 'custom') return;
                const [w, h] = e.target.value.split('x').map(Number);
                update((l) => ({ ...l, width: w, height: h, gap: Math.min(l.gap, maxGap({ width: w, height: h })), padding: Math.min(l.padding, maxGap({ width: w, height: h })) }));
              }}
            >
              {SIZES.map((s) => (
                <option key={s.label} value={`${s.w}x${s.h}`}>
                  {s.label}
                </option>
              ))}
              <option value="custom">свой размер</option>
            </select>
          </div>
          <form
            className="row"
            onSubmit={(e) => {
              e.preventDefault();
              const tw = Number(customW) || layout.width;
              const th = Number(customH) || layout.height;
              const w = clampSize(tw);
              const h = clampSize(th);
              // Не исправлять молча: сказать, что размер ограничен (раунд 3).
              setSizeNote(w !== tw || h !== th ? `Размер исправлен на ${w} × ${h}: каждая сторона от 200 до 4096 px` : null);
              update((l) => ({ ...l, width: w, height: h, gap: Math.min(l.gap, maxGap({ width: w, height: h })), padding: Math.min(l.padding, maxGap({ width: w, height: h })) }));
            }}
          >
            <div className="field">
              <label htmlFor="cw">Ширина, px</label>
              <input id="cw" inputMode="numeric" placeholder={String(layout.width)} value={customW} onChange={(e) => setCustomW(e.target.value.replace(/\D/g, ''))} />
            </div>
            <div className="field">
              <label htmlFor="ch">Высота, px</label>
              <input id="ch" inputMode="numeric" placeholder={String(layout.height)} value={customH} onChange={(e) => setCustomH(e.target.value.replace(/\D/g, ''))} />
            </div>
            <button type="submit" className="btn">
              Применить
            </button>
          </form>
          <p className={sizeNote ? 'small size-note' : 'muted small'} role={sizeNote ? 'status' : undefined} data-testid="size-note">
            {sizeNote ?? 'От 200 до 4096 px по каждой стороне.'}
          </p>

          <fieldset className="templates">
            <legend>Шаблон</legend>
            {TEMPLATES.map((t) => (
              <label key={t.id} className="check">
                <input type="radio" name="tpl" checked={layout.templateId === t.id} onChange={() => update((l) => withTemplate(l, t.id as TemplateId))} />
                {t.label}
              </label>
            ))}
          </fieldset>

          <div className="row">
            <div className="field">
              <label htmlFor="bg">Фон</label>
              <input id="bg" type="color" value={layout.background} onChange={(e) => update((l) => ({ ...l, background: e.target.value }))} />
            </div>
            <div className="field">
              <label htmlFor="gap">Промежуток, px</label>
              <input id="gap" type="number" min={0} max={limit} value={layout.gap} onChange={(e) => update((l) => ({ ...l, gap: clamp(Number(e.target.value) || 0, 0, limit) }))} />
            </div>
            <div className="field">
              <label htmlFor="pad">Поля, px</label>
              <input id="pad" type="number" min={0} max={limit} value={layout.padding} onChange={(e) => update((l) => ({ ...l, padding: clamp(Number(e.target.value) || 0, 0, limit) }))} />
            </div>
          </div>
          <div className="row">
            <div className="field">
              <label htmlFor="csize">Размер подписи, px</label>
              <input id="csize" type="number" min={12} max={72} value={layout.captionSize} onChange={(e) => update((l) => ({ ...l, captionSize: clamp(Number(e.target.value) || 12, 12, 72) }))} />
            </div>
            <div className="field">
              <label htmlFor="ccolor">Цвет подписи</label>
              <input id="ccolor" type="color" value={layout.captionColor} onChange={(e) => update((l) => ({ ...l, captionColor: e.target.value }))} />
            </div>
          </div>

        </section>
      </main>
    </div>
  );
}

function Thumb({ d }: { d: Drawable | undefined }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const ctx = c.getContext('2d')!;
    ctx.clearRect(0, 0, 64, 64);
    if (!d) return;
    const p = placeImage({ x: 0, y: 0, w: 64, h: 64 }, d.width, d.height, { fit: 'fill', offsetX: 0, offsetY: 0, zoom: 1 });
    ctx.drawImage(d.source, p.dx, p.dy, p.dw, p.dh);
  }, [d]);
  return <canvas ref={ref} width={64} height={64} className="thumb__img" aria-hidden="true" />;
}

interface CellProps {
  index: number;
  count: number;
  cell: CellContent;
  assets: AssetMeta[];
  broken: Map<string, string>;
  problem: string[];
  onPatch: (p: Partial<CellContent>) => void;
  onAsset: (id: string | null) => void;
  onNudge: (dx: number, dy: number) => void;
  onMove: (dir: -1 | 1) => void;
}

function CellInspector(p: CellProps) {
  const c = p.cell;
  return (
    <fieldset className="cellbox" data-testid="cell-inspector">
      <legend>Ячейка {p.index + 1}</legend>
      {p.problem.length ? (
        <ul className="errors">
          {p.problem.map((m) => (
            <li key={m}>{m}</li>
          ))}
        </ul>
      ) : null}
      <div className="field">
        <label htmlFor="cell-asset">Фото</label>
        <select id="cell-asset" value={c.assetId ?? ''} onChange={(e) => p.onAsset(e.target.value || null)}>
          <option value="">— пусто —</option>
          {p.assets.map((a) => (
            <option key={a.id} value={a.id} disabled={p.broken.has(a.id)}>
              {a.name}
              {p.broken.has(a.id) ? ' (не открылся)' : ''}
            </option>
          ))}
        </select>
      </div>
      <div className="row">
        <label className="check">
          <input type="radio" name="fit" checked={c.fit === 'fill'} onChange={() => p.onPatch({ fit: 'fill' })} /> Заполнить
        </label>
        <label className="check">
          <input type="radio" name="fit" checked={c.fit === 'fit'} onChange={() => p.onPatch({ fit: 'fit' })} /> Вписать целиком
        </label>
      </div>
      <div className="field">
        <label htmlFor="zoom">Приближение: {Math.round(c.zoom * 100)} %</label>
        <input id="zoom" type="range" min={1} max={3} step={0.05} value={c.zoom} onChange={(e) => p.onPatch({ zoom: Number(e.target.value) })} />
      </div>
      <div className="nudge" role="group" aria-label="Сдвиг кадра">
        <button type="button" className="btn" onClick={() => p.onNudge(0, -0.1)} aria-label="Кадр вверх">
          ↑
        </button>
        <button type="button" className="btn" onClick={() => p.onNudge(-0.1, 0)} aria-label="Кадр влево">
          ←
        </button>
        <button type="button" className="btn" onClick={() => p.onPatch({ offsetX: 0, offsetY: 0, zoom: 1 })}>
          По центру
        </button>
        <button type="button" className="btn" onClick={() => p.onNudge(0.1, 0)} aria-label="Кадр вправо">
          →
        </button>
        <button type="button" className="btn" onClick={() => p.onNudge(0, 0.1)} aria-label="Кадр вниз">
          ↓
        </button>
      </div>
      <div className="field">
        <label htmlFor="caption">Подпись</label>
        <textarea id="caption" rows={2} maxLength={200} value={c.caption} onChange={(e) => p.onPatch({ caption: e.target.value })} style={{ font: 'inherit' }} />
      </div>
      <div className="row">
        <button type="button" className="btn" disabled={p.index === 0} onClick={() => p.onMove(-1)}>
          ← Поменять с ячейкой {p.index}
        </button>
        <button type="button" className="btn" disabled={p.index >= p.count - 1} onClick={() => p.onMove(1)}>
          Поменять с ячейкой {p.index + 2} →
        </button>
      </div>
    </fieldset>
  );
}
