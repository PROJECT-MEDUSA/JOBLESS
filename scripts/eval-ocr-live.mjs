#!/usr/bin/env node
/**
 * Paper Twin — 15-slip LIVE OCR benchmark (no second-look, no client retries).
 *
 * OFFLINE VALIDATION (no gateway/provider calls, no result files):
 *   node --check scripts/eval-ocr-live.mjs
 *   npx --no-install vite-node scripts/eval-ocr-live.mjs -- --self-test
 *
 * LIVE RUN (only after human review; requires a real corpus and a gateway that
 * the user has already started and configured with its own provider key):
 *   npx --no-install vite-node scripts/eval-ocr-live.mjs -- --manifest "D:\\private\\paper-twin-ocr\\manifest.json"
 *   npx --no-install vite-node scripts/eval-ocr-live.mjs -- --manifest "D:\\private\\paper-twin-ocr\\manifest.json" --model "gemini-3.5-flash-lite"
 *
 * The direct installed-runner equivalent is:
 *   node node_modules/vite-node/vite-node.mjs scripts/eval-ocr-live.mjs -- --self-test
 *
 * Manifest discovery is deliberately explicit: --manifest wins, then
 * PAPER_TWIN_OCR_MANIFEST, then the first existing file among
 *   out/eval-corpus/ocr-manifest.json
 *   out/eval-corpus/manifest.json
 * No corpus or ground truth is generated. A complete protocol run is exactly
 * 15 entries: 12 kind="synthetic" + 3 kind="real". (Three real slips is the
 * 3–5 real-slip collection range's composition that totals 15; this runner
 * does not silently substitute synthetic slips or call the 1-slip smoke a
 * benchmark.) Every slip has image, ground_truth and slip_text paths, resolved
 * relative to the manifest. Absolute paths are accepted. Images must already
 * be PNG/JPEG/WebP rasters; the runner does not render or modify them.
 *
 * Manifest excerpt (the actual file MUST contain all 15 entries):
 * {
 *   "version": 1,
 *   "slips": [
 *     {
 *       "id": "synthetic-01",
 *       "kind": "synthetic",
 *       "image": "./images/synthetic-01.png",
 *       "ground_truth": "./truth/synthetic-01.json",
 *       "slip_text": "./truth/synthetic-01.txt"
 *     },
 *     {
 *       "id": "real-01",
 *       "kind": "real",
 *       "image": "D:/consented-slips/real-01.jpg",
 *       "ground_truth": "D:/consented-slips/real-01-truth.json",
 *       "slip_text": "D:/consented-slips/real-01.txt",
 *       "consent": "granted-for-benchmark",
 *       "consent_reference": "local-consent-record-01"
 *     }
 *   ]
 * }
 *
 * ground_truth may be a public-sample-shaped wrapper {source, response} or a
 * bare shiftloss wire object. Its machine order is the scoring order. Only
 * runtime_min, output_units, rejected_units and energy_kwh contribute to the
 * guarded numeric exact-match metric. Header fields plus machine/machine
 * numeric fields contribute to quote-match. A non-empty quote passes only if
 * String.prototype.includes finds it verbatim in slip_text; no normalization
 * or fuzzy matching is used. Missing predictions, missing rows and guard-
 * rejected responses remain in every denominator as failures.
 *
 * Real images require consent="granted-for-benchmark" AND must resolve outside
 * the repository. They are read in place, never copied into the repo or output.
 * slip_text is the independently supplied verbatim paper transcription, not an
 * OCR-generated reference. Optional manifest-level or entry-level asset_names
 * are sent as known names; otherwise ground-truth machine names are used.
 *
 * Use vite-node (not plain Node) for --self-test and live runs because
 * guardDetectiveSlip is TypeScript. No self-test files are written. Each slip
 * receives exactly one pass-1 request at gateway health's fixed vision model
 * (or the fixed --model override). Every attempt wall time, including HTTP,
 * guard and model failure attempts, enters median latency. Results are written only during a
 * live run to out/eval/ocr-<timestamp>/ with per-slip raw envelopes and JSON
 * metadata containing date, model, corpus composition and raw output paths.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { guardDetectiveSlip } from '../src/ai/shiftloss';
import {
  EvalFailure,
  OCR_CLIENT_TIMEOUT_MS,
  assertEval,
  checkGatewayHealth,
  createEvalRunDirectory,
  failureLabel,
  failureRecord,
  isRecord,
  median,
  parseCliArgs,
  percent,
  postGatewayTask,
  readJsonFile,
  relativePosix,
  reportFatal,
  resolveEvalPath,
  runSelfTests,
  safeErrorMessage,
  sanitizeForJson,
  sha256,
  writeEvalJson,
} from './eval-live-shared.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const NUMERIC_FIELDS = Object.freeze([
  ['runtime_min', 'runtime'],
  ['output_units', 'output'],
  ['rejected_units', 'rejected'],
  ['energy_kwh', 'energy'],
]);
const SHIFT_QUOTE_FIELDS = Object.freeze(['date', 'shift_name', 'supervisor', 'shift_length_min']);
const MACHINE_QUOTE_FIELDS = Object.freeze(['machine', ...NUMERIC_FIELDS.map(([key]) => key)]);
const MAX_GATEWAY_BODY_BYTES = 6 * 1024 * 1024;

function usage() {
  console.log('Paper Twin OCR live benchmark — exactly 12 synthetic + 3 consented real slips.');
  console.log('  npx --no-install vite-node scripts/eval-ocr-live.mjs -- --self-test');
  console.log('  npx --no-install vite-node scripts/eval-ocr-live.mjs -- --manifest <manifest.json> [--model <fixed-model-id>]');
  console.log('See the top comment for the complete manifest/ground-truth/slip_text contract.');
}

export function validateOcrManifest(manifest) {
  assertEval(isRecord(manifest) && manifest.version === 1, 'corpus-manifest-schema', 'OCR manifest must be an object with version: 1.');
  assertEval(Array.isArray(manifest.slips), 'corpus-manifest-schema', 'OCR manifest must contain a slips array.');
  assertEval(manifest.slips.length === 15, 'corpus-incomplete', `OCR benchmark requires exactly 15 slips; manifest has ${manifest.slips.length}.`, 'Supply 12 labelled synthetic slips and 3 real slips with consent markers. The existing 1-slip smoke is not a benchmark.');
  const ids = new Set();
  let synthetic = 0;
  let real = 0;
  for (const [index, slip] of manifest.slips.entries()) {
    const at = `slips[${index}]`;
    assertEval(isRecord(slip), 'corpus-manifest-schema', `${at} must be an object.`);
    assertEval(typeof slip.id === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/.test(slip.id), 'corpus-manifest-schema', `${at}.id must be 1-80 safe filename characters.`);
    assertEval(!ids.has(slip.id), 'corpus-duplicate-id', `Duplicate OCR slip id: ${slip.id}`);
    ids.add(slip.id);
    assertEval(slip.kind === 'synthetic' || slip.kind === 'real', 'corpus-kind-missing', `${at}.kind must be exactly "synthetic" or "real".`, 'Do not infer provenance from a filename.');
    if (slip.kind === 'synthetic') synthetic += 1;
    else real += 1;
    for (const key of ['image', 'ground_truth', 'slip_text']) {
      assertEval(typeof slip[key] === 'string' && slip[key].trim(), 'corpus-path-missing', `${at}.${key} must be a non-empty path string.`, 'Paths are resolved relative to the manifest unless absolute.');
    }
    if (slip.kind === 'real') {
      assertEval(slip.consent === 'granted-for-benchmark', 'corpus-real-consent-missing', `${at} is real but has no explicit benchmark consent marker.`, 'Add consent="granted-for-benchmark" only after obtaining consent. Real image paths must also be outside the repository.');
      if (slip.consent_reference !== undefined) assertEval(typeof slip.consent_reference === 'string' && slip.consent_reference.trim(), 'corpus-manifest-schema', `${at}.consent_reference must be a non-empty string when present.`);
    } else {
      assertEval(slip.consent === undefined, 'corpus-synthetic-label-conflict', `${at} is synthetic and must not carry a real-slip consent marker.`);
    }
    if (slip.asset_names !== undefined) assertEval(Array.isArray(slip.asset_names) && slip.asset_names.every((name) => typeof name === 'string' && name.trim()), 'corpus-manifest-schema', `${at}.asset_names must contain non-empty strings.`);
  }
  assertEval(synthetic === 12 && real === 3, 'corpus-composition-invalid', `OCR benchmark requires 12 synthetic + 3 real slips; manifest has ${synthetic} + ${real}.`, 'Keep provenance explicit. For the 15-slip protocol, use the 3-real composition of the 3–5 real-slip collection target.');
  if (manifest.asset_names !== undefined) assertEval(Array.isArray(manifest.asset_names) && manifest.asset_names.every((name) => typeof name === 'string' && name.trim()), 'corpus-manifest-schema', 'manifest.asset_names must contain non-empty strings.');
  return { manifest, composition: { total: 15, synthetic, real }, ids };
}

export async function discoverOcrManifest(cliPath, root = ROOT, env = process.env) {
  const supplied = cliPath || env.PAPER_TWIN_OCR_MANIFEST;
  if (supplied) return path.resolve(supplied);
  const candidates = [
    path.join(root, 'out', 'eval-corpus', 'ocr-manifest.json'),
    path.join(root, 'out', 'eval-corpus', 'manifest.json'),
  ];
  for (const candidate of candidates) {
    try {
      const stat = await fs.stat(candidate);
      if (stat.isFile()) return candidate;
    } catch (error) {
      if (error?.code !== 'ENOENT') throw new EvalFailure('file-read-failed', `Cannot inspect corpus manifest ${candidate}: ${safeErrorMessage(error)}`);
    }
  }
  throw new EvalFailure(
    'corpus-manifest-missing',
    'No explicit OCR corpus manifest was supplied or discovered.',
    'Use --manifest <path>, set PAPER_TWIN_OCR_MANIFEST, or create out/eval-corpus/ocr-manifest.json yourself with 12 existing synthetic + 3 existing consented real slips. The harness will not invent them.',
    { searched: candidates },
  );
}

export function isOutsideRepository(root, candidate, pathImpl = path) {
  const relative = pathImpl.relative(pathImpl.resolve(root), pathImpl.resolve(candidate));
  return pathImpl.isAbsolute(relative) || relative === '..' || relative.startsWith(`..${pathImpl.sep}`);
}

function resolveCorpusPath(manifestPath, supplied) {
  return path.resolve(path.dirname(manifestPath), supplied);
}

function unwrapGroundTruth(raw, kind, sourcePath, guardSlip = guardDetectiveSlip) {
  const wire = isRecord(raw) && isRecord(raw.response) ? raw.response : raw;
  assertEval(isRecord(wire), 'ground-truth-schema', `Ground truth must contain a shiftloss object: ${sourcePath}`);
  if (isRecord(raw) && isRecord(raw.response) && raw.source !== undefined) {
    assertEval(kind !== 'synthetic' || raw.source === 'synthetic-sample', 'ground-truth-synthetic-label', `Synthetic ground truth wrapper ${sourcePath} must use source="synthetic-sample".`);
  }
  assertEval(wire.doc_type === 'shift_log', 'ground-truth-schema', `Ground truth ${sourcePath} must have doc_type="shift_log".`);
  assertEval(Array.isArray(wire.machines) && wire.machines.length > 0, 'ground-truth-schema', `Ground truth ${sourcePath} must contain at least one machine.`);
  assertEval(isRecord(wire.shift), 'ground-truth-schema', `Ground truth ${sourcePath} must contain a shift object.`);
  for (const key of SHIFT_QUOTE_FIELDS) assertEval(isRecord(wire.shift[key]), 'ground-truth-schema', `${sourcePath}: shift.${key} must be a field object.`);
  for (const [machineIndex, machine] of wire.machines.entries()) {
    assertEval(isRecord(machine), 'ground-truth-schema', `${sourcePath}: machines[${machineIndex}] must be an object.`);
    for (const key of MACHINE_QUOTE_FIELDS) assertEval(isRecord(machine[key]), 'ground-truth-schema', `${sourcePath}: machines[${machineIndex}].${key} must be a field object.`);
  }
  const guarded = guardSlip(wire);
  assertEval(guarded, 'ground-truth-schema', `guardDetectiveSlip rejected ground truth: ${sourcePath}`);
  assertEval(
    guarded.machines.length === wire.machines.length,
    'ground-truth-schema',
    `Ground truth ${sourcePath} lost ${wire.machines.length - guarded.machines.length} row(s) through guard normalization (${wire.machines.length} raw -> ${guarded.machines.length} guarded). Reject partial truth rather than shrinking denominators.`,
  );
  for (const [machineIndex, rawMachine] of wire.machines.entries()) {
    for (const [key] of NUMERIC_FIELDS) {
      const rawValue = rawMachine[key].value;
      const guardedValue = guarded.machines[machineIndex]?.[key]?.value;
      assertEval(rawValue === null || rawValue === undefined || guardedValue !== null, 'ground-truth-invalid-numeric', `${sourcePath}: machines[${machineIndex}].${key} has an invalid/out-of-range numeric ground truth.`, 'Use a finite in-range number, a numeric string accepted by guardNumber, or null; do not let a guard fallback become expected data.');
    }
  }
  return guarded;
}

function imageMime(bytes, sourcePath) {
  if (bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (bytes.length >= 12 && bytes.subarray(0, 4).toString('ascii') === 'RIFF' && bytes.subarray(8, 12).toString('ascii') === 'WEBP') return 'image/webp';
  throw new EvalFailure('corpus-image-format', `Unsupported or unrecognized image encoding: ${sourcePath}`, 'Supply an existing PNG, JPEG or WebP raster. SVG sources must be rendered outside this harness; the harness does not alter images.');
}

async function readRequiredFile(filePath, label, encoding = null) {
  try {
    return await fs.readFile(filePath, encoding);
  } catch (error) {
    throw new EvalFailure('file-read-failed', `Cannot read ${label}: ${filePath} (${safeErrorMessage(error)})`, `Create/supply the ${label} yourself and rerun; the harness will not fabricate it.`);
  }
}

export async function loadOcrCorpus(manifestPath) {
  const manifest = await readJsonFile(manifestPath, 'OCR corpus manifest');
  const { composition } = validateOcrManifest(manifest);
  const loaded = [];
  for (const [index, entry] of manifest.slips.entries()) {
    const imagePath = resolveCorpusPath(manifestPath, entry.image);
    const truthPath = resolveCorpusPath(manifestPath, entry.ground_truth);
    const textPath = resolveCorpusPath(manifestPath, entry.slip_text);
    if (entry.kind === 'real') {
      assertEval(isOutsideRepository(ROOT, imagePath), 'corpus-real-image-inside-repo', `Real image ${entry.id} resolves inside the repository: ${imagePath}`, 'Keep real images only at user-supplied paths outside the repository; the harness reads them in place and never copies them.');
    }
    const bytes = await readRequiredFile(imagePath, `image for ${entry.id}`);
    const mime = imageMime(bytes, imagePath);
    const dataUrl = `data:${mime};base64,${bytes.toString('base64')}`;
    assertEval(Buffer.byteLength(dataUrl) + 16_384 < MAX_GATEWAY_BODY_BYTES, 'corpus-image-too-large', `Image ${entry.id} would exceed the gateway's 6 MiB request limit: ${imagePath}`, 'Resize/re-encode the source outside the repository, then point the manifest to that user-supplied raster. The harness does not modify images.');
    const truthRaw = await readJsonFile(truthPath, `ground truth for ${entry.id}`);
    const truth = unwrapGroundTruth(truthRaw, entry.kind, truthPath);
    const slipText = await readRequiredFile(textPath, `verbatim slip text for ${entry.id}`, 'utf8');
    assertEval(slipText.trim().length > 0, 'slip-text-empty', `slip_text is empty for ${entry.id}: ${textPath}`, 'Supply an independent verbatim transcription of the paper so quote-match has a real denominator.');
    const assetNames = entry.asset_names || manifest.asset_names || truth.machines.map((machine) => machine.machine.value).filter((name) => typeof name === 'string' && name.trim());
    loaded.push({
      index,
      id: entry.id,
      kind: entry.kind,
      consent: entry.kind === 'real' ? entry.consent : null,
      consent_reference: entry.consent_reference || null,
      imagePath,
      truthPath,
      textPath,
      imageSha256: sha256(bytes),
      imageMime: mime,
      imageDataUrl: dataUrl,
      truth,
      slipText,
      assetNames: [...new Set(assetNames.map((name) => name.trim()).slice(0, 60))],
    });
  }
  return { manifestPath, manifest, composition, slips: loaded };
}

function actualValue(container, key) {
  if (!isRecord(container) || !isRecord(container[key]) || !('value' in container[key])) return { present: false, value: undefined };
  return { present: true, value: container[key].value };
}

/** Score against already-guarded prediction. A null prediction keeps every truth field as an explicit failure. */
export function scoreOcrPrediction(truth, guarded, slipText) {
  assertEval(isRecord(truth) && Array.isArray(truth.machines), 'ground-truth-schema', 'scoreOcrPrediction requires guarded ground truth.');
  assertEval(typeof slipText === 'string' && slipText.length > 0, 'slip-text-empty', 'scoreOcrPrediction requires non-empty slip text.');
  const numeric = [];
  const quotes = [];
  for (const [machineIndex, expectedMachine] of truth.machines.entries()) {
    const actualMachine = guarded && Array.isArray(guarded.machines) ? guarded.machines[machineIndex] : undefined;
    for (const [key, label] of NUMERIC_FIELDS) {
      const expected = expectedMachine[key].value;
      const actual = actualValue(actualMachine, key);
      numeric.push({
        path: `machines[${machineIndex}].${key}`,
        field: label,
        expected,
        actual_present: actual.present,
        actual: actual.value,
        match: actual.present && typeof actual.value === 'number' && typeof expected === 'number' && actual.value === expected,
      });
    }
  }
  const quoteOne = (container, key, fieldPath) => {
    const quote = isRecord(container) && isRecord(container[key]) && typeof container[key].quote === 'string' ? container[key].quote : undefined;
    quotes.push({ path: fieldPath, quote, match: typeof quote === 'string' && quote.length > 0 && slipText.includes(quote) });
  };
  for (const key of SHIFT_QUOTE_FIELDS) quoteOne(guarded?.shift, key, `shift.${key}.quote`);
  for (const [machineIndex] of truth.machines.entries()) {
    const actualMachine = guarded?.machines?.[machineIndex];
    for (const key of MACHINE_QUOTE_FIELDS) quoteOne(actualMachine, key, `machines[${machineIndex}].${key}.quote`);
  }
  const numericMatched = numeric.filter((field) => field.match).length;
  const quoteMatched = quotes.filter((field) => field.match).length;
  return {
    exact_match: { matched: numericMatched, total: numeric.length, percent: percent(numericMatched, numeric.length), fields: numeric },
    quote_match: { matched: quoteMatched, total: quotes.length, percent: percent(quoteMatched, quotes.length), fields: quotes },
  };
}

