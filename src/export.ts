import JSZip from 'jszip';
import { gridToMap18 } from './capture';
import { clearanceAt } from './rail';
import type { AuditEvent } from './audit';
import type { SourceRef } from './sources';
import {
  GRID,
  MAP,
  MAX_ASSETS,
  WALL,
  clamp,
  deriveAssets,
  escapeXml,
  round,
  sanitizeText,
  type Asset,
  type Cartridge,
} from './types';

export interface ExportCheck {
  id: string;
  ok: boolean;
  detail: string;
}

export class ExportValidationError extends Error {
  checks: ExportCheck[];
  constructor(message: string, checks: ExportCheck[]) {
    super(message);
    this.name = 'ExportValidationError';
    this.checks = checks;
  }
}

export interface XmlParserLike {
  parseFromString(text: string, type: string): Document;
}

export interface BuildOptions {
  parser?: XmlParserLike;
  /** Optional audit trail appended to the Read Me sheet (rows after existing content). */
  audit?: AuditEvent[];
  /** Optional assumption sources appended to the Read Me sheet (rows after existing content). */
  sources?: SourceRef[];
  /** Optional 3D model stills embedded on the Dashboard sheet (below the charts). */
  images?: WorkbookImage[];
  /** Optional caption written above the first embedded image (Dashboard!B47). */
  imagesTitle?: string;
}

/** A picture embedded on the Dashboard sheet (anchored to a cell, sized in pixels). */
export interface WorkbookImage {
  /** data:image/jpeg;base64,... or data:image/png;base64,... */
  dataUrl: string;
  /** Top-left anchor cell in A1 notation, e.g. 'B48'. */
  anchor: string;
  widthPx: number;
  heightPx: number;
  /** Accessible name stored in the drawing (e.g. "3D twin — whole plant"). */
  name?: string;
}

export interface BuildResult {
  bytes: Uint8Array;
  checks: ExportCheck[];
  fileName: string;
}

