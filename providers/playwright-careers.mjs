// @ts-check
/** @typedef {import('./_types.js').Provider} Provider */

// Playwright careers provider — scrapes job listings from JS-rendered career pages.
// Used when HTTP/API providers cannot reach the ATS (Google, Amazon, Eightfold, etc.).
//
// Enable per company:
//   scan_method: playwright
// or
//   provider: playwright-careers

import { existsSync } from 'fs';
import { homedir } from 'os';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const NAV_TIMEOUT_MS = 45_000;
const JOB_LINK_RE = /\/(job|jobs|career|careers|position|opening|requisition|vacancy|apply)(\/|$|\?)/i;
const SKIP_EXT_RE = /\.(pdf|png|jpe?g|gif|svg|css|js|zip)(\?|$)/i;

let browserPromise = null;

async function launchBrowser() {
  const { chromium } = await import('playwright');
  const savedBrowsersPath = process.env.PLAYWRIGHT_BROWSERS_PATH;
  const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
  const projectCache = join(repoRoot, 'node_modules/playwright-core/.local-browsers');
  const userCache = join(homedir(), 'Library/Caches/ms-playwright');
  const attempts = [projectCache, userCache, undefined].filter(
    (p) => p === undefined || existsSync(p),
  );

  for (const browsersPath of attempts) {
    if (browsersPath) process.env.PLAYWRIGHT_BROWSERS_PATH = browsersPath;
    else delete process.env.PLAYWRIGHT_BROWSERS_PATH;
    try {
      return await chromium.launch({ headless: true });
    } catch {
      // try next browser cache location
    }
  }

  if (savedBrowsersPath !== undefined) process.env.PLAYWRIGHT_BROWSERS_PATH = savedBrowsersPath;
  throw new Error('playwright-careers: could not launch Chromium (run `npx playwright install chromium`)');
}

async function getBrowser() {
  if (!browserPromise) {
    browserPromise = launchBrowser().catch((err) => {
      browserPromise = null;
      throw err;
    });
  }
  return browserPromise;
}

export async function closePlaywrightBrowser() {
  if (browserPromise) {
    const browser = await browserPromise;
    browserPromise = null;
    await browser.close().catch(() => {});
  }
}

function shouldUsePlaywright(entry) {
  if (entry.scan_method === 'playwright') return true;
  if (entry.provider === 'playwright-careers') return true;
  return false;
}

function normalizeJobUrl(raw, baseUrl) {
  if (!raw) return '';
  try {
    return new URL(String(raw).trim(), baseUrl).href;
  } catch {
    return '';
  }
}

function extractJobsFromLinks(links, pageUrl, companyName) {
  const seen = new Set();
  const jobs = [];
  for (const link of links) {
    const href = normalizeJobUrl(link.href, pageUrl);
    if (!href || seen.has(href)) continue;
    if (SKIP_EXT_RE.test(href)) continue;
    if (!JOB_LINK_RE.test(href)) continue;

    const title = String(link.text || '').replace(/\s+/g, ' ').trim();
    if (title.length < 4 || title.length > 180) continue;
    if (/^(home|careers|jobs|search|apply now|learn more)$/i.test(title)) continue;

    seen.add(href);
    jobs.push({ title, url: href, company: companyName, location: '' });
  }
  return jobs;
}

/** @type {Provider} */
export default {
  id: 'playwright-careers',

  detect(entry) {
    if (!entry.careers_url || !shouldUsePlaywright(entry)) return null;
    return { url: entry.careers_url };
  },

  async fetch(entry) {
    const pageUrl = entry.careers_url;
    if (!pageUrl) throw new Error(`playwright-careers: missing careers_url for ${entry.name}`);

    const browser = await getBrowser();
    const page = await browser.newPage();
    try {
      await page.goto(pageUrl, { waitUntil: 'domcontentloaded', timeout: NAV_TIMEOUT_MS });
      await page.waitForTimeout(2500);

      const links = await page.evaluate(() =>
        [...document.querySelectorAll('a[href]')].map(a => ({
          href: a.href,
          text: (a.textContent || a.getAttribute('aria-label') || '').trim(),
        })),
      );

      return extractJobsFromLinks(links, page.url(), entry.name);
    } finally {
      await page.close().catch(() => {});
    }
  },
};

export { extractJobsFromLinks, shouldUsePlaywright };
