import { clampSize, emptyCell, MAX_CELLS, newLayout, TEMPLATES, templateCount, type CellContent, type Layout, type TemplateId } from './layout-editor';

// Модуль project-store. IndexedDB «storefront-collage»: хранилище assets (файлы фото как Blob)
// и project (композиция). Композиция маленькая: при закрытии вкладки её синхронно дублирует localStorage.
// Перенос между устройствами — файл проекта JSON с фото внутри (data URL).

export interface AssetMeta {
  id: string;
  name: string;
  type: string;
  size: number;
  width: number;
  height: number;
  addedAt: number;
}

export interface StoredAsset extends AssetMeta {
  blob: Blob;
}

export interface Project {
  layout: Layout;
  /** Порядок фото на панели. */
  assetOrder: string[];
  savedAt: number;
}

const DB = 'storefront-collage';
const BACKUP = 'sfc.v1.project-backup';
export const FILE_FORMAT = 'storefront-collage';

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => {
      r.result.createObjectStore('assets', { keyPath: 'id' });
      r.result.createObjectStore('project');
    };
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error ?? new Error('IndexedDB недоступна'));
    r.onblocked = () => reject(new Error('IndexedDB заблокирована'));
  });
}

export class ProjectStore {
  private db: Promise<IDBDatabase> | null = null;
  private conn() {
    this.db ??= open().catch((e) => {
      this.db = null;
      throw e;
    });
    return this.db;
  }
  private async run<T>(store: 'assets' | 'project', mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {
    const db = await this.conn();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(store, mode);
      const req = fn(tx.objectStore(store));
      tx.oncomplete = () => resolve(req ? req.result : undefined);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error ?? new Error('Запись прервана, возможно, не хватает места'));
    });
  }
  putAsset(a: StoredAsset) {
    return this.run('assets', 'readwrite', (s) => s.put(a));
  }
  deleteAsset(id: string) {
    return this.run('assets', 'readwrite', (s) => s.delete(id));
  }
  async allAssets(): Promise<StoredAsset[]> {
    return ((await this.run<StoredAsset[]>('assets', 'readonly', (s) => s.getAll() as IDBRequest<StoredAsset[]>)) ?? []).filter(
      (a) => a && typeof a.id === 'string' && a.blob instanceof Blob,
    );
  }
  saveProject(p: Project) {
    return this.run('project', 'readwrite', (s) => s.put(p, 'current'));
  }
  async loadProject(): Promise<Project | null> {
    return ((await this.run<Project>('project', 'readonly', (s) => s.get('current') as IDBRequest<Project>)) as Project | undefined) ?? null;
  }
  async clearAll() {
    await this.run('assets', 'readwrite', (s) => s.clear());
    await this.run('project', 'readwrite', (s) => s.clear());
  }
}

// ---------- проверка данных ----------

const HEX = /^#[0-9a-f]{6}$/i;
const num = (v: unknown, lo: number, hi: number, d: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d);

export function normalizeLayout(raw: unknown): Layout {
  const base = newLayout();
  if (!raw || typeof raw !== 'object') return base;
  const r = raw as Partial<Layout> & { cells?: unknown };
  const templateId: TemplateId = TEMPLATES.some((t) => t.id === r.templateId) ? (r.templateId as TemplateId) : base.templateId;
  const width = typeof r.width === 'number' ? clampSize(r.width) : base.width;
  const height = typeof r.height === 'number' ? clampSize(r.height) : base.height;
  const n = templateCount(templateId);
  const rawCells = Array.isArray(r.cells) ? r.cells : [];
  // Скрытые ячейки сверх шаблона тоже сохраняются (до 6), чтобы смена шаблона была обратимой.
  const cells: CellContent[] = Array.from({ length: Math.max(n, Math.min(MAX_CELLS, rawCells.length)) }, (_, i) => {
    const c = rawCells[i] as Partial<CellContent> | undefined;
    if (!c || typeof c !== 'object') return emptyCell();
    return {
      assetId: typeof c.assetId === 'string' ? c.assetId : null,
      fit: c.fit === 'fit' ? 'fit' : 'fill',
      offsetX: num(c.offsetX, -1, 1, 0),
      offsetY: num(c.offsetY, -1, 1, 0),
      zoom: num(c.zoom, 1, 4, 1),
      caption: typeof c.caption === 'string' ? c.caption.slice(0, 200) : '',
    };
  });
  const limit = Math.floor(Math.min(width, height) / 8);
  return {
    version: 1,
    width,
    height,
    templateId,
    background: typeof r.background === 'string' && HEX.test(r.background) ? r.background : base.background,
    gap: num(r.gap, 0, limit, Math.min(base.gap, limit)),
    padding: num(r.padding, 0, limit, Math.min(base.padding, limit)),
    captionSize: num(r.captionSize, 12, 72, base.captionSize),
    captionColor: typeof r.captionColor === 'string' && HEX.test(r.captionColor) ? r.captionColor : base.captionColor,
    captionBand: base.captionBand,
    cells,
  };
}