const DATA_FIRST_ROW = 6;
const DATA_ROWS = 40;
/** Excel 2007-safe functions only; anything newer or volatile is rejected. */
const FORBIDDEN_FORMULA =
  /\b(?:_xlfn|_xlws|OFFSET|INDIRECT|NOW|TODAY|RAND|RANDBETWEEN|LET|LAMBDA|XLOOKUP|XMATCH|SEQUENCE|FILTER|SORT|UNIQUE|TEXTJOIN|IFS|MAXIFS|MINIFS|SWITCH|CONCAT|SINGLE|ANCHORARRAY|WEBSERVICE|FILTERXML|STOCKHISTORY|CELL|INFO|SHEET|SHEETS)\s*\(/i;

export function slugify(input: string): string {
  const s = String(input ?? '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return s || 'paper-twin';
}

function colLetter(index: number): string {
  // 1-based column index -> A..Z, AA..
  let n = index;
  let out = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Pre-flight on the cartridge (before any XML is generated)
// ---------------------------------------------------------------------------

export function preflightCartridge(cartridge: Cartridge): ExportCheck[] {
  const checks: ExportCheck[] = [];
  const push = (id: string, ok: boolean, detail: string) => checks.push({ id, ok, detail });
  const grid = cartridge.grid;
  const assets = cartridge.assets;
  const map = gridToMap18(grid);

  push('schema', cartridge.schemaVersion === '2.1', `schemaVersion ${cartridge.schemaVersion}`);

  let gridOk = grid.length === GRID * GRID;
  const gridIds = new Set<number>();
  let wallCount = 0;
  let floorCount = 0;
  for (let i = 0; i < grid.length; i++) {
    const v = grid[i];
    if (v === 0) floorCount++;
    else if (v === WALL) wallCount++;
    else if (Number.isInteger(v) && v >= 1 && v <= MAX_ASSETS) gridIds.add(v);
    else gridOk = false;
  }
  push('grid-values', gridOk, gridOk ? `${floorCount} floor, ${wallCount} wall, ${gridIds.size} machine id(s)` : 'grid has invalid tile values');
  push('grid-floor', floorCount > 0, `${floorCount} walkable tile(s)`);

  const assetOk = assets.length <= MAX_ASSETS && assets.every((a) => Number.isInteger(a.id) && a.id >= 1 && a.id <= MAX_ASSETS);
  const ids = assets.map((a) => a.id);
  const unique = new Set(ids).size === ids.length;
  push('asset-ids', assetOk && unique, `${assets.length} asset(s), unique ids: ${unique}`);
  const sameSet = gridIds.size === new Set(ids).size && [...gridIds].every((id) => ids.includes(id));
  push('grid-asset-match', sameSet, `grid ids [${[...gridIds].sort((a, b) => a - b).join(',')}] vs assets [${[...new Set(ids)].sort((a, b) => a - b).join(',')}]`);

  let fieldsOk = true;
  let textOk = true;
  for (const a of assets) {
    if (![a.load, a.temp, a.scrap, a.kw, a.nearestRailT, a.active].every((v) => Number.isFinite(v))) fieldsOk = false;
    if (a.active !== 0 && a.active !== 1) fieldsOk = false;
    if (!Number.isFinite(a.risk) || !Number.isFinite(a.burn)) fieldsOk = false;
    const name = sanitizeText(a.name, 24);
    const zone = sanitizeText(a.zone, 16);
    const pb = sanitizeText(a.playbook, 64);
    if (!name || !zone || !pb) textOk = false;
  }
  push('asset-fields', fieldsOk, fieldsOk ? 'all numeric fields finite, active is 0/1' : 'non-finite numeric field or bad active flag');
  push('asset-text', textOk, textOk ? 'names, zones and playbooks fit their character budgets' : 'empty name, zone or playbook after sanitising');

  let paramsOk = [cartridge.params.downtimeNprHr, cartridge.params.tariffNprKwh, cartridge.params.unitsPerHr, cartridge.params.unitMarginNpr].every(
    (v) => Number.isFinite(v) && v >= 0,
  );
  push('params', paramsOk, `downtime ${cartridge.params.downtimeNprHr}, tariff ${cartridge.params.tariffNprKwh}, units ${cartridge.params.unitsPerHr}, margin ${cartridge.params.unitMarginNpr}`);

  let railOk = cartridge.rail.length === 100;
  let boundsOk = true;
  let floorOk = true;
  let clearanceMin = Infinity;
  for (const p of cartridge.rail) {
    if (![p.x, p.y, p.yaw].every((v) => Number.isFinite(v))) {
      railOk = false;
      continue;
    }
    if (p.x < 1.35 - 1e-3 || p.x > 16.65 + 1e-3 || p.y < 1.35 - 1e-3 || p.y > 16.65 + 1e-3) boundsOk = false;
    const tx = Math.floor(clamp(p.x, 0, MAP - 1e-6));
    const ty = Math.floor(clamp(p.y, 0, MAP - 1e-6));
    if (map[ty]?.[tx] !== 0) floorOk = false;
    const c = clearanceAt(map, p.x, p.y);
    clearanceMin = Math.min(clearanceMin, c);
  }
  push('rail-length', railOk, `${cartridge.rail.length} rail point(s), expected 100`);
  push('rail-bounds', boundsOk, 'all rail points inside [1.35, 16.65] x [1.35, 16.65]');
  push('rail-floor', floorOk, 'every rail point stands on a walkable tile');
  push('rail-clearance', clearanceMin >= 0.35 - 2e-3, `minimum clearance ${clearanceMin === Infinity ? 'n/a' : clearanceMin.toFixed(4)} (need >= 0.35)`);

  return checks;
}

// ---------------------------------------------------------------------------
// XML patching helpers
// ---------------------------------------------------------------------------

function cellPattern(ref: string): RegExp {
  // Lazy attribute scan so a self-closing <c ... /> never swallows the next row.
  return new RegExp(`<c r="${ref}"(?:\\s[^>]*?)?(?:/>|>[\\s\\S]*?</c>)`);
}

function getCellXml(sheetXml: string, ref: string): string | null {
  const m = sheetXml.match(cellPattern(ref));
  return m ? m[0] : null;
}

function styleAttr(cellXml: string | null): string {
  if (!cellXml) return '';
  const m = cellXml.match(/\ss="(\d+)"/);
  return m ? ` s="${m[1]}"` : '';
}

function formatNumber(v: number): string {
  if (!Number.isFinite(v)) throw new Error(`Refusing to write non-finite number: ${v}`);
  const r = Object.is(v, -0) ? 0 : v;
  return String(r);
}

export function patchNumericCell(sheetXml: string, ref: string, value: number): string {
  const re = cellPattern(ref);
  const m = sheetXml.match(re);
  if (m) {
    const replacement = `<c r="${ref}"${styleAttr(m[0])} t="n"><v>${formatNumber(value)}</v></c>`;
    return sheetXml.replace(re, replacement);
  }
  // Blank cells are legal in OOXML: insert one in column order inside the matching row.
  return insertCell(sheetXml, ref, `<c r="${ref}" t="n"><v>${formatNumber(value)}</v></c>`);
}

function columnIndex(ref: string): number {
  const letters = ref.replace(/\d+$/, '');
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n;
}

function insertCell(sheetXml: string, ref: string, cellXml: string): string {
  const row = Number(ref.replace(/^[A-Z]+/, ''));
  const rowRe = new RegExp(`(<row r="${row}"[^>]*>)([\\s\\S]*?)(</row>)`);
  const rm = sheetXml.match(rowRe);
  if (!rm) throw new Error(`Template cell ${ref} not found (no cell and no row ${row})`);
  const wanted = columnIndex(ref);
  let insertAt = rm[2].length;
  const cellRe = /<c r="([A-Z]+)\d+"/g;
  let m: RegExpExecArray | null;
  while ((m = cellRe.exec(rm[2]))) {
    if (columnIndex(m[1]) > wanted) {
      insertAt = m.index;
      break;
    }
  }
  const body = rm[2].slice(0, insertAt) + cellXml + rm[2].slice(insertAt);
  return sheetXml.replace(rowRe, `${rm[1]}${body}${rm[3]}`);
}

export function patchInlineStringCell(sheetXml: string, ref: string, text: string): string {
  const re = cellPattern(ref);
  const m = sheetXml.match(re);
  const escaped = escapeXml(text);
  if (m) {
    const replacement = escaped
      ? `<c r="${ref}"${styleAttr(m[0])} t="inlineStr"><is><t xml:space="preserve">${escaped}</t></is></c>`
      : `<c r="${ref}"${styleAttr(m[0])} t="inlineStr" />`;
    return sheetXml.replace(re, replacement);
  }
  if (!escaped) return sheetXml;
  return insertCell(sheetXml, ref, `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${escaped}</t></is></c>`);
}

/**
 * Write the cached result `<v>` of a formula cell without touching its `<f>`.
 * Keeps the template formulas intact while making the exported workbook carry
 * real values before Excel's first recalculation (and lets parity diff them).
 */
function patchFormulaCachedValue(sheetXml: string, ref: string, value: number | string): string {
  const re = cellPattern(ref);
  const m = sheetXml.match(re);
  if (!m) return sheetXml;
  let cell = m[0];
  if (!/<f\b/.test(cell)) return sheetXml;
  const isStr = typeof value === 'string';
  if (isStr && value === '') return sheetXml;
  const vXml = isStr ? `<v>${escapeXml(value)}</v>` : `<v>${formatNumber(value)}</v>`;
  if (/<v\b[^>]*\/>/.test(cell)) cell = cell.replace(/<v\b[^>]*\/>/, () => vXml);
  else if (/<v\b[^>]*>[\s\S]*?<\/v>/.test(cell)) cell = cell.replace(/<v\b[^>]*>[\s\S]*?<\/v>/, () => vXml);
  else cell = cell.replace(/<\/c>$/, () => `${vXml}</c>`);
  if (isStr) {
    const openEnd = cell.indexOf('>');
    let open = cell.slice(0, openEnd).replace(/\st="[^"]*"/, '');
    open += ' t="str"';
    cell = open + cell.slice(openEnd);
  }
  return sheetXml.replace(re, () => cell);
}

/** Inline-string writer that can also create rows past the end of the template's sheetData. */
function setInlineCellAnywhere(sheetXml: string, ref: string, text: string): string {
  const re = cellPattern(ref);
  const m = sheetXml.match(re);
  const escaped = escapeXml(text);
  if (m) {
    const replacement = escaped
      ? `<c r="${ref}"${styleAttr(m[0])} t="inlineStr"><is><t xml:space="preserve">${escaped}</t></is></c>`
      : `<c r="${ref}"${styleAttr(m[0])} t="inlineStr" />`;
    return sheetXml.replace(re, () => replacement);
  }
  if (!escaped) return sheetXml;
  const rowNum = Number(ref.replace(/^[A-Z]+/, ''));
  const cellXml = `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${escaped}</t></is></c>`;
  const rowRe = new RegExp(`(<row r="${rowNum}"[^>]*>)([\\s\\S]*?)(</row>)`);
  if (rowRe.test(sheetXml)) return insertCell(sheetXml, ref, cellXml);
  const sheetDataEnd = sheetXml.indexOf('</sheetData>');
  if (sheetDataEnd < 0) return sheetXml;
  let insertAt = sheetDataEnd;
  const rowTagRe = /<row r="(\d+)"/g;
  let rm: RegExpExecArray | null;
  while ((rm = rowTagRe.exec(sheetXml))) {
    if (rm.index >= sheetDataEnd) break;
    if (Number(rm[1]) > rowNum) {
      insertAt = rm.index;
      break;
    }
  }
  const rowXml = `<row r="${rowNum}" ht="19" customHeight="1">${cellXml}</row>`;
  return sheetXml.slice(0, insertAt) + rowXml + sheetXml.slice(insertAt);
}

/** Highest row that carries text, a formula or a value (ignores empty styled rows). */
function lastContentRow(sheetXml: string): number {  let max = 0;
  for (const m of sheetXml.matchAll(/<row r="(\d+)"[^>]*>([\s\S]*?)<\/row>/g)) {
    const inner = m[2] ?? '';
    if (/<t\b[^>]*>[^<]/.test(inner) || /<f\b/.test(inner) || /<v\b[^>]*>[^<]/.test(inner)) {
      max = Math.max(max, Number(m[1]));
    }
  }
  return max;
}

function looseField(rec: Record<string, unknown>, keys: string[]): unknown {
  for (const k of keys) {
    const v = rec[k];
    if (typeof v === 'string' && v.trim()) return v.trim();
    if (typeof v === 'number' && Number.isFinite(v)) return v;
  }
  return '';
}

function looseStr(rec: Record<string, unknown>, keys: string[]): string {
  const v = looseField(rec, keys);
  return typeof v === 'number' ? String(v) : String(v ?? '').trim();
}

function clockOf(raw: unknown): string {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    const ms = raw < 1e11 ? raw * 1000 : raw;
    const d = new Date(ms);
    if (!Number.isNaN(d.getTime())) {
      return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    }
  }
  const s = String(raw ?? '').trim();
  if (!s) return '';
  const hm = s.match(/^(\d{1,2}):(\d{2})/);
  if (hm) return `${hm[1].padStart(2, '0')}:${hm[2]}`;
  const d = new Date(s);
  if (!Number.isNaN(d.getTime())) {
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  }
  return s.slice(0, 8);
}

function formatSourceLine(src: SourceRef): string {
  const rec = (src ?? {}) as unknown as Record<string, unknown>;
  const label = looseStr(rec, ['label', 'name', 'title', 'key', 'id']);
  const detail = looseStr(rec, ['detail', 'description', 'desc', 'note', 'value', 'what', 'text']);
  const url = looseStr(rec, ['url', 'href', 'link', 'uri', 'source']);
  const accessed = looseStr(rec, ['accessed', 'accessedAt', 'date', 'asOf', 'updated', 'lastUpdated', 'checked']);
  const head = [label, detail].filter(Boolean).join(' — ');
  const tail = [url, accessed].filter(Boolean).join(', ');
  if (!head) return tail;
  return tail ? `${head} (${tail})` : head;
}

function formatAuditLine(ev: AuditEvent): string {
  const rec = (ev ?? {}) as unknown as Record<string, unknown>;
  const time = clockOf(looseField(rec, ['at', 'ts', 'time', 'timestamp', 'when', 't']));
  const kind = looseStr(rec, ['kind', 'type', 'action', 'event', 'op']);
  const label = looseStr(rec, ['label', 'title', 'name', 'target', 'what']);
  const detail = looseStr(rec, ['detail', 'message', 'msg', 'note', 'desc', 'description', 'value']);
  const lead = [time, kind].filter(Boolean).join(' ');
  return [lead, label, detail].filter(Boolean).join(' — ');
}

/**
 * Append assumptions/sources and the audit trail below the template's existing
 * Read Me content (never overwriting any cell the template already uses).
 */
function patchReadmeAppendix(readmeXml: string, sources: SourceRef[], audit: AuditEvent[]): string {
  let xml = readmeXml;
  let row = lastContentRow(xml) + 2;
  const put = (text: string): void => {
    const line = sanitizeText(text, 2000);
    if (line) xml = setInlineCellAnywhere(xml, `A${row}`, line);
    row++;
  };
  if (sources.length) {
    put('Assumptions & sources');
    for (const s of sources.slice(0, 100)) put(formatSourceLine(s));
    if (audit.length) row++;
  }
  if (audit.length) {
    put('Audit trail');
    for (const e of audit.slice(0, 200)) put(formatAuditLine(e));
  }
  return xml;
}

// ---------------------------------------------------------------------------
// Sheet resolution inside the golden template
// ---------------------------------------------------------------------------

interface SheetTargets {
  workbook: string;
  rels: string;
  contentTypes: string;
  byName: Map<string, string>;
}

async function resolveSheets(zip: JSZip): Promise<SheetTargets> {
  const workbook = await zip.file('xl/workbook.xml')?.async('string');
  const rels = await zip.file('xl/_rels/workbook.xml.rels')?.async('string');
  const contentTypes = await zip.file('[Content_Types].xml')?.async('string');
  if (!workbook || !rels || !contentTypes) throw new Error('Golden template is missing workbook parts');
  const relMap = new Map<string, string>();
  const relRe = /<Relationship\b[^>]*>/g;
  for (const m of rels.matchAll(relRe)) {
    const tag = m[0];
    const id = tag.match(/\bId="([^"]+)"/)?.[1];
    const target = tag.match(/\bTarget="([^"]+)"/)?.[1];
    if (id && target) relMap.set(id, target.replace(/^\/+/, ''));
  }
  const byName = new Map<string, string>();
  const sheetRe = /<sheet\b[^>]*\/>/g;
  for (const m of workbook.matchAll(sheetRe)) {
    const tag = m[0];
    const name = tag.match(/\bname="([^"]+)"/)?.[1];
    const rid = tag.match(/\br:id="([^"]+)"/)?.[1];
    if (!name || !rid) continue;
    let target = relMap.get(rid);
    if (!target) continue;
    if (!target.startsWith('xl/')) target = `xl/${target}`;
    byName.set(name, target);
  }
  return { workbook, rels, contentTypes, byName };
}

