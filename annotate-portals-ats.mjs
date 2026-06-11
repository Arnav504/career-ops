#!/usr/bin/env node

/**
 * annotate-portals-ats.mjs — Merge ATS probe results into portals.yml tracked_companies.
 *
 * Reads ATS metadata from a JSON probe file (see probe output format) and adds:
 *   - provider + workday config for Workday tenants
 *   - provider + api_slug for Lever/Greenhouse/Ashby/SmartRecruiters
 *   - scan_method: playwright for SPA/custom career sites without public APIs
 *
 * Usage:
 *   node annotate-portals-ats.mjs [--probe /path/to/ats-probe.json] [--dry-run]
 */

import { readFileSync, writeFileSync } from 'fs';
import yaml from 'js-yaml';

const PORTALS_PATH = process.env.CAREER_OPS_PORTALS || 'portals.yml';
const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const probeFlag = args.indexOf('--probe');
const probePath = probeFlag !== -1 ? args[probeFlag + 1] : '/tmp/ats-probe.json';

const HTTP_PROVIDERS = new Set(['greenhouse', 'ashby', 'lever', 'smartrecruiters', 'workable', 'recruitee', 'workday']);
const PLAYWRIGHT_ATS = new Set(['oracle', 'eightfold', 'phenom', 'successfactors', 'icims']);

function annotateEntry(entry, probe) {
  if (entry.provider && (entry.api || entry.workday || entry.parser)) {
    return entry;
  }

  const next = { ...entry };

  if (probe?.provider === 'workday' && probe.tenant && probe.shard && probe.site) {
    next.provider = 'workday';
    next.workday = { tenant: probe.tenant, shard: probe.shard, site: probe.site };
    delete next.scan_method;
    return next;
  }

  if (probe?.provider && HTTP_PROVIDERS.has(probe.provider)) {
    next.provider = probe.provider;
    if (probe.slug && !['greenhouse', 'ashby'].includes(probe.provider)) {
      next.api_slug = probe.slug;
    }
    delete next.scan_method;
    return next;
  }

  if (!probe?.provider || PLAYWRIGHT_ATS.has(probe.provider)) {
    next.scan_method = 'playwright';
    next.provider = 'playwright-careers';
    if (probe?.provider && PLAYWRIGHT_ATS.has(probe.provider)) {
      next.notes = [entry.notes, `ATS backend: ${probe.provider} (Playwright scrape)`].filter(Boolean).join(' | ');
    }
    delete next.workday;
    delete next.api_slug;
    return next;
  }

  return next;
}

function main() {
  const probeData = JSON.parse(readFileSync(probePath, 'utf-8'));
  const probeByName = new Map(probeData.map(row => [row.name, row]));

  const config = yaml.load(readFileSync(PORTALS_PATH, 'utf-8'));
  const companies = config.tracked_companies || [];

  let updated = 0;
  config.tracked_companies = companies.map(entry => {
    const probe = probeByName.get(entry.name);
    if (!probe) return entry;
    const annotated = annotateEntry(entry, probe);
    if (JSON.stringify(annotated) !== JSON.stringify(entry)) updated++;
    return annotated;
  });

  const header = readFileSync(PORTALS_PATH, 'utf-8').split(/^tracked_companies:\s*$/m)[0] + 'tracked_companies:\n\n';
  const dumped = yaml.dump({ tracked_companies: config.tracked_companies }, { lineWidth: 120, noRefs: true })
    .replace(/^tracked_companies:\n/, '');

  if (dryRun) {
    console.log(`Would update ${updated} entries (dry run)`);
    return;
  }

  writeFileSync(PORTALS_PATH, header + dumped, 'utf-8');
  console.log(`Updated ${updated} tracked_companies entries in ${PORTALS_PATH}`);
}

main();
