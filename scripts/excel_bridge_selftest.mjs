// Self-test for the optional Live Excel bridge (server/excel-bridge.mjs).
// Requires: `npm run excel` running on 127.0.0.1:8788 and desktop Excel.
// Usage: node scripts/excel_bridge_selftest.mjs [baseUrl]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const base = process.argv[2] || 'http://127.0.0.1:8788';
const origin = 'http://127.0.0.1:4173';
const sample = path.join(root, 'out', 'paper-twin-pet-plant.xlsx');

let pass = 0;
let fail = 0;
function check(name, ok, detail = '') {
  if (ok) pass++;
  else fail++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}

async function call(pathname, body, headers = {}) {
  const res = await fetch(base + pathname, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { Origin: origin, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = await res.json().catch(() => null);
  return { res, json };
}

const health = await call('/excel/health');
check('health responds ok', health.res.status === 200 && health.json?.ok === true, JSON.stringify(health.json));
check('health reports desktop Excel available', health.json?.available === true, `excel=${health.json?.excel}`);
check('CORS header reflects the allowed app origin', health.res.headers.get('access-control-allow-origin') === origin);

const bytes = fs.readFileSync(sample);
const dataBase64 = bytes.toString('base64');
const fileName = 'paper-twin-pet-plant.xlsx';

const opened = await call('/excel/open', { fileName, dataBase64 });
check('open succeeds in desktop Excel', opened.json?.ok === true, `excel=${opened.json?.excel} sheets=${opened.json?.sheets}`);
check('open reads back the headline cells', opened.json?.values?.['Data!T17'] === 7671 && opened.json?.values?.['Data!T14'] === 'Blow Moulder 1', JSON.stringify(opened.json?.values));
check('open reads back the fix block', opened.json?.values?.['Dashboard!P11'] === 5789 && opened.json?.values?.['Dashboard!P12'] === 1882);

const verify = await call('/excel/verify', {
  fileName,
  dataBase64,
  refs: ['Data!T17', 'Data!T14', 'Data!T16', 'Dashboard!P11', 'Dashboard!P13', 'Data!AA6'],
});
check('verify succeeds in a hidden Excel instance', verify.json?.ok === true && verify.json?.values?.['Data!T17'] === 7671 && verify.json?.values?.['Dashboard!P13'] === 4697472, JSON.stringify(verify.json?.values));

const read = await call('/excel/read', {});
check('read returns the open workbook inputs', read.json?.ok === true && read.json?.params?.tariffNprKwh === 12.5 && Array.isArray(read.json?.rows) && read.json.rows.length === 4, `rows=${read.json?.rows?.length}`);

// Security / validation
const badOrigin = await fetch(base + '/excel/health', { headers: { Origin: 'http://evil.example' } });
check('unknown origin gets no CORS grant', !badOrigin.headers.get('access-control-allow-origin'));
const badRefs = await call('/excel/verify', { fileName, dataBase64, refs: ['Data!T7); calc'] });
check('invalid refs are rejected', badRefs.res.status === 400 && badRefs.json?.ok === false, badRefs.json?.error);
const badName = await call('/excel/open', { fileName: '../../evil.xlsx', dataBase64 });
check('path-like fileName is rejected', badName.res.status === 400);
const badBytes = await call('/excel/open', { fileName: 'x.xlsx', dataBase64: Buffer.from('not a zip').toString('base64') });
check('non-xlsx payload is rejected', badBytes.res.status === 400);
const badJson = await fetch(base + '/excel/verify', { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: '{oops' });
check('invalid JSON is rejected', badJson.status === 400);

const closed = await call('/excel/close', {});
check('close succeeds', closed.json?.ok === true && closed.json?.closed === true, JSON.stringify(closed.json));

console.log(`\n${pass}/${pass + fail} checks passed`);
process.exit(fail ? 1 : 0);
