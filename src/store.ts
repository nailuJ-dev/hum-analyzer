// localStorage-backed persistence for settings and the episode log.
// Falls back to in-memory if storage is unavailable (private mode). No DOM deps
// beyond localStorage.

import type { EpisodeRecord, Settings } from './types';

const KEY_SETTINGS = 'hum.settings.v1';
const KEY_EPISODES = 'hum.episodes.v1';

export const defaultSettings: Settings = {
  viewRangeHz: 2000,
  averaging: true,
  autoEpisodes: true,
  thresholdDb: 8,
};

let memEpisodes: EpisodeRecord[] | null = null;
let memSettings: Settings | null = null;

function available(): boolean {
  try {
    const k = '__hum_test__';
    localStorage.setItem(k, '1');
    localStorage.removeItem(k);
    return true;
  } catch {
    return false;
  }
}
const canStore = available();

export function loadSettings(): Settings {
  if (!canStore) return memSettings ?? { ...defaultSettings };
  try {
    const raw = localStorage.getItem(KEY_SETTINGS);
    return raw ? { ...defaultSettings, ...JSON.parse(raw) } : { ...defaultSettings };
  } catch {
    return { ...defaultSettings };
  }
}

export function saveSettings(s: Settings): void {
  if (!canStore) { memSettings = s; return; }
  try { localStorage.setItem(KEY_SETTINGS, JSON.stringify(s)); } catch { /* ignore */ }
}

export function loadEpisodes(): EpisodeRecord[] {
  if (!canStore) return memEpisodes ?? [];
  try {
    const raw = localStorage.getItem(KEY_EPISODES);
    return raw ? (JSON.parse(raw) as EpisodeRecord[]) : [];
  } catch {
    return [];
  }
}

export function saveEpisodes(list: EpisodeRecord[]): void {
  if (!canStore) { memEpisodes = list; return; }
  try { localStorage.setItem(KEY_EPISODES, JSON.stringify(list)); } catch { /* ignore */ }
}

export function storageAvailable(): boolean { return canStore; }
