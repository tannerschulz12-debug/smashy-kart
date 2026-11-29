#!/usr/bin/env node
// Opaque-Box 4-Tier E2E Test Runner for Smashy Kart (Zero-Dependency Node v24 ESM)
import { loadModules, ContractMissingError } from './helpers.mjs';
import { TIER1_TESTS } from './tier1_features.mjs';
import { TIER2_TESTS } from './tier2_boundaries.mjs';
import { TIER3_TESTS } from './tier3_combinations.mjs';
import { TIER4_TESTS } from './tier4_scenarios.mjs';
import { TIER5_TESTS } from './tier5_adversarial.mjs';
import {
  TIER1_TESTS as VS_TIER1_TESTS,
  TIER2_TESTS as VS_TIER2_TESTS,
  TIER3_TESTS as VS_TIER3_TESTS,
  TIER4_TESTS as VS_TIER4_TESTS,
} from './voice_stereo_e2e.mjs';

const ALL_TIERS = new Map([
  [1, { label: 'Tier 1: Isolated Feature Coverage', tests: [...TIER1_TESTS, ...VS_TIER1_TESTS] }],
  [2, { label: 'Tier 2: Boundary, Edge & Negative Cases', tests: [...TIER2_TESTS, ...VS_TIER2_TESTS] }],
  [3, { label: 'Tier 3: Cross-Feature Combinations', tests: [...TIER3_TESTS, ...VS_TIER3_TESTS] }],
  [4, { label: 'Tier 4: Real-World End-to-End Scenarios', tests: [...TIER4_TESTS, ...VS_TIER4_TESTS] }],
  [5, { label: 'Tier 5: White-Box Adversarial & Regression Hardening', tests: TIER5_TESTS }],
]);

function parseArgs(argv) {
  let tier = null;
  let filter = null;
  let harnessCheck = false;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--harness-check') {
      harnessCheck = true;
    } else if (arg.startsWith('--tier=')) {
      tier = Number(arg.slice('--tier='.length));
    } else if (arg === '--tier' && i + 1 < argv.length) {
      tier = Number(argv[++i]);
    } else if (arg.startsWith('--filter=')) {
      filter = arg.slice('--filter='.length).trim().toLowerCase();
    } else if (arg === '--filter' && i + 1 < argv.length) {
      filter = String(argv[++i]).trim().toLowerCase();
    }
  }
  return { tier, filter, harnessCheck };
}

async function runWithTimeout(fn, timeoutMs = 15000) {
  let timer = null;
  try {
    return await Promise.race([
      Promise.resolve().then(fn),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(`Test timed out after ${timeoutMs}ms`)), timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function formatError(err) {
  if (!err) return 'Unknown error';
  const msg = err.message || String(err);
  return msg.split('\n')[0];
}

async function main() {
  const { tier, filter, harnessCheck } = parseArgs(process.argv.slice(2));

  if (tier !== null && !ALL_TIERS.has(tier)) {
    console.error(`Invalid --tier value: ${tier}. Expected 1, 2, 3, 4, or 5.`);
    process.exitCode = 1;
    return;
  }

  // Verify core modules import cleanly without crashing
  await loadModules();

  if (harnessCheck) {
    const seenIds = new Set();
    let total = 0;
    for (const [tNum, entry] of ALL_TIERS.entries()) {
      for (const tc of entry.tests) {
        if (seenIds.has(tc.id)) {
          console.error(`Duplicate test ID detected: ${tc.id}`);
          process.exitCode = 1;
          return;
        }
        seenIds.add(tc.id);
        total++;
      }
      console.log(`[HARNESS] Tier ${tNum}: ${entry.tests.length} tests registered`);
    }
    const expectedTotal = Array.from(ALL_TIERS.values()).reduce((sum, entry) => sum + entry.tests.length, 0);
    console.log(`[HARNESS] Total registered tests: ${total}`);
    process.exitCode = total === expectedTotal && total >= 230 ? 0 : 1;
    return;
  }

  const tiersToRun = tier !== null ? [tier] : [1, 2, 3, 4, 5];
  const suiteStart = Date.now();
  const tierSummaries = [];
  let grandTotal = 0;
  let grandPass = 0;
  let grandFail = 0;
  let grandContractMissing = 0;

  for (const tNum of tiersToRun) {
    const { label, tests } = ALL_TIERS.get(tNum);
    const selected = filter
      ? tests.filter(
          (t) =>
            t.id.toLowerCase().includes(filter) ||
            t.name.toLowerCase().includes(filter) ||
            t.feature.toLowerCase().includes(filter)
        )
      : tests;

    console.log(`\n=== ${label} (${selected.length} tests) ===`);
    let passed = 0;
    let failed = 0;
    let contractMissing = 0;
    const tStart = Date.now();

    for (const tc of selected) {
      const start = Date.now();
      try {
        await runWithTimeout(() => tc.run(), 15000);
        const ms = Date.now() - start;
        passed++;
        console.log(`  PASS  [${tc.id}] ${tc.name} (${ms}ms)`);
      } catch (err) {
        const ms = Date.now() - start;
        failed++;
        const isContract = err instanceof ContractMissingError || String(err?.message || '').startsWith('[Contract Missing]');
        if (isContract) contractMissing++;
        const reason = formatError(err);
        console.log(`  FAIL  [${tc.id}] ${tc.name} (${ms}ms) -> ${reason}`);
      }
    }

    const tierMs = Date.now() - tStart;
    grandTotal += selected.length;
    grandPass += passed;
    grandFail += failed;
    grandContractMissing += contractMissing;
    tierSummaries.push({ tier: tNum, total: selected.length, passed, failed, contractMissing, ms: tierMs });
    console.log(`--- Tier ${tNum} Summary: ${passed}/${selected.length} PASS, ${failed} FAIL (${contractMissing} contract-missing) in ${tierMs}ms ---`);
  }

  const totalMs = Date.now() - suiteStart;
  console.log('\n==================== E2E RUN SUMMARY ====================');
  for (const s of tierSummaries) {
    console.log(`Tier ${s.tier}: ${s.passed}/${s.total} PASS | ${s.failed} FAIL (${s.contractMissing} contract-missing) | ${s.ms}ms`);
  }
  console.log(`OVERALL: ${grandPass}/${grandTotal} PASS | ${grandFail} FAIL (${grandContractMissing} contract-missing) | ${totalMs}ms`);
  console.log(`RESULT: ${grandFail === 0 ? 'PASS' : 'FAIL'}`);
  process.exitCode = grandFail === 0 ? 0 : 1;
}

main().catch((err) => {
  console.error('Fatal runner error:', err);
  process.exitCode = 1;
});
