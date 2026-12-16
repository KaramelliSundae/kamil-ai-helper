/**
 * Kamil's room state and customizable wall color, persisted in SecureStore.
 *
 * Upgrade vs. new-install detection:
 * - If this key does not exist yet AND the user already had a saved connection from an older version,
 *   they start in the old dirty room (`clean: false`) and receive the one-time "Kamil'i ödüllendir" option.
 * - Brand-new installs (no prior saved connection) start directly in the clean room (`clean: true`) with no prompt.
 */
import * as SecureStore from 'expo-secure-store';
import { useEffect, useState } from 'react';

const KEY = 'kamil_room_prefs';

export type WallPreset = { id: string; label: string; hex: string };

export const WALL_PRESETS: WallPreset[] = [
  { id: 'sage', label: 'Adaçayı', hex: '#8fa896' },
  { id: 'oatmeal', label: 'Yulaf', hex: '#c2b39b' },
  { id: 'slate', label: 'Gri Mavi', hex: '#7f97ae' },
  { id: 'terracotta', label: 'Kiremit', hex: '#bf8b78' },
  { id: 'lavender', label: 'Lavanta', hex: '#9a92ad' },
  { id: 'olive', label: 'Koyu Zeytin', hex: '#636d65' },
  { id: 'dynamic', label: 'Tema rengi', hex: 'dynamic' },
];

export const DEFAULT_WALL = 'sage';

export type RoomPrefs = {
  clean: boolean;
  wallColor: string;
};

let current: RoomPrefs = { clean: true, wallColor: DEFAULT_WALL };
const listeners = new Set<(next: RoomPrefs) => void>();

function notify(next: RoomPrefs) {
  current = next;
  listeners.forEach((fn) => fn(next));
}

async function persist(next: RoomPrefs): Promise<void> {
  notify(next);
  try {
    await SecureStore.setItemAsync(KEY, JSON.stringify(next));
  } catch {
    // non-fatal if storage is temporarily locked
  }
}

export async function initRoomPrefs(hasExistingConnection: boolean): Promise<RoomPrefs> {
  try {
    const raw = await SecureStore.getItemAsync(KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<RoomPrefs>;
      const loaded: RoomPrefs = {
        clean: parsed.clean !== false,
        wallColor: typeof parsed.wallColor === 'string' && parsed.wallColor ? parsed.wallColor : DEFAULT_WALL,
      };
      notify(loaded);
      return loaded;
    }
  } catch {
    // fall through to first-time init
  }
  const initial: RoomPrefs = {
    clean: !hasExistingConnection,
    wallColor: DEFAULT_WALL,
  };
  await persist(initial);
  return initial;
}

export function getRoomPrefs(): RoomPrefs {
  return current;
}

export function setWallColor(wallColor: string): Promise<void> {
  return persist({ ...current, wallColor });
}

export function markRoomCleaned(wallColor?: string): Promise<void> {
  return persist({ clean: true, wallColor: wallColor ?? current.wallColor });
}

export function useRoomPrefs(): RoomPrefs {
  const [prefs, setPrefs] = useState<RoomPrefs>(current);
  useEffect(() => {
    listeners.add(setPrefs);
    setPrefs(current);
    return () => {
      listeners.delete(setPrefs);
    };
  }, []);
  return prefs;
}

export function resolveWallHex(wallColor: string, dynamicFallback?: string): string {
  if (wallColor === 'dynamic') return dynamicFallback || '#8fa896';
  const preset = WALL_PRESETS.find((item) => item.id === wallColor);
  if (preset && preset.hex !== 'dynamic') return preset.hex;
  if (/^#[0-9a-f]{6}$/i.test(wallColor)) return wallColor;
  return '#8fa896';
}