function aggregateMetric(slips, key) {
  const matched = slips.reduce((sum, slip) => sum + slip.scores[key].matched, 0);
  const total = slips.reduce((sum, slip) => sum + slip.scores[key].total, 0);
  return { matched, total, percent: percent(matched, total) };
}

function safeRawName(index, id) {
  return `${String(index + 1).padStart(2, '0')}-${id.replace(/[^A-Za-z0-9._-]/g, '_')}.json`;
}

export async function evaluateSlip(slip, model, {
  postTask = postGatewayTask,
  guardSlip = guardDetectiveSlip,
} = {}) {
  const started = performance.now();
  let response;
  let guarded = null;
  let failure = null;
  try {
    response = await postTask('shiftloss', {
      image: slip.imageDataUrl,
      asset_names: slip.assetNames,
      // Deliberately no mode=secondlook: one pass-1 request per slip.
    }, model, OCR_CLIENT_TIMEOUT_MS);
    const prediction = response.envelope?.data;
    assertEval(prediction?.doc_type === 'shift_log', 'ocr-doc-type-rejected', `OCR response for ${slip.id} had doc_type ${String(prediction?.doc_type)} instead of shift_log.`, 'Count every expected numeric and quote field as a failure; do not retry or infer from an unknown document type.');
    assertEval(Array.isArray(prediction.machines) && prediction.machines.length > 0, 'ocr-machines-empty', `OCR response for ${slip.id} returned no machine rows.`, 'Count every expected numeric and quote field as a failure; do not drop or retry an empty prediction.');
    guarded = guardSlip(prediction);
    assertEval(guarded, 'guard-slip-rejected', `OCR response for ${slip.id} was rejected by guardDetectiveSlip.`, 'Count all expected numeric and quote fields as failures; do not retry or drop this slip.');
    assertEval(Array.isArray(guarded.machines) && guarded.machines.length > 0, 'ocr-machines-empty', `Guarded OCR response for ${slip.id} contains no machine rows.`, 'Count every expected numeric and quote field as a failure; do not treat an empty machine array as valid.');
    assertEval(
      guarded.machines.length === slip.truth.machines.length,
      'ocr-machine-count-mismatch',
      `OCR response for ${slip.id} returned ${guarded.machines.length} machine rows but ground truth has ${slip.truth.machines.length}.`,
      'Reject extra hallucinated rows and missing rows; retain all expected denominators as failures rather than accepting a partial answer.',
    );
  } catch (error) {
    failure = error;
    guarded = null;
  }
  const wallMs = response?.wallMs ?? errorWallMs(failure, started);
  const scores = scoreOcrPrediction(slip.truth, guarded, slip.slipText);
  const rawOutputName = safeRawName(slip.index, slip.id);
  const common = {
    id: slip.id,
    kind: slip.kind,
    image_sha256: slip.imageSha256,
    image_mime: slip.imageMime,
    model,
    mode: 'first-pass-only',
    http_status: response?.httpStatus ?? failure?.details?.http_status ?? null,
    wall_ms: wallMs,
    response_valid: !failure && Boolean(guarded),
    failure: failure ? failureRecord(failure) : null,
    raw_output_name: rawOutputName,
  };
  return {
    summary: { ...common, scores },
    raw: {
      ...common,
      scores,
      request: { task: 'shiftloss', model, input: { image: '[image data omitted]', asset_names: slip.assetNames } },
      response: response?.envelope ?? failure?.details?.raw_envelope ?? null,
      raw_error_body: failure?.details?.raw_body ?? null,
      guarded_response: guarded,
      source: {
        manifest_entry_id: slip.id,
        image_path: slip.imagePath,
        ground_truth_path: slip.truthPath,
        slip_text_path: slip.textPath,
        consent: slip.consent,
        consent_reference: slip.consent_reference,
      },
    },
  };
}

