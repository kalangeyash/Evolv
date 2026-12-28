/**
 * Favourite and recently viewed demonstrations, per account on this device.
 * The key ends in the user id, so signing out or switching account removes
 * it with the rest of the account's local data (lib/offline/local-data.ts).
 */
import { LOCAL_PREFIX } from "@/lib/offline/local-data";

export interface Personal3D { favorites: string[]; recent: string[] }
export const MAX_RECENT = 12;
export const personalKey = (userId: string) => `${LOCAL_PREFIX}exercise3d:${userId}`;

const strings = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
export function parsePersonal(raw: string | null): Personal3D {
  try {
    const p = JSON.parse(raw ?? "{}") as Partial<Personal3D> | null;
    return { favorites: strings(p?.favorites), recent: strings(p?.recent).slice(0, MAX_RECENT) };
  } catch {
    return { favorites: [], recent: [] };
  }
}
export const toggleFavorite = (p: Personal3D, id: string): Personal3D => ({ ...p, favorites: p.favorites.includes(id) ? p.favorites.filter((x) => x !== id) : [...p.favorites, id] });
export const addRecent = (p: Personal3D, id: string): Personal3D => ({ ...p, recent: [id, ...p.recent.filter((x) => x !== id)].slice(0, MAX_RECENT) });
