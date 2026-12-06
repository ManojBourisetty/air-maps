/**
 * Builds Air Maps' real-world infrastructure datasets from open data.
 *
 *   npm run data            # OurAirports (+ OpenStreetMap hazards when Overpass is reachable)
 *
 * Outputs (committed, so the app runs without network access):
 *   packages/core/src/data/generated/infrastructure.json  real heliports + medical helipads + OSM hazards per region
 *   apps/server/data/airports.json                        worldwide large/medium airports with runway headings
 *
 * Sources & licences:
 *   OurAirports (https://ourairports.com/data/) — public domain
 *   OpenStreetMap via Overpass API — © OpenStreetMap contributors, ODbL 1.0
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const INFRA = resolve(root, 'packages/core/src/data/generated/infrastructure.json');
const AIRPORTS = resolve(root, 'apps/server/data/airports.json');
const OA = 'https://davidmegginson.github.io/ourairports-data';
const UA = 'AirMaps-data-build/1.0 (+https://github.com/ManojBourisetty/air-maps)';

export interface InfraHeliport { id: string; name: string; lat: number; lon: number; elevationFt: number; municipality: string }
export interface InfraHazard { id: string; name: string; kind: string; lat: number; lon: number; source: string }
export interface Infrastructure {
  generatedAt: string;
  sources: string[];
  regions: Record<string, { heliports: InfraHeliport[]; hazards: InfraHazard[] }>;
}

/** Minimal RFC 4180 CSV parser (quoted fields, embedded commas/quotes/newlines). */
export function parseCsv(text: string): Record<string, string>[] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field); rows.push(row); row = []; field = '';
    } else field += c;
  }
  if (field || row.length) { row.push(field); rows.push(row); }
  const [head, ...body] = rows;
  return body.filter((r) => r.length === head.length).map((r) => Object.fromEntries(head.map((h, i) => [h, r[i]])));
}

const MEDICAL = /hospital|medical|health|clinic|\bhosp\b|med(ical)? c(en)?t(e)?r|infirmary|ambulance|nhs|trauma|医院|病院|santa casa|hôpital|hopital|krankenhaus|klinik/i;
const EXCLUDE = /naval|navy|army|air base|\bafb\b|military|police|fire|coast guard|palace|prison|correctional|camp |\bbase\b|marine corps|polícia|policia|bombeiros/i;

const nm = (a: { lat: number; lon: number }, b: { lat: number; lon: number }) =>
  Math.hypot(a.lat - b.lat, (a.lon - b.lon) * Math.cos((a.lat * Math.PI) / 180)) * 60;

async function get(url: string, init?: RequestInit, timeoutMs = 60_000): Promise<Response> {
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await fetch(url, { ...init, headers: { 'user-agent': UA, ...init?.headers }, signal: AbortSignal.timeout(timeoutMs) });
      if (res.ok) return res;
      if (attempt >= 2 || (res.status !== 429 && res.status < 500)) throw new Error(`${url} → HTTP ${res.status}`);
    } catch (e) {
      if (attempt >= 2) throw e;
    }
    await new Promise((r) => setTimeout(r, 2000 * 2 ** attempt));
  }
}

/** Overpass: stadiums, schools, prisons, power plants and nature reserves (ground-risk) per region. */
async function osmHazards(id: string, b: [number, number, number, number]): Promise<InfraHazard[]> {
  const bbox = `${b[1]},${b[0]},${b[3]},${b[2]}`;
  const q = `[out:json][timeout:60];(
    nwr["leisure"="stadium"](${bbox});
    nwr["amenity"="prison"](${bbox});
    nwr["power"="plant"](${bbox});
    nwr["amenity"="hospital"]["emergency"="yes"](${bbox});
    nwr["amenity"="school"]["name"](${bbox});
  );out center 400;`;
  const res = await get('https://overpass-api.de/api/interpreter', { method: 'POST', body: new URLSearchParams({ data: q }) }, 90_000);
  const body = (await res.json()) as { elements: { type: string; id: number; lat?: number; lon?: number; center?: { lat: number; lon: number }; tags?: Record<string, string> }[] };
  const kindOf = (t: Record<string, string>) =>
    t.leisure === 'stadium' ? 'stadium' : t.amenity === 'prison' ? 'prison' : t.power === 'plant' ? 'power' : t.amenity === 'hospital' ? 'hospital' : 'school';
  const out: InfraHazard[] = [];
  const perKind: Record<string, number> = {};
  const caps: Record<string, number> = { stadium: 25, prison: 15, power: 20, hospital: 40, school: 60 };
  for (const e of body.elements) {
    const p = e.center ?? (e.lat != null ? { lat: e.lat, lon: e.lon! } : undefined);
    if (!p || !e.tags?.name) continue;
    const kind = kindOf(e.tags);
    if ((perKind[kind] = (perKind[kind] ?? 0) + 1) > caps[kind]) continue;
    out.push({ id: `osm-${e.type[0]}${e.id}`, name: e.tags.name, kind, lat: +p.lat.toFixed(5), lon: +p.lon.toFixed(5), source: 'OpenStreetMap (ODbL)' });
  }
  console.log(`  ${id}: ${out.length} OSM hazards`);
  return out;
}