function errorWallMs(error, started) {
  const supplied = error?.details?.wall_ms;
  return Number.isFinite(supplied) && supplied >= 0 ? Math.round(supplied) : Math.max(0, Math.round(performance.now() - started));
}

async function runLiveBenchmark(manifestPath, modelOverride = undefined) {
  const corpus = await loadOcrCorpus(manifestPath); // Complete preflight before ANY model call.
  const health = await checkGatewayHealth();
  const model = modelOverride || health.models.vision;
  assertEval(typeof model === 'string' && model.trim(), 'model-not-fixed', 'No fixed OCR vision model is available.');
  const run = await createEvalRunDirectory(ROOT, 'ocr');
  const resultsPath = path.join(run.directory, 'results.json');
  const metadata = {
    protocol: 'paper-twin.ocr-live.v1',
    status: 'in-progress',
    started_at: new Date().toISOString(),
    fixed_model: model,
    gateway: { origin: 'http://127.0.0.1:8787', provider: health.provider, health_models: health.models },
    request_protocol: { one_run_per_slip: true, pass: 1, second_look: false, harness_retries: 0, client_timeout_ms: OCR_CLIENT_TIMEOUT_MS, gateway_budget_ms: 45_000 },
    corpus: {
      manifest_path: corpus.manifestPath,
      composition: corpus.composition,
      entries: corpus.slips.map((slip) => ({ id: slip.id, kind: slip.kind, image_sha256: slip.imageSha256, consent: slip.consent, consent_reference: slip.consent_reference })),
      quote_reference: 'independently supplied verbatim slip_text',
    },
    raw_output: {
      directory: run.relative,
      results_json: relativePosix(ROOT, resultsPath),
      per_slip_directory: `${run.relative}/raw`,
    },
  };
  const summaries = [];
  await writeEvalJson(ROOT, resultsPath, { ...metadata, slips: summaries });
  for (const slip of corpus.slips) {
    const evaluated = await evaluateSlip(slip, model);
    const rawPath = path.join(run.directory, 'raw', evaluated.summary.raw_output_name);
    await writeEvalJson(ROOT, rawPath, evaluated.raw);
    evaluated.summary.raw_output_path = relativePosix(ROOT, rawPath);
    delete evaluated.summary.raw_output_name;
    summaries.push(evaluated.summary);
    await writeEvalJson(ROOT, resultsPath, { ...metadata, completed_slips: summaries.length, slips: summaries });
    console.log(`${evaluated.summary.response_valid ? 'READ' : 'FAIL'} ${slip.id} (${slip.kind}); raw=${evaluated.summary.raw_output_path}`);
  }
  const latencies = summaries.map((slip) => slip.wall_ms);
  assertEval(latencies.length === 15, 'calculation-missing-latency', `Expected 15 attempt latencies, got ${latencies.length}.`);
  const failures = summaries.filter((slip) => !slip.response_valid).map((slip) => ({ id: slip.id, failure: slip.failure }));
  const results = {
    ...metadata,
    status: failures.length ? 'completed-with-response-failures' : 'completed',
    finished_at: new Date().toISOString(),
    completed_slips: summaries.length,
    metrics: {
      exact_match_guarded_numeric: aggregateMetric(summaries, 'exact_match'),
      quote_match_verbatim: aggregateMetric(summaries, 'quote_match'),
      median_latency_ms_per_slip: median(latencies),
      latency_denominator: latencies.length,
      latency_includes_failed_attempts: true,
    },
    response_failure_count: failures.length,
    response_failures: failures,
    slips: summaries,
  };
  await writeEvalJson(ROOT, resultsPath, results);
  console.log(`OCR benchmark ${results.status}; model=${model}; corpus=12 synthetic + 3 real; results=${relativePosix(ROOT, resultsPath)}`);
  if (failures.length) throw new EvalFailure('ocr-response-failures', `${failures.length}/15 OCR responses failed HTTP, envelope, fixed-model or guard validation.`, 'Inspect response_failures and per-slip raw_output_path in results.json. Failed attempts were retained in all denominators and latency.', { results: relativePosix(ROOT, resultsPath) });
}

