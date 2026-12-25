import names from '../../src-tauri/src/target_names.json' with { type: 'json' };
import { getLocale } from '../i18n.ts';

type Catalog = Record<string, string[]>;
export const norm = (s: string) => s.toUpperCase().replace(/\s/g, '');
export function commonName(id: string) {
  return names[norm(id) as keyof typeof names]?.[getLocale()] ?? '';
}

// Extend only the desktop index. CLI and MCP still consume the Rust catalog.
export function desktopCatalog(base: Catalog) {
  const catalog = { ...base };
  for (const [id, namesForTarget] of Object.entries(names)) {
    const tags = [...new Set([id, ...base[id] ?? [], ...Object.values(namesForTarget)])];
    for (const tag of tags) catalog[norm(tag)] = tags;
  }
  return catalog;
}
