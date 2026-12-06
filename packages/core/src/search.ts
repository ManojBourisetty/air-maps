import type { Place, SearchResult, Track } from './types.ts';

const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

function scoreText(q: string, fields: (string | undefined)[], exact: (string | undefined)[]): number {
  let best = 0;
  for (const e of exact) if (e && norm(e) === q) best = Math.max(best, 100);
  for (const f of fields) {
    if (!f) continue;
    const s = norm(f);
    if (s === q) best = Math.max(best, 95);
    else if (s.startsWith(q)) best = Math.max(best, 80);
    else if (s.split(/[\s\-–/()]+/).some((w) => w.startsWith(q))) best = Math.max(best, 65);
    else if (s.includes(q)) best = Math.max(best, 40);
  }
  return best;
}

const KIND_LABEL: Record<string, string> = { airport: 'Airport', vertiport: 'Vertiport', waypoint: 'Waypoint', spaceport: 'Spaceport' };

/** Search places and live flights. Airports/vertiports rank above waypoints on ties. */
export function search(
  query: string,
  places: Place[],
  tracks: Track[] = [],
  limit = 8,
  regions: { id: string; name: string; country: string; center: { lat: number; lon: number } }[] = [],
): SearchResult[] {
  const q = norm(query.trim());
  if (!q) return [];
  const results: SearchResult[] = [];
  for (const p of places) {
    const s = scoreText(q, [p.name, p.city, p.code, p.id], [p.code, p.id]);
    if (!s) continue;
    const kindBoost = p.kind === 'waypoint' ? -10 : p.kind === 'vertiport' ? 2 : 0;
    results.push({
      id: p.id,
      kind: p.kind,
      title: p.name,
      subtitle: [KIND_LABEL[p.kind], p.code, p.city, p.country].filter(Boolean).join(' · '),
      lat: p.lat,
      lon: p.lon,
      score: s + kindBoost,
      region: p.region,
    });
  }
  for (const r of regions) {
    const s = scoreText(q, [r.name, r.country], [r.name]);
    if (!s) continue;
    results.push({ id: r.id, kind: 'region', title: r.name, subtitle: `City region · ${r.country}`, lat: r.center.lat, lon: r.center.lon, score: s + 5, region: r.id });
  }
  for (const t of tracks) {
    const s = scoreText(q, [t.callsign, t.id], [t.callsign]);
    if (!s) continue;
    results.push({
      id: t.id,
      kind: 'flight',
      title: t.callsign,
      subtitle: `Live flight · ${t.vehicle}${t.origin && t.destination ? ` · ${t.origin} → ${t.destination}` : ''}`,
      lat: t.lat,
      lon: t.lon,
      score: s - 3,
      region: t.region,
    });
  }
  return results.sort((a, b) => b.score - a.score || a.title.localeCompare(b.title)).slice(0, limit);
}