function selfTestWire() {
  const field = (value, quote = String(value ?? '')) => ({ value, confidence: 0.9, quote });
  return {
    doc_type: 'shift_log',
    language: 'en',
    shift: { date: field('18 Dec 2026'), shift_name: field('NIGHT'), supervisor: field('R. Thapa'), shift_length_min: field(480, '480 min') },
    machines: [{
      machine: field('Blow Moulder 1'), runtime_min: field(428), output_units: field(4320, '4,320'), rejected_units: field(372, '372?'), energy_kwh: field(448),
    }],
    notes: [], overall_confidence: 0.9,
  };
}

function selfTestManifest() {
  const slips = [];
  for (let i = 0; i < 12; i += 1) slips.push({ id: `s-${i}`, kind: 'synthetic', image: `s-${i}.png`, ground_truth: `s-${i}.json`, slip_text: `s-${i}.txt` });
  for (let i = 0; i < 3; i += 1) slips.push({ id: `r-${i}`, kind: 'real', image: `r-${i}.jpg`, ground_truth: `r-${i}.json`, slip_text: `r-${i}.txt`, consent: 'granted-for-benchmark' });
  return { version: 1, slips };
}

async function selfTests() {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error('OFFLINE SELF-TEST BLOCKED AN UNMOCKED NETWORK CALL'); };
  try {
    await runSelfTests('ocr', [
    { name: 'median and percentages keep deterministic definitions', run: () => {
      assert.equal(median([9, 1, 4]), 4);
      assert.equal(median([4, 1, 3, 2]), 2.5);
      assert.equal(median([]), null);
      assert.equal(percent(1, 3), 33.33);
      assert.equal(percent(0, 0), null);
      assert.throws(() => median([100, Number.NaN]), (error) => error.code === 'calculation-invalid-latency');
    } },
    { name: 'manifest requires exact composition and labels synthetic data', run: () => {
      assert.deepEqual(validateOcrManifest(selfTestManifest()).composition, { total: 15, synthetic: 12, real: 3 });
      const short = selfTestManifest();
      short.slips.pop();
      assert.throws(() => validateOcrManifest(short), (error) => error.code === 'corpus-incomplete');
      const wrong = selfTestManifest();
      wrong.slips[0].kind = 'real';
      assert.throws(() => validateOcrManifest(wrong), (error) => error.code === 'corpus-real-consent-missing' || error.code === 'corpus-composition-invalid');
    } },
    { name: 'real slips require explicit consent', run: () => {
      const manifest = selfTestManifest();
      delete manifest.slips[12].consent;
      assert.throws(() => validateOcrManifest(manifest), (error) => error.code === 'corpus-real-consent-missing');
    } },
    { name: 'Windows real-image containment distinguishes cross-drive and dot-dot filenames', run: () => {
      const root = 'C:\\Users\\Lenovo LOQ\\Downloads\\JOBLESS-model-identity-question';
      assert.equal(isOutsideRepository(root, 'D:\\consented-slips\\real-01.jpg', path.win32), true, 'cross-drive user-supplied images are outside any \'..\' traversal');
      assert.equal(isOutsideRepository(root, `${root}\\..\\consented-slips\\real-01.jpg`, path.win32), true, 'an actual parent-directory traversal is allowed');
      assert.equal(isOutsideRepository(root, `${root}\\public\\real-01.jpg`, path.win32), false, 'ordinary in-repo image is forbidden');
      assert.equal(isOutsideRepository(root, `${root}\\..private-real.jpg`, path.win32), false, 'a filename beginning with dot-dot is not a parent path');
      assert.equal(isOutsideRepository(root, root, path.win32), false, 'the repository root itself is not outside');
    } },
    { name: 'guarded exact and verbatim quote scoring', run: () => {
      const truth = guardDetectiveSlip(selfTestWire());
      const actual = guardDetectiveSlip(selfTestWire());
      const text = '18 Dec 2026 NIGHT R. Thapa 480 min Blow Moulder 1 428 4,320 372? 448';
      const score = scoreOcrPrediction(truth, actual, text);
      assert.equal(score.exact_match.matched, 4);
      assert.equal(score.exact_match.total, 4);
      assert.equal(score.quote_match.matched, 9);
      assert.equal(score.quote_match.total, 9);
      actual.machines[0].runtime_min.value = 427;
      actual.machines[0].output_units.quote = '4320 normalized, not verbatim';
      const changed = scoreOcrPrediction(truth, actual, text);
      assert.equal(changed.exact_match.matched, 3);
      assert.equal(changed.quote_match.matched, 8);
    } },
    { name: 'guard-rejected slips remain in every denominator', run: () => {
      const truth = guardDetectiveSlip(selfTestWire());
      const score = scoreOcrPrediction(truth, null, '18 Dec 2026');
      assert.equal(score.exact_match.total, 4);
      assert.equal(score.exact_match.matched, 0);
      assert.equal(score.quote_match.total, 9);
      assert.equal(score.quote_match.matched, 0);
      assert.equal(guardDetectiveSlip({ doc_type: 'shift_log' }), null);
      assert.equal(failureLabel(new EvalFailure('guard-slip-rejected', 'bad')), 'strict-guard-rejection');
    } },
    { name: 'unknown doc type and empty or guard-emptied rows fail all scoring fields', run: async () => {
      const slip = {
        index: 0, id: 'mock-invalid-response', kind: 'synthetic', assetNames: [],
        imageDataUrl: 'data:image/png;base64,local-mock-only', imageSha256: null, imageMime: 'image/png',
        truth: guardDetectiveSlip(selfTestWire()), slipText: '18 Dec 2026',
        imagePath: null, truthPath: null, textPath: null, consent: null, consent_reference: null,
      };
      let requests = 0;
      const attempt = (data, guardSlip = guardDetectiveSlip) => evaluateSlip(slip, 'fixed-offline-model', {
        postTask: async () => {
          requests += 1;
          return { httpStatus: 200, wallMs: 12, envelope: { ok: true, model: 'fixed-offline-model', data } };
        },
        guardSlip,
      });
      for (const [data, code, guardSlip] of [
        [{ ...selfTestWire(), doc_type: 'unknown' }, 'ocr-doc-type-rejected', guardDetectiveSlip],
        [{ ...selfTestWire(), machines: [] }, 'ocr-machines-empty', guardDetectiveSlip],
        [selfTestWire(), 'ocr-machines-empty', () => ({ ...selfTestWire(), machines: [] })],
      ]) {
        const result = await attempt(data, guardSlip);
        assert.equal(result.summary.response_valid, false);
        assert.equal(result.summary.failure.code, code);
        assert.equal(result.summary.failure.label, 'slip-response-schema-failure');
        assert.equal(result.raw.guarded_response, null, 'failed predictions must never leave a guarded value to score');
        assert.equal(result.summary.scores.exact_match.total, 4);
        assert.equal(result.summary.scores.exact_match.matched, 0);
        assert.equal(result.summary.scores.quote_match.total, 9);
        assert.equal(result.summary.scores.quote_match.matched, 0);
      }
      const extraPrediction = selfTestWire();
      extraPrediction.machines.push({ ...extraPrediction.machines[0] });
      const extraRows = await attempt(extraPrediction);
      assert.equal(extraRows.summary.response_valid, false);
      assert.equal(extraRows.summary.failure.code, 'ocr-machine-count-mismatch');
      assert.equal(extraRows.summary.failure.label, 'slip-response-schema-failure');
      assert.equal(extraRows.raw.guarded_response, null);
      assert.equal(extraRows.summary.scores.exact_match.total, 4);
      assert.equal(extraRows.summary.scores.exact_match.matched, 0, 'an extra hallucinated machine must not preserve numeric credit');
      assert.equal(extraRows.summary.scores.quote_match.total, 9);
      assert.equal(extraRows.summary.scores.quote_match.matched, 0, 'an extra hallucinated machine must not preserve quote credit');
      assert.equal(requests, 4, 'one mocked request per invalid prediction, never a retry');
    } },
    { name: 'guard normalization cannot shrink ground truth denominators', run: () => {
      const droppedRowGuard = () => ({ ...guardDetectiveSlip(selfTestWire()), machines: [] });
      assert.throws(
        () => unwrapGroundTruth(selfTestWire(), 'synthetic', 'mock-ground-truth-row-loss.json', droppedRowGuard),
        (error) => error.code === 'ground-truth-schema' && error.message.includes('mock-ground-truth-row-loss.json') && error.message.includes('lost 1 row(s)') && error.message.includes('1 raw -> 0 guarded'),
      );
    } },
    { name: 'missing numeric values never become free exact matches', run: () => {
      const truth = guardDetectiveSlip(selfTestWire());
      const numericPrediction = guardDetectiveSlip(selfTestWire());
      const numericScore = scoreOcrPrediction(truth, numericPrediction, 'x');
      assert.equal(numericScore.exact_match.matched, 4, 'valid numeric equality still matches');
      const nullPrediction = guardDetectiveSlip(selfTestWire());
      truth.machines[0].energy_kwh.value = null;
      nullPrediction.machines[0].energy_kwh.value = null;
      const nullScore = scoreOcrPrediction(truth, nullPrediction, 'x');
      const nullField = nullScore.exact_match.fields[3];
      assert.equal(nullField.actual_present, true);
      assert.equal(nullField.actual, null);
      assert.equal(nullField.expected, null);
      assert.equal(nullField.match, false, 'an expected null plus an explicit prediction {value:null} is not an exact numeric match');
      assert.equal(nullScore.exact_match.total, 4);
      assert.equal(nullScore.exact_match.matched, 3);
      const score = scoreOcrPrediction(truth, { shift: {}, machines: [] }, 'x');
      assert.equal(score.exact_match.total, 4);
      assert.equal(score.exact_match.matched, 0);
    } },
    { name: 'safe output confinement rejects traversal', run: () => {
      assert.throws(() => resolveEvalPath(ROOT, '..', 'outside.json'), (error) => error.code === 'output-path-rejected');
      assert.equal(sanitizeForJson({ api_key: 'should-not-survive', image: 'data:image/png;base64,AAAA' }).api_key, '[REDACTED]');
    } },
    { name: 'HTTP/failure labeling is actionable with mocked transport only', run: async () => {
      const mockFetch = async (url) => {
        assert.equal(String(url), 'http://127.0.0.1:8787/ai/health');
        return new Response(JSON.stringify({ ok: true, hasKey: false, models: { text: 't', vision: 'v' } }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      };
      await assert.rejects(() => checkGatewayHealth(mockFetch), (error) => error.code === 'gateway-key-missing' && error.hint.includes('gateway process environment'));
      assert.equal(failureLabel('gateway-timeout'), 'gateway-timeout');
      assert.equal(failureLabel('evidence-message-schema'), 'evidence-reference-failure');
    } },
    { name: 'missing corpus fails without creating anything', run: async () => {
      const missingRoot = path.join(path.dirname(ROOT), `paper-twin-missing-corpus-self-test-${process.pid}`);
      await assert.rejects(() => discoverOcrManifest(undefined, missingRoot, {}), (error) => error.code === 'corpus-manifest-missing' && error.hint.includes('--manifest'));
      await assert.rejects(() => loadOcrCorpus(path.join(missingRoot, 'manifest.json')), (error) => error.code === 'file-read-failed');
    } },
  ]);
  } finally {
    globalThis.fetch = originalFetch;
  }
  // No public 1-slip smoke is used as a benchmark or test corpus.
  assert.equal(selfTestManifest().slips.length, 15);
}

async function main() {
  const args = parseCliArgs(process.argv.slice(2), { booleans: ['self-test', 'help'], strings: ['manifest', 'model'] });
  assertEval(args._.length === 0, 'cli-invalid-option', `Unexpected positional arguments: ${args._.join(' ')}`, 'Use named options; see --help.');
  if (args.help) return usage();
  if (args['self-test']) return selfTests();
  const manifestPath = await discoverOcrManifest(args.manifest);
  await runLiveBenchmark(manifestPath, args.model);
}

main().catch(reportFatal);