async function main() {
  mkdirSync(dirname(INFRA), { recursive: true });
  mkdirSync(dirname(AIRPORTS), { recursive: true });
  const previous: Infrastructure | undefined = existsSync(INFRA) ? JSON.parse(readFileSync(INFRA, 'utf8')) : undefined;
  if (!previous) writeFileSync(INFRA, JSON.stringify({ generatedAt: '', sources: [], regions: {} }));
  const { world } = await import('../packages/core/src/index.ts');

  console.log('Downloading OurAirports…');
  const airports = parseCsv(await (await get(`${OA}/airports.csv`)).text());
  const runways = parseCsv(await (await get(`${OA}/runways.csv`)).text());
  console.log(`  ${airports.length} airports, ${runways.length} runways`);

  // ---- Worldwide airports for great-circle routing (planes & jets anywhere) ----
  const headings = new Map<string, number[]>();
  for (const r of runways) {
    if (r.closed === '1') continue;
    const h = Number(r.le_heading_degT);
    if (!Number.isFinite(h) || !r.le_heading_degT) continue;
    const list = headings.get(r.airport_ident) ?? [];
    list.push(Math.round(h));
    headings.set(r.airport_ident, list);
  }
  const world_airports = airports
    .filter((a) => (a.type === 'large_airport' || a.type === 'medium_airport') && (a.icao_code || a.gps_code || a.ident).length === 4)
    .map((a) => [
      a.icao_code || a.gps_code || a.ident,
      a.iata_code || '',
      a.name,
      +Number(a.latitude_deg).toFixed(4),
      +Number(a.longitude_deg).toFixed(4),
      Number(a.elevation_ft) || 0,
      a.iso_country,
      a.municipality,
      a.type === 'large_airport' ? 1 : 0,
      headings.get(a.ident)?.[0] ?? null,
    ]);
  writeFileSync(
    AIRPORTS,
    JSON.stringify({
      source: 'OurAirports (public domain) — https://ourairports.com/data/',
      generatedAt: new Date().toISOString(),
      columns: ['icao', 'iata', 'name', 'lat', 'lon', 'elevationFt', 'country', 'city', 'large', 'runwayHeadingDeg'],
      rows: world_airports,
    }),
  );
  console.log(`  wrote ${world_airports.length} airports → apps/server/data/airports.json`);

  // ---- Real heliports and medical helipads per region ----
  const heli = airports.filter((a) => a.type === 'heliport');
  const infra: Infrastructure = { generatedAt: new Date().toISOString(), sources: ['OurAirports (public domain)'], regions: {} };
  let osmOk = true;
  for (const r of world.REGIONS) {
    const [w, s, e, n] = r.region.bounds;
    const inside = heli
      .map((a) => ({ a, lat: Number(a.latitude_deg), lon: Number(a.longitude_deg) }))
      .filter(({ lat, lon }) => lon >= w && lon <= e && lat >= s && lat <= n);
    const curated = r.places.filter((p) => p.kind !== 'waypoint');
    const medical: InfraHazard[] = inside
      .filter(({ a }) => MEDICAL.test(a.name))
      .slice(0, 40)
      .map(({ a, lat, lon }) => ({ id: `oa-${a.ident}`, name: a.name.replace(/ (Heliport|Helipad|Helistop)$/i, ''), kind: 'hospital', lat, lon, source: 'OurAirports (public domain)' }));
    // Civil heliports usable as air-taxi landing sites: prefer "Heliport" (ground level) over rooftop "Helipad",
    // spread out (≥ 1.5 nm apart), away from curated sites, max 16 per region.
    const candidates = inside
      .filter(({ a }) => !MEDICAL.test(a.name) && !EXCLUDE.test(a.name))
      .sort((x, y) => Number(/heliport/i.test(y.a.name)) - Number(/heliport/i.test(x.a.name)));
    const picked: InfraHeliport[] = [];
    for (const { a, lat, lon } of candidates) {
      if (picked.length >= 16) break;
      const p = { lat, lon };
      if (picked.some((q) => nm(q, p) < 1.5) || curated.some((q) => nm(q, p) < 0.8)) continue;
      picked.push({ id: `HP-${a.ident}`, name: a.name, lat, lon, elevationFt: Number(a.elevation_ft) || 0, municipality: a.municipality });
    }
    let osm: InfraHazard[] = previous?.regions[r.region.id]?.hazards.filter((h) => h.source.startsWith('OpenStreetMap')) ?? [];
    if (osmOk && process.env.SKIP_OSM !== '1') {
      try {
        osm = await osmHazards(r.region.id, r.region.bounds);
      } catch (err) {
        osmOk = false;
        console.warn(`  Overpass unavailable (${(err as Error).message}); keeping previous OSM hazards`);
      }
    }
    infra.regions[r.region.id] = { heliports: picked, hazards: [...medical, ...osm] };
    console.log(`  ${r.region.id}: ${picked.length} heliports, ${medical.length} medical helipads, ${osm.length} OSM hazards`);
  }
  if (Object.values(infra.regions).some((x) => x.hazards.some((h) => h.source.startsWith('OpenStreetMap')))) {
    infra.sources.push('OpenStreetMap contributors (ODbL 1.0)');
  }
  writeFileSync(INFRA, JSON.stringify(infra, null, 1));
  console.log('Done.');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