// ---------------------------------------------------------------------------
// Validation of the finished package
// ---------------------------------------------------------------------------

function parseXmlCheck(parser: XmlParserLike | undefined, xml: string, label: string, checks: ExportCheck[]): void {
  if (!parser) return;
  try {
    const doc = parser.parseFromString(xml, 'application/xml');
    const root = doc.documentElement;
    const err = doc.getElementsByTagName('parsererror')?.[0] ?? doc.querySelector('parsererror');
    const ok = !!root && !err && root.nodeName.toLowerCase() !== 'parsererror';
    checks.push({
      id: `xml:${label}`,
      ok,
      detail: ok ? 'well-formed XML (DOMParser)' : `DOMParser rejected ${label}: ${(err?.textContent ?? 'unknown error').slice(0, 160)}`,
    });
  } catch (e) {
    checks.push({ id: `xml:${label}`, ok: false, detail: `DOMParser threw on ${label}: ${String(e).slice(0, 160)}` });
  }
}

function formulaScan(xml: string): { formulas: number; forbidden: string[]; refErrors: number } {
  let formulas = 0;
  const forbidden: string[] = [];
  let refErrors = 0;
  const re = /<f\b[^>]*>([\s\S]*?)<\/f>/g;
  for (const m of xml.matchAll(re)) {
    formulas++;
    const f = m[1];
    const bad = f.match(FORBIDDEN_FORMULA);
    if (bad) forbidden.push(bad[0]);
    if (/_xlfn|_xlws/i.test(f)) forbidden.push('_xlfn');
    if (/#REF!|#NAME\?|#VALUE!|#DIV\/0!/.test(f)) refErrors++;
  }
  return { formulas, forbidden, refErrors };
}

// ---------------------------------------------------------------------------
// Optional 3D model stills (Dashboard drawing part)
// ---------------------------------------------------------------------------

interface ResolvedImage {
  bytes: Uint8Array;
  ext: 'jpeg' | 'png';
  col: number; // 0-based
  row: number; // 0-based
  cx: number; // EMU
  cy: number; // EMU
  name: string;
}

const EMU_PER_PX = 9525;

function base64ToBytes(b64: string): Uint8Array {
  const clean = b64.replace(/\s+/g, '');
  const bin = atob(clean);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Parse + validate the optional image list; malformed entries are skipped. */
export function resolveWorkbookImages(images: WorkbookImage[]): ResolvedImage[] {
  const out: ResolvedImage[] = [];
  for (const raw of Array.isArray(images) ? images : []) {
    const m = /^data:image\/(jpeg|jpg|png);base64,([A-Za-z0-9+/=\s]+)$/i.exec(String(raw?.dataUrl ?? '').trim());
    if (!m) continue;
    const anchor = /^([A-Z]{1,3})(\d{1,4})$/.exec(String(raw?.anchor ?? '').toUpperCase());
    if (!anchor) continue;
    let col = 0;
    for (const ch of anchor[1]) col = col * 26 + (ch.charCodeAt(0) - 64);
    col -= 1;
    const row = Number(anchor[2]) - 1;
    const wPx = clamp(Math.round(Number(raw.widthPx) || 0), 16, 4000);
    const hPx = clamp(Math.round(Number(raw.heightPx) || 0), 16, 4000);
    const bytes = base64ToBytes(m[2]);
    if (bytes.length < 8) continue;
    const ext: 'jpeg' | 'png' = m[1].toLowerCase() === 'png' ? 'png' : 'jpeg';
    out.push({
      bytes,
      ext,
      col,
      row,
      cx: wPx * EMU_PER_PX,
      cy: hPx * EMU_PER_PX,
      name: sanitizeText(String(raw?.name ?? '3D twin render'), 60) || '3D twin render',
    });
  }
  return out;
}

/** One <oneCellAnchor> picture entry for a spreadsheetDrawing part (template namespace style). */
export function buildImageAnchorXml(img: Pick<ResolvedImage, 'col' | 'row' | 'cx' | 'cy' | 'name'>, shapeId: number, relId: string): string {
  const name = escapeXml(img.name);
  return (
    `<oneCellAnchor><from><col>${img.col}</col><colOff>0</colOff><row>${img.row}</row><rowOff>0</rowOff></from>` +
    `<ext cx="${img.cx}" cy="${img.cy}" />` +
    `<pic><nvPicPr><cNvPr id="${shapeId}" name="${name}" descr="${name}" /><cNvPicPr><a:picLocks noChangeAspect="1" /></cNvPicPr></nvPicPr>` +
    `<blipFill><a:blip r:embed="${relId}" /><a:stretch><a:fillRect /></a:stretch></blipFill>` +
    `<spPr><a:xfrm><a:off x="0" y="0" /><a:ext cx="${img.cx}" cy="${img.cy}" /></a:xfrm><a:prstGeom prst="rect"><a:avLst /></a:prstGeom></spPr>` +
    `</pic><clientData /></oneCellAnchor>`
  );
}

/** Insert a <Default Extension=…> right after the last existing Default (schema order: Default* then Override*). */
function addDefaultContentType(xml: string, ext: string, mime: string): string {
  if (new RegExp(`<Default\\b[^>]*Extension="${ext}"`, 'i').test(xml)) return xml;
  const tag = `<Default Extension="${ext}" ContentType="${mime}" />`;
  const defs = [...xml.matchAll(/<Default\b[^>]*\/>/g)];
  if (defs.length) {
    const last = defs[defs.length - 1];
    const at = (last.index ?? 0) + last[0].length;
    return xml.slice(0, at) + tag + xml.slice(at);
  }
  return xml.replace(/<Types\b[^>]*>/, (m) => m + tag);
}

/**
 * Patch cartridge values into the golden template and validate the ZIP + XML.
 * Throws ExportValidationError (with the full check list) on any hard failure.
 */
export async function buildXlsx(
  template: Uint8Array | ArrayBuffer,
  cartridge: Cartridge,
  opts: BuildOptions = {},
): Promise<BuildResult> {
  const checks: ExportCheck[] = [];
  const pre = preflightCartridge(cartridge);
  checks.push(...pre);
  if (pre.some((c) => !c.ok)) {
    const failed = pre.filter((c) => !c.ok).map((c) => c.id).join(', ');
    throw new ExportValidationError(`Pre-flight failed: ${failed}`, checks);
  }

  const parser: XmlParserLike | undefined =
    opts.parser ?? (typeof DOMParser !== 'undefined' ? (new DOMParser() as unknown as XmlParserLike) : undefined);

  const zip = await JSZip.loadAsync(template);
  const sheets = await resolveSheets(zip);
  const read = async (name: string): Promise<string> => {
    const path = sheets.byName.get(name);
    if (!path) throw new Error(`Sheet "${name}" not found in golden template`);
    const file = zip.file(path);
    if (!file) throw new Error(`Missing part ${path} for sheet "${name}"`);
    return file.async('string');
  };
  let readmeXml = await read('Read Me');
  let dataXml = await read('Data');
  let mapXml = await read('Map');
  let pathXml = await read('Path');
  let dashXml = await read('Dashboard');

  const metaLabel = `${cartridge.meta.source} · ${Math.max(0, Math.round(cartridge.meta.compileMs))} ms · 100 rail steps`;
  readmeXml = patchInlineStringCell(readmeXml, 'B3', sanitizeText(cartridge.title, 80));
  readmeXml = patchInlineStringCell(readmeXml, 'B4', sanitizeText(metaLabel, 120));
  if (opts.sources?.length || opts.audit?.length) {
    readmeXml = patchReadmeAppendix(readmeXml, opts.sources ?? [], opts.audit ?? []);
  }

  // Map sheet: A1:R18 numeric grid18 (border 99). Patched first because Map cells are dense.
  const map18 = gridToMap18(cartridge.grid);
  for (let y = 0; y < MAP; y++) {
    for (let x = 0; x < MAP; x++) {
      mapXml = patchNumericCell(mapXml, `${colLetter(x + 1)}${y + 1}`, map18[y][x]);
    }
  }

  // Normalise assets for writing: 40 rows, inactive placeholders after the last real asset.
  const assets: Asset[] = cartridge.assets.map((a) => ({
    ...a,
    name: sanitizeText(a.name, 24) || `Asset ${a.id}`,
    zone: sanitizeText(a.zone, 16) || 'Plant',
    playbook: sanitizeText(a.playbook, 64) || `${sanitizeText(a.zone, 16) || 'Plant'}: inspect before next batch`,
  }));
  const params = {
    downtimeNprHr: clamp(cartridge.params.downtimeNprHr, 0, 1e9),
    tariffNprKwh: clamp(cartridge.params.tariffNprKwh, 0, 1e6),
    unitsPerHr: clamp(cartridge.params.unitsPerHr, 0, 1e9),
    unitMarginNpr: clamp(cartridge.params.unitMarginNpr, 0, 1e9),
  };
  // Model values mirroring the clamped inputs written below, used for cached
  // formula results so the workbook carries real numbers before first recalc.
  const derived = deriveAssets(
    assets.map((a) => ({
      ...a,
      load: clamp(a.load, 0, 100),
      temp: clamp(a.temp, -25, 140),
      scrap: clamp(a.scrap, 0, 100),
      kw: clamp(a.kw, 0, 500),
      active: (a.active ? 1 : 0) as 0 | 1,
    })),
    params,
    100,
  );
  const derivedById = new Map(derived.map((a) => [a.id, a]));

  // "If every row gets its fix" model: clamp inputs, apply the playbook
  // transform, derive at stress 100 — the same arithmetic as Data!U:AE.
  const fixedAssets = assets.map((a) => {
    const clamped: Asset = {
      ...a,
      load: clamp(a.load, 0, 100),
      temp: clamp(a.temp, -25, 140),
      scrap: clamp(a.scrap, 0, 100),
      kw: clamp(a.kw, 0, 500),
      active: (a.active ? 1 : 0) as 0 | 1,
    };
    return applyFixToAsset(clamped);
  });
  const fixedById = new Map(deriveAssets(fixedAssets, params, 100).map((a) => [a.id, a]));
  const fixedOf = (a: Asset): Asset => fixedAssets[assets.indexOf(a)];

  for (let i = 0; i < DATA_ROWS; i++) {
    const r = DATA_FIRST_ROW + i;
    const a = assets[i];
    if (a) {
      dataXml = patchNumericCell(dataXml, `A${r}`, a.id);
      dataXml = patchInlineStringCell(dataXml, `B${r}`, a.name);
      dataXml = patchInlineStringCell(dataXml, `C${r}`, a.zone);
      dataXml = patchNumericCell(dataXml, `D${r}`, clamp(a.load, 0, 100));
      dataXml = patchNumericCell(dataXml, `E${r}`, clamp(a.temp, -25, 140));
      dataXml = patchNumericCell(dataXml, `F${r}`, clamp(a.scrap, 0, 100));
      dataXml = patchNumericCell(dataXml, `G${r}`, clamp(a.kw, 0, 500));
      dataXml = patchNumericCell(dataXml, `H${r}`, a.active ? 1 : 0);
      dataXml = patchNumericCell(dataXml, `M${r}`, Math.round(clamp(a.nearestRailT, 0, 100)));
      dataXml = patchInlineStringCell(dataXml, `Q${r}`, a.playbook);
      const m = derivedById.get(a.id)!;
      dataXml = patchFormulaCachedValue(dataXml, `I${r}`, m.risk);
      dataXml = patchFormulaCachedValue(dataXml, `J${r}`, clamp(a.load, 0, 100));
      dataXml = patchFormulaCachedValue(dataXml, `K${r}`, clamp(a.temp, -25, 140));
      dataXml = patchFormulaCachedValue(dataXml, `L${r}`, m.burn);
      dataXml = patchFormulaCachedValue(dataXml, `N${r}`, m.energy);
      dataXml = patchFormulaCachedValue(dataXml, `O${r}`, m.scrapLoss);
      dataXml = patchFormulaCachedValue(dataXml, `P${r}`, m.riskCost);
      // Apply-fix mirror (U..AE).
      const f = fixedOf(a);
      const fm = fixedById.get(a.id)!;
      dataXml = patchFormulaCachedValue(dataXml, `U${r}`, clamp(f.load, 0, 100));
      dataXml = patchFormulaCachedValue(dataXml, `V${r}`, clamp(f.temp, -25, 140));
      dataXml = patchFormulaCachedValue(dataXml, `W${r}`, clamp(f.scrap, 0, 100));
      dataXml = patchFormulaCachedValue(dataXml, `X${r}`, clamp(f.kw, 0, 500));
      dataXml = patchFormulaCachedValue(dataXml, `Y${r}`, clamp(f.load, 0, 100));
      dataXml = patchFormulaCachedValue(dataXml, `Z${r}`, clamp(f.temp, -25, 140));
      dataXml = patchFormulaCachedValue(dataXml, `AA${r}`, fm.risk);
      dataXml = patchFormulaCachedValue(dataXml, `AB${r}`, fm.energy);
      dataXml = patchFormulaCachedValue(dataXml, `AC${r}`, fm.scrapLoss);
      dataXml = patchFormulaCachedValue(dataXml, `AD${r}`, fm.riskCost);
      dataXml = patchFormulaCachedValue(dataXml, `AE${r}`, fm.burn);
    } else {
      dataXml = patchNumericCell(dataXml, `A${r}`, i + 1);
      dataXml = patchInlineStringCell(dataXml, `B${r}`, 'Open slot');
      dataXml = patchInlineStringCell(dataXml, `C${r}`, '—');
      dataXml = patchNumericCell(dataXml, `D${r}`, 0);
      dataXml = patchNumericCell(dataXml, `E${r}`, 25);
      dataXml = patchNumericCell(dataXml, `F${r}`, 0);
      dataXml = patchNumericCell(dataXml, `G${r}`, 0);
      dataXml = patchNumericCell(dataXml, `H${r}`, 0);
      dataXml = patchNumericCell(dataXml, `M${r}`, 0);
      dataXml = patchInlineStringCell(dataXml, `Q${r}`, '');
      dataXml = patchFormulaCachedValue(dataXml, `I${r}`, 0);
      dataXml = patchFormulaCachedValue(dataXml, `J${r}`, 0);
      dataXml = patchFormulaCachedValue(dataXml, `K${r}`, 25);
      dataXml = patchFormulaCachedValue(dataXml, `L${r}`, 0);
      dataXml = patchFormulaCachedValue(dataXml, `N${r}`, 0);
      dataXml = patchFormulaCachedValue(dataXml, `O${r}`, 0);
      dataXml = patchFormulaCachedValue(dataXml, `P${r}`, 0);
      // Placeholder rows: the template gates the apply-fix mirror to zero.
      dataXml = patchFormulaCachedValue(dataXml, `U${r}`, 0);
      dataXml = patchFormulaCachedValue(dataXml, `V${r}`, 25);
      dataXml = patchFormulaCachedValue(dataXml, `W${r}`, 0);
      dataXml = patchFormulaCachedValue(dataXml, `X${r}`, 0);
      dataXml = patchFormulaCachedValue(dataXml, `Y${r}`, 0);
      dataXml = patchFormulaCachedValue(dataXml, `Z${r}`, 25);
      dataXml = patchFormulaCachedValue(dataXml, `AA${r}`, 0);
      dataXml = patchFormulaCachedValue(dataXml, `AB${r}`, 0);
      dataXml = patchFormulaCachedValue(dataXml, `AC${r}`, 0);
      dataXml = patchFormulaCachedValue(dataXml, `AD${r}`, 0);
      dataXml = patchFormulaCachedValue(dataXml, `AE${r}`, 0);
    }
  }
  // Summary block cached results (T11..T21), matching the template formulas.
  const rowDerived = assets.map((a) => derivedById.get(a.id)!);
  const rowBurns = rowDerived.map((m) => m.burn);
  const maxBurn = Math.max(0, ...rowBurns);
  const totalBurn = rowBurns.reduce((s, b) => s + b, 0);
  const worstIdx = maxBurn > 0 ? rowBurns.indexOf(maxBurn) : -1;
  const peakRisk = Math.max(0, ...rowDerived.map((m) => m.risk));
  const peakRiskIdx = peakRisk > 0 ? rowDerived.findIndex((m) => m.risk === peakRisk) : -1;
  dataXml = patchFormulaCachedValue(dataXml, 'T11', assets.filter((a) => a.active).length);
  dataXml = patchFormulaCachedValue(dataXml, 'T14', worstIdx >= 0 ? assets[worstIdx].name : 'No active assets');
  if (worstIdx >= 0) dataXml = patchFormulaCachedValue(dataXml, 'T15', assets[worstIdx].id);
  dataXml = patchFormulaCachedValue(dataXml, 'T16', maxBurn);
  dataXml = patchFormulaCachedValue(dataXml, 'T17', totalBurn);
  dataXml = patchFormulaCachedValue(dataXml, 'T18', peakRisk);
  dataXml = patchFormulaCachedValue(
    dataXml,
    'T19',
    assets.reduce((s, a) => s + (a.active ? clamp(a.kw, 0, 500) : 0), 0),
  );
  dataXml = patchFormulaCachedValue(dataXml, 'T20', peakRiskIdx >= 0 ? assets[peakRiskIdx].name : '-');
  dataXml = patchFormulaCachedValue(dataXml, 'T21', worstIdx >= 0 ? assets[worstIdx].playbook : '-');
  // Parameters T6:T10 (stress index stays at 100 so Excel matches the compiled twin).
  dataXml = patchNumericCell(dataXml, 'T6', params.downtimeNprHr);
  dataXml = patchNumericCell(dataXml, 'T7', params.tariffNprKwh);
  dataXml = patchNumericCell(dataXml, 'T8', params.unitsPerHr);
  dataXml = patchNumericCell(dataXml, 'T9', params.unitMarginNpr);
  dataXml = patchNumericCell(dataXml, 'T10', 100);
  dataXml = patchInlineStringCell(dataXml, 'T22', sanitizeText(`${cartridge.title} · ${cartridge.id}`, 80));

  // Dashboard "IF EVERY ROW GETS ITS FIX" block (O9:Q15) cached results.
  const fixedTotal = fixedAssets.reduce((s, a) => s + (fixedById.get(a.id)?.burn ?? 0), 0);
  const fixedPeak = Math.max(0, ...fixedAssets.map((a) => fixedById.get(a.id)?.risk ?? 0));
  const savedHr = Math.max(0, totalBurn - fixedTotal);
  dashXml = patchFormulaCachedValue(dashXml, 'P10', totalBurn);
  dashXml = patchFormulaCachedValue(dashXml, 'P11', fixedTotal);
  dashXml = patchFormulaCachedValue(dashXml, 'P12', savedHr);
  dashXml = patchFormulaCachedValue(dashXml, 'P13', savedHr * 2496);
  dashXml = patchFormulaCachedValue(dashXml, 'P14', peakRisk);
  dashXml = patchFormulaCachedValue(dashXml, 'P15', fixedPeak);

  // Path sheet: rows 2..101, A x, B y, C yaw (4 decimals).
  for (let i = 0; i < 100; i++) {
    const r = i + 2;
    const p = cartridge.rail[i];
    pathXml = patchNumericCell(pathXml, `A${r}`, round(p.x, 4));
    pathXml = patchNumericCell(pathXml, `B${r}`, round(p.y, 4));
    pathXml = patchNumericCell(pathXml, `C${r}`, round(p.yaw, 4));
  }

  zip.file(sheets.byName.get('Read Me')!, readmeXml);
  zip.file(sheets.byName.get('Data')!, dataXml);
  zip.file(sheets.byName.get('Map')!, mapXml);
  zip.file(sheets.byName.get('Path')!, pathXml);
  zip.file(sheets.byName.get('Dashboard')!, dashXml);

  // Charts cover every active row: extend the 6-slot template ranges when a
  // floor has more than 6 machines (up to all 40 Data rows).
  const chartRows = Math.min(DATA_ROWS, Math.max(6, assets.length));
  if (chartRows > 6) {
    for (const p of Object.keys(zip.files).filter((x) => /^xl\/charts\/chart\d+\.xml$/.test(x))) {
      const file = zip.file(p);
      if (!file) continue;
      const xml = await file.async('string');
      const next = xml.replace(/\$([A-Z]{1,2})\$(5|6):\$\1\$11\b/g, (_m, col: string, row: string) => `$${col}$${row}:$${col}$${chartRows}`);
      if (next !== xml) zip.file(p, next);
    }
  }

  // Force a full recalculation on open, strip any calcChain remnants.
  const calcPr = '<calcPr calcId="124519" calcMode="auto" fullCalcOnLoad="1" forceFullCalc="1" />';
  let patchedWorkbook = sheets.workbook;
  if (/<calcPr\b[^>]*\/>/.test(patchedWorkbook)) patchedWorkbook = patchedWorkbook.replace(/<calcPr\b[^>]*\/>/, calcPr);
  else if (/<calcPr\b[^>]*>[\s\S]*?<\/calcPr>/.test(patchedWorkbook)) patchedWorkbook = patchedWorkbook.replace(/<calcPr\b[^>]*>[\s\S]*?<\/calcPr>/, calcPr);
  else patchedWorkbook = patchedWorkbook.replace('</workbook>', `${calcPr}</workbook>`);
  zip.file('xl/workbook.xml', patchedWorkbook);

  zip.remove('xl/calcChain.xml');
  let patchedRels = sheets.rels.replace(/<Relationship\b[^>]*calcChain[^>]*\/>/g, '');
  zip.file('xl/_rels/workbook.xml.rels', patchedRels);
  let patchedTypes = sheets.contentTypes.replace(/<Override\b[^>]*calcChain[^>]*\/>/g, '');
  zip.file('[Content_Types].xml', patchedTypes);

  // ------------------------- optional 3D model stills -------------------------
  // The Dashboard already owns one drawing part (the 3 charts); pictures are
  // appended to it as <oneCellAnchor> entries + media parts + image rels.
  if (opts.images?.length) {
    const imgs = resolveWorkbookImages(opts.images);
    const dashPath = sheets.byName.get('Dashboard');
    const drawingPath = 'xl/drawings/drawing1.xml';
    const drawingRelsPath = 'xl/drawings/_rels/drawing1.xml.rels';
    const drawingXml = await zip.file(drawingPath)?.async('string');
    const drawingRels = await zip.file(drawingRelsPath)?.async('string');
    if (imgs.length && dashPath && drawingXml && drawingRels && /<\/wsDr>\s*$/.test(drawingXml)) {
      const usedIds = new Set<string>([...drawingRels.matchAll(/\bId="([^"]+)"/g)].map((m) => m[1]));
      let maxShapeId = 3;
      for (const m of drawingXml.matchAll(/<cNvPr\b[^>]*\bid="(\d+)"/g)) maxShapeId = Math.max(maxShapeId, Number(m[1]));
      let anchors = '';
      let relsAdd = '';
      const media: Array<{ path: string; bytes: Uint8Array }> = [];
      imgs.forEach((img, i) => {
        const mediaName = `image${i + 1}.${img.ext}`;
        media.push({ path: `xl/media/${mediaName}`, bytes: img.bytes });
        let relId = `rIdImg${i + 1}`;
        while (usedIds.has(relId)) relId += 'x';
        usedIds.add(relId);
        relsAdd += `<Relationship Id="${relId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/${mediaName}" />`;
        anchors += buildImageAnchorXml(img, maxShapeId + 1 + i, relId);
      });
      const nextDrawing = drawingXml.replace(/<\/wsDr>\s*$/, `${anchors}</wsDr>`);
      const nextRels = drawingRels.replace('</Relationships>', `${relsAdd}</Relationships>`);
      if (parser) {
        for (const [label, xml] of [
          ['drawing1.xml', nextDrawing],
          ['drawing1.xml.rels', nextRels],
        ] as const) {
          const doc = parser.parseFromString(xml, 'application/xml');
          const bad = doc.getElementsByTagName('parsererror')?.[0] ?? doc.querySelector('parsererror');
          if (!doc.documentElement || bad) throw new Error(`3D image drawing is not well-formed XML (${label})`);
        }
      }
      zip.file(drawingPath, nextDrawing);
      zip.file(drawingRelsPath, nextRels);
      for (const m of media) zip.file(m.path, m.bytes);
      let nextTypes = patchedTypes;
      if (imgs.some((x) => x.ext === 'jpeg')) nextTypes = addDefaultContentType(nextTypes, 'jpeg', 'image/jpeg');
      if (imgs.some((x) => x.ext === 'png')) nextTypes = addDefaultContentType(nextTypes, 'png', 'image/png');
      zip.file('[Content_Types].xml', nextTypes);
      patchedTypes = nextTypes;
      if (opts.imagesTitle) {
        dashXml = setInlineCellAnywhere(dashXml, 'B47', sanitizeText(opts.imagesTitle, 160));
        zip.file(dashPath, dashXml);
      }
    }
  }

  // Byte-determinism: JSZip stamps every newly added entry with "now". Pin all
  // entry dates to a fixed instant so the same inputs produce a byte-identical
  // .xlsx on every run (hash snapshots in docs/PROOF.md stay valid).
  const FIXED_ZIP_DATE = new Date(Date.UTC(2026, 0, 1, 0, 0, 0));
  zip.forEach((_path, entry) => {
    entry.date = FIXED_ZIP_DATE;
  });

  const bytes = await zip.generateAsync({
    type: 'uint8array',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });

  // ------------------------- validate the finished package -------------------------
  checks.push({ id: 'zip', ok: true, detail: `${bytes.length} bytes, ${Object.keys(zip.files).length} parts` });
  const outZip = await JSZip.loadAsync(bytes);
  checks.push({ id: 'calcchain', ok: !outZip.file('xl/calcChain.xml'), detail: 'no xl/calcChain.xml in package' });
  const outTypes = await outZip.file('[Content_Types].xml')!.async('string');
  checks.push({ id: 'content-types', ok: !/calcChain/.test(outTypes) && !/calcChain/i.test(patchedRels), detail: 'no calcChain override or relationship' });
  const outWb = await outZip.file('xl/workbook.xml')!.async('string');
  checks.push({
    id: 'calcpr',
    ok: /fullCalcOnLoad="1"/.test(outWb) && /calcMode="auto"/.test(outWb),
    detail: 'calcPr fullCalcOnLoad=1, calcMode=auto',
  });

  const outData = await outZip.file(sheets.byName.get('Data')!)!.async('string');
  const outMap = await outZip.file(sheets.byName.get('Map')!)!.async('string');
  const outPath = await outZip.file(sheets.byName.get('Path')!)!.async('string');
  const outReadme = await outZip.file(sheets.byName.get('Read Me')!)!.async('string');
  const dashPath = sheets.byName.get('Dashboard');
  const outDash = dashPath ? await outZip.file(dashPath)!.async('string') : '';

  // Native dashboard charts must survive the ZIP round trip untouched.
  const chartPaths = Object.keys(outZip.files).filter((p) => /^xl\/charts\/chart\d+\.xml$/.test(p));
  const chartXmls: string[] = [];
  for (const p of chartPaths) chartXmls.push(await outZip.file(p)!.async('string'));
  const chartDataRefs = chartXmls.filter((x) => /'(?:Data|Dashboard)'!\$/.test(x)).length;
  const dashTitleOk = outDash.includes('SHIFT DASHBOARD') && outDash.includes('Data!$T$17');
  checks.push({
    id: 'charts',
    ok: chartPaths.length >= 3 && chartDataRefs >= 3 && dashTitleOk,
    detail: `${chartPaths.length} native charts, ${chartDataRefs} bound to live cells; Dashboard KPI formulas ${dashTitleOk ? 'intact' : 'missing'}`,
  });

  // Formula audit across every sheet.
  let totalFormulas = 0;
  const allForbidden: string[] = [];
  let totalRefErrors = 0;
  for (const xml of [outReadme, outDash, outData, outMap, outPath]) {
    const scan = formulaScan(xml);
    totalFormulas += scan.formulas;
    allForbidden.push(...scan.forbidden);
    totalRefErrors += scan.refErrors;
  }
  checks.push({
    id: 'formula-audit',
    ok: totalFormulas > 0 && allForbidden.length === 0 && totalRefErrors === 0,
    detail: `${totalFormulas} formulas; forbidden/newer functions: ${allForbidden.length ? [...new Set(allForbidden)].join(', ') : 'none'}; error literals: ${totalRefErrors}`,
  });

  // Spot-check patched cells survived the round trip.
  const first = assets[0];
  if (first) {
    const q6 = getCellXml(outData, 'Q6') ?? '';
    const okQ = q6.includes('inlineStr') && q6.includes(escapeXml(first.playbook));
    checks.push({ id: 'roundtrip:playbook', ok: okQ, detail: okQ ? 'Data!Q6 holds the escaped playbook as inlineStr' : 'Data!Q6 mismatch after round trip' });
    const m6 = getCellXml(outData, 'M6') ?? '';
    const railOk = m6.includes(`<v>${Math.round(clamp(first.nearestRailT, 0, 100))}</v>`);
    checks.push({ id: 'roundtrip:railt', ok: railOk, detail: railOk ? 'Data!M6 holds Rail T' : 'Data!M6 mismatch after round trip' });
  }
  const p0 = cartridge.rail[0];
  const a2 = getCellXml(outPath, 'A2') ?? '';
  const c2 = getCellXml(outPath, 'C2') ?? '';
  const pathOk = a2.includes(`<v>${formatNumber(round(p0.x, 4))}</v>`) && c2.includes(`<v>${formatNumber(round(p0.yaw, 4))}</v>`);
  checks.push({ id: 'roundtrip:path', ok: pathOk, detail: pathOk ? 'Path!A2:C2 hold rounded rail coordinates' : 'Path!A2:C2 mismatch' });
  const mapOk = (getCellXml(outMap, 'A1') ?? '').includes('<v>99</v>') && (getCellXml(outMap, 'B2') ?? '').includes(`<v>${cartridge.grid[0]}</v>`);
  checks.push({ id: 'roundtrip:map', ok: mapOk, detail: mapOk ? 'Map!A1=99 border, Map!B2=grid[0,0]' : 'Map patch mismatch' });

  // Optional DOMParser well-formedness pass (browser + jsdom).
  parseXmlCheck(parser, outWb, 'workbook.xml', checks);
  parseXmlCheck(parser, outReadme, 'sheet:Read Me', checks);
  if (outDash) parseXmlCheck(parser, outDash, 'sheet:Dashboard', checks);
  parseXmlCheck(parser, outData, 'sheet:Data', checks);
  parseXmlCheck(parser, outMap, 'sheet:Map', checks);
  parseXmlCheck(parser, outPath, 'sheet:Path', checks);
  for (let i = 0; i < chartPaths.length; i++) parseXmlCheck(parser, chartXmls[i], `chart:${i + 1}`, checks);

  const failed = checks.filter((c) => !c.ok);
  if (failed.length) {
    throw new ExportValidationError(`Workbook validation failed: ${failed.map((c) => `${c.id} (${c.detail})`).join('; ')}`, checks);
  }
  const fileName = `paper-twin-${slugify(cartridge.id || cartridge.title)}.xlsx`;
  return { bytes, checks, fileName };
}

/** Trigger a browser download for the generated workbook. */
export function downloadWorkbook(bytes: Uint8Array, fileName: string): void {
  const copy = new Uint8Array(bytes.length);
  copy.set(bytes);
  const blob = new Blob([copy], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    a.remove();
    URL.revokeObjectURL(url);
  }, 1500);
}

/** Recompute derived metrics at stress=100 (used after CSV merge and param edits). */
export function finalizeAssets(cartridge: Cartridge): Asset[] {
  return deriveAssets(cartridge.assets, cartridge.params, 100);
}

/**
 * Apply the in-app playbook to one asset — an exact mirror of previewPlaybook()
 * in src/ui/shift-lab.ts. The template's Data!U:AE columns are the formula
 * version of this same transform, so the workbook's "if every row gets its
 * fix" block recalculates live in Excel.
 */
export function applyFixToAsset(a: Asset): Asset {
  const next: Asset = { ...a };
  let changed = false;
  if (next.active === 0) {
    next.active = 1;
    changed = true;
  }
  if (next.load > 68) {
    next.load = 68;
    changed = true;
  }
  if (next.temp > 64) {
    next.temp = 58 + (next.id % 3) * 2;
    changed = true;
  }
  if (next.scrap > 1.6) {
    next.scrap = 1 + (next.id % 3) * 0.2;
    changed = true;
  }
  if (changed && next.kw > 20) next.kw = Math.max(20, Math.round(next.kw * 0.85));
  return next;
}

// ---------------------------------------------------------------------------
// Workbook parity: re-parse the generated .xlsx and diff it against the JS model
// ---------------------------------------------------------------------------

export interface ParityMismatch {
  ref: string;
  expected: number;
  actual: number;
}

export interface ParityResult {
  ok: boolean;
  checked: number;
  mismatches: ParityMismatch[];
}

interface WorkbookSheetEntry {
  name: string;
  path: string;
}

function normalizePartPath(target: string): string {
  let t = target.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!t.startsWith('xl/')) t = `xl/${t}`;
  const parts: string[] = [];
  for (const seg of t.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') parts.pop();
    else parts.push(seg);
  }
  return parts.join('/');
}

/** Resolve worksheet parts in workbook tab order (name + zip path). */
async function listWorkbookSheets(zip: JSZip): Promise<WorkbookSheetEntry[]> {
  const workbook = await zip.file('xl/workbook.xml')?.async('string');
  const rels = await zip.file('xl/_rels/workbook.xml.rels')?.async('string');
  if (!workbook || !rels) return [];
  const relMap = new Map<string, string>();
  for (const m of rels.matchAll(/<Relationship\b[^>]*>/g)) {
    const tag = m[0];
    const id = tag.match(/\bId="([^"]+)"/)?.[1];
    const target = tag.match(/\bTarget="([^"]+)"/)?.[1];
    if (id && target) relMap.set(id, normalizePartPath(target));
  }
  const out: WorkbookSheetEntry[] = [];
  for (const m of workbook.matchAll(/<sheet\b[^>]*?\/?>/g)) {
    const tag = m[0];
    const rawName = tag.match(/\bname="([^"]+)"/)?.[1];
    const rid = tag.match(/\br:id="([^"]+)"/)?.[1] ?? tag.match(/\bid="([^"]+)"/)?.[1];
    if (!rawName || !rid) continue;
    const path = relMap.get(rid);
    if (path) out.push({ name: decodeXmlEntities(rawName), path });
  }
  return out;
}

