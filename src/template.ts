/// <reference types="vite/client" />
import templateUrl from '../templates/golden-template.xlsx?url';

let cache: Promise<Uint8Array> | null = null;

/** Fetch the golden workbook that ships with the app (same-origin, works offline). */
export function loadTemplate(): Promise<Uint8Array> {
  if (!cache) {
    cache = fetch(templateUrl)
      .then((res) => {
        if (!res.ok) throw new Error(`Could not load golden template (${res.status})`);
        return res.arrayBuffer();
      })
      .then((buf) => new Uint8Array(buf))
      .catch((err) => {
        cache = null;
        throw err;
      });
  }
  return cache;
}
