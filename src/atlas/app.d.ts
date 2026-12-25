import type { astroView, Library, PlanEdit, PlanItem, Site, SkyWindow } from '../data';
import type { Locale } from '../i18n';
import type { Night } from './forecast';
import type { geometry } from './windows.js';

export interface AtlasPreview {
  model: Night;
  site: Site & { temporary?: boolean };
  windowDef: SkyWindow;
  boundary: ReturnType<typeof geometry>;
  focusPlan(item: PlanItem): void;
}

export type PlanOrigin = { start: Date; temporary?: Site };

export interface AtlasProps {
  works: ReturnType<typeof astroView>;
  sites: Site[];
  prefs: Library['prefs'];
  catalog: Library['catalog'];
  queue: PlanItem[];
  locale: Locale;
  syncTime?: string;
  focus: { target?: string | PlanItem };
  viewPhoto(id: string, ids: string[]): void;
  manageSites(): void;
  previewOpen: boolean;
  previewPlans(preview: AtlasPreview): void;
  editPlan(edit: PlanEdit): Promise<boolean>;
  save(key: 'layers' | 'skySelection', value: unknown): void;
}

// Only small, serializable view state survives unmounting.
export interface AtlasSession {
  viewAz: number;
  viewAlt: number;
  zoom: number;
  locked: boolean;
  live: boolean;
  time: number;
  heat: boolean;
  year: string;
  id: string;
  target: string;
  src?: string;
  patch?: string;
  custom?: { id: string; ra: number; dec: number; custom: true };
}

export interface AtlasController {
  update(props: AtlasProps): void;
  destroy(): AtlasSession;
}
export function mountAtlas(root: HTMLElement, props: AtlasProps, session?: AtlasSession): AtlasController;