function decodeXmlEntities(raw: string): string {
  return String(raw ?? '')
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h: string) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d: string) => String.fromCodePoint(Number(d)))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

function extractTextRuns(xml: string): string {
  let out = '';
  for (const m of xml.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)) out += decodeXmlEntities(m[1]);
  return out;
}

async function readSharedStrings(zip: JSZip): Promise<string[]> {
  const file = zip.file('xl/sharedStrings.xml');
  if (!file) return [];
  const xml = await file.async('string');
  const out: string[] = [];
  for (const m of xml.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>|<si\b[^>]*\/>/g)) {
    out.push(extractTextRuns(m[1] ?? ''));
  }
  return out;
}

interface ParsedCell {
  text: string;
  num: number | null;
}

function parseSheetCells(sheetXml: string, shared: string[]): Map<string, ParsedCell> {
  const cells = new Map<string, ParsedCell>();
  const cellRe = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;
  let m: RegExpExecArray | null;
  while ((m = cellRe.exec(sheetXml))) {
    const attrs = m[1] ?? '';
    const ref = attrs.match(/\br="([A-Z]+\d+)"/)?.[1];
    if (!ref) continue;
    const t = attrs.match(/\bt="([^"]+)"/)?.[1] ?? 'n';
    const inner = m[2] ?? '';
    const vMatch = inner.match(/<v\b[^>]*>([\s\S]*?)<\/v>/);
    let text = '';
    if (t === 'inlineStr') {
      text = extractTextRuns(inner);
    } else if (t === 's') {
      const idx = Number(vMatch?.[1] ?? '');
      text = Number.isInteger(idx) && idx >= 0 && idx < shared.length ? shared[idx] : '';
    } else if (t === 'str') {
      text = decodeXmlEntities(vMatch?.[1] ?? '');
    } else if (t === 'b') {
      text = (vMatch?.[1] ?? '') === '1' ? 'TRUE' : 'FALSE';
    } else if (t === 'e') {
      text = decodeXmlEntities(vMatch?.[1] ?? '');
    } else {
      text = vMatch ? decodeXmlEntities(vMatch[1]).trim() : '';
    }
    const trimmed = text.trim();
    const num = trimmed !== '' && Number.isFinite(Number(trimmed)) ? Number(trimmed) : null;
    cells.set(ref, { text, num });
  }
  return cells;
}