export function writeBackup(storage: Storage | null, p: Project): void {
  try {
    storage?.setItem(BACKUP, JSON.stringify(p));
  } catch {
    /* переполнено — остаётся IndexedDB */
  }
}

export function readBackup(storage: Storage | null): Project | null {
  try {
    const raw = storage?.getItem(BACKUP);
    if (!raw) return null;
    const p = JSON.parse(raw) as Partial<Project>;
    if (typeof p.savedAt !== 'number') return null;
    return { layout: normalizeLayout(p.layout), assetOrder: Array.isArray(p.assetOrder) ? p.assetOrder.filter((x) => typeof x === 'string') : [], savedAt: p.savedAt };
  } catch {
    return null;
  }
}

export function clearBackup(storage: Storage | null): void {
  try {
    storage?.removeItem(BACKUP);
  } catch {
    /* ignore */
  }
}

// ---------- файл проекта ----------

function toDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}

export async function exportProjectFile(p: Project, assets: StoredAsset[]): Promise<string> {
  const used = new Set(p.assetOrder);
  const list = await Promise.all(
    assets.filter((a) => used.has(a.id)).map(async ({ blob, ...meta }) => ({ ...meta, data: await toDataUrl(blob) })),
  );
  return JSON.stringify({ format: FILE_FORMAT, version: 1, layout: p.layout, assetOrder: p.assetOrder, assets: list });
}

export type ImportedProject = { ok: true; project: Project; assets: StoredAsset[] } | { ok: false; error: string };

export async function importProjectFile(text: string): Promise<ImportedProject> {
  let raw: { format?: unknown; layout?: unknown; assetOrder?: unknown; assets?: unknown };
  try {
    raw = JSON.parse(text.replace(/^﻿/, ''));
  } catch {
    return { ok: false, error: 'файл повреждён или это не JSON' };
  }
  if (!raw || typeof raw !== 'object' || raw.format !== FILE_FORMAT) return { ok: false, error: 'это не проект витрины' };
  const assets: StoredAsset[] = [];
  for (const a of Array.isArray(raw.assets) ? raw.assets : []) {
    const x = a as Partial<AssetMeta> & { data?: unknown };
    if (typeof x.id !== 'string' || typeof x.data !== 'string' || !x.data.startsWith('data:image/')) continue;
    const blob = await (await fetch(x.data)).blob();
    assets.push({
      id: x.id,
      name: typeof x.name === 'string' ? x.name.slice(0, 200) : 'фото',
      type: blob.type,
      size: blob.size,
      width: num(x.width, 1, 100000, 1),
      height: num(x.height, 1, 100000, 1),
      addedAt: num(x.addedAt, 0, 1e15, Date.now()),
      blob,
    });
  }
  const ids = new Set(assets.map((a) => a.id));
  const layout = normalizeLayout(raw.layout);
  layout.cells = layout.cells.map((c) => (c.assetId && !ids.has(c.assetId) ? { ...c, assetId: null } : c));
  const order = (Array.isArray(raw.assetOrder) ? raw.assetOrder : []).filter((x): x is string => typeof x === 'string' && ids.has(x));
  for (const id of ids) if (!order.includes(id)) order.push(id);
  return { ok: true, project: { layout, assetOrder: order, savedAt: Date.now() }, assets };
}