/**
 * Re-parse a generated .xlsx (pure JSZip, no DOM) and diff every checked Data
 * cell against the JS twin: per-row H/I/L/M/N/O/P, placeholder burn rows, and
 * the summary block T14/T16/T17. Never throws: malformed input returns a
 * `parse` mismatch.
 */
export async function verifyWorkbookParity(bytes: Uint8Array, cart: Cartridge): Promise<ParityResult> {
  const mismatches: ParityMismatch[] = [];
  let checked = 0;
  const fail = (ref: string, expected: number, actual: number): void => {
    mismatches.push({ ref, expected, actual });
  };
  try {
    const zip = await JSZip.loadAsync(bytes);
    const sheets = await listWorkbookSheets(zip);
    if (!sheets.length) throw new Error('workbook has no resolvable sheets');
    const dataEntry = sheets.find((s) => s.name === 'Data') ?? sheets[2];
    if (!dataEntry) throw new Error('Data sheet not found');
    const dataFile = zip.file(dataEntry.path);
    if (!dataFile) throw new Error(`missing part ${dataEntry.path}`);
    const dataXml = await dataFile.async('string');
    if (!/<sheetData\b/.test(dataXml)) throw new Error('malformed Data sheet XML');
    const shared = await readSharedStrings(zip);
    const cells = parseSheetCells(dataXml, shared);
    if (!cells.size) throw new Error('Data sheet has no cells');

    // Mirror exactly what buildXlsx writes: clamped inputs, sanitized text.
    const params = {
      downtimeNprHr: clamp(cart.params.downtimeNprHr, 0, 1e9),
      tariffNprKwh: clamp(cart.params.tariffNprKwh, 0, 1e6),
      unitsPerHr: clamp(cart.params.unitsPerHr, 0, 1e9),
      unitMarginNpr: clamp(cart.params.unitMarginNpr, 0, 1e9),
    };
    const norm: Asset[] = cart.assets.map((a) => ({
      ...a,
      name: sanitizeText(a.name, 24) || `Asset ${a.id}`,
      zone: sanitizeText(a.zone, 16) || 'Plant',
      playbook: sanitizeText(a.playbook, 64) || `${sanitizeText(a.zone, 16) || 'Plant'}: inspect before next batch`,
      load: clamp(a.load, 0, 100),
      temp: clamp(a.temp, -25, 140),
      scrap: clamp(a.scrap, 0, 100),
      kw: clamp(a.kw, 0, 500),
      active: (a.active ? 1 : 0) as 0 | 1,
      nearestRailT: Math.round(clamp(a.nearestRailT, 0, 100)),
    }));
    const derived = deriveAssets(norm, params, 100);
    const byId = new Map(derived.map((a) => [a.id, a]));

    const numOf = (ref: string): number => {
      const c = cells.get(ref);
      return c && c.num !== null ? c.num : NaN;
    };
    const cmpNum = (ref: string, expected: number, tol: number): void => {
      checked++;
      const actual = numOf(ref);
      if (!Number.isFinite(actual) || Math.abs(actual - expected) > tol + 1e-9) {
        fail(ref, expected, Number.isFinite(actual) ? actual : 0);
      }
    };

    const rows = Math.min(norm.length, DATA_ROWS);
    for (let i = 0; i < rows; i++) {
      const r = DATA_FIRST_ROW + i;
      const a = norm[i];
      const m = byId.get(a.id)!;
      cmpNum(`H${r}`, a.active ? 1 : 0, 0.001);
      cmpNum(`I${r}`, m.risk, 0.11);
      cmpNum(`L${r}`, m.burn, 0.51);
      cmpNum(`M${r}`, a.nearestRailT, 0.01);
      cmpNum(`N${r}`, m.energy, 0.51);
      cmpNum(`O${r}`, m.scrapLoss, 0.51);
      cmpNum(`P${r}`, m.riskCost, 0.51);
    }
    // Inactive placeholder rows beyond the real assets must carry zero burn.
    for (let i = rows; i < DATA_ROWS; i++) {
      cmpNum(`L${DATA_FIRST_ROW + i}`, 0, 0.51);
    }

    // Summary block: T14 (worst name), T16 (worst burn), T17 (total burn).
    const rowDerived = norm.slice(0, rows).map((a) => byId.get(a.id)!);
    const burns = rowDerived.map((m) => m.burn);
    const maxBurn = Math.max(0, ...burns);
    const totalBurn = burns.reduce((s, b) => s + b, 0);
    const worstIdx = maxBurn > 0 ? burns.indexOf(maxBurn) : -1;
    const expectedWorstName = worstIdx >= 0 ? norm[worstIdx].name : 'No active assets';

    checked++;
    const actualWorst = (cells.get('T14')?.text ?? '').trim();
    if (actualWorst !== expectedWorstName) {
      fail(`T14 (expected "${expectedWorstName}" got "${actualWorst}")`, 0, 1);
    }
    cmpNum('T16', maxBurn, 0.51);
    cmpNum('T17', totalBurn, 0.51);

    // Apply-fix mirror (Data!AA/AE per row) and the Dashboard O9:Q15 block.
    const fixedNorm = norm.map((a) => applyFixToAsset(a));
    const fixedById = new Map(deriveAssets(fixedNorm, params, 100).map((a) => [a.id, a]));
    for (let i = 0; i < rows; i++) {
      const r = DATA_FIRST_ROW + i;
      const fm = fixedById.get(norm[i].id)!;
      cmpNum(`AA${r}`, fm.risk, 0.11);
      cmpNum(`AE${r}`, fm.burn, 0.51);
    }
    for (let i = rows; i < DATA_ROWS; i++) {
      cmpNum(`AE${DATA_FIRST_ROW + i}`, 0, 0.51);
    }
    const fixedTotal = fixedNorm.reduce((s, a) => s + (fixedById.get(a.id)?.burn ?? 0), 0);
    const fixedPeak = Math.max(0, ...fixedNorm.map((a) => fixedById.get(a.id)?.risk ?? 0));
    const savedHr = Math.max(0, totalBurn - fixedTotal);
    const dashEntry = sheets.find((s) => s.name === 'Dashboard');
    if (dashEntry) {
      const dashFile = zip.file(dashEntry.path);
      if (!dashFile) throw new Error(`missing part ${dashEntry.path}`);
      const dashCells = parseSheetCells(await dashFile.async('string'), shared);
      const cmpDash = (ref: string, expected: number): void => {
        checked++;
        const c = dashCells.get(ref);
        const actual = c && c.num !== null ? c.num : NaN;
        if (!Number.isFinite(actual) || Math.abs(actual - expected) > 0.51 + 1e-9) {
          fail(`Dashboard!${ref}`, expected, Number.isFinite(actual) ? actual : 0);
        }
      };
      cmpDash('P10', totalBurn);
      cmpDash('P11', fixedTotal);
      cmpDash('P12', savedHr);
      cmpDash('P13', savedHr * 2496);
      cmpDash('P14', Math.max(0, ...rowDerived.map((m) => m.risk)));
      cmpDash('P15', fixedPeak);
    }

    return { ok: mismatches.length === 0, checked, mismatches };
  } catch {
    mismatches.push({ ref: 'parse', expected: 1, actual: 0 });
    return { ok: false, checked, mismatches };
  }
}
