// ST-27 visual regression check for the Active grid.
//
// Loads the grid in a real browser (system Edge/Chrome via puppeteer-core —
// no browser download), asserts every column header and the first row's
// Log event / Status buttons are inside the viewport with no horizontal
// overflow on the grid container, and saves a screenshot per viewport to
// web/test-results/ for the record.
//
// Prerequisites: API (:5080) and web dev server (:5173) running.
// Usage: npm run test:visual   (override target with BASE_URL env var)

import { existsSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';

const here = path.dirname(fileURLToPath(import.meta.url));
const screenshotDir = path.join(here, '..', 'test-results');
const baseUrl = process.env.BASE_URL ?? 'http://localhost:5173';

const browserCandidates = [
  process.env.BROWSER_PATH,
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
].filter(Boolean);

const executablePath = browserCandidates.find((candidate) => existsSync(candidate));
if (!executablePath) {
  console.error('No Edge/Chrome executable found. Install one or set BROWSER_PATH.');
  process.exit(2);
}

const viewports = [
  { width: 1440, height: 900 },
  { width: 1280, height: 800 },
  { width: 1024, height: 768 },
];

await mkdir(screenshotDir, { recursive: true });

const browser = await puppeteer.launch({ executablePath, headless: true, args: ['--disable-gpu'] });
let failures = 0;

try {
  for (const viewport of viewports) {
    const page = await browser.newPage();
    await page.setViewport(viewport);
    await page.goto(baseUrl, { waitUntil: 'networkidle2', timeout: 30000 });
    await page.waitForSelector('table thead th', { timeout: 15000 });
    await page.waitForSelector('tbody tr', { timeout: 15000 }).catch(() => undefined);

    const result = await page.evaluate(() => {
      const headers = [...document.querySelectorAll('table thead th')].map((th) => {
        const rect = th.getBoundingClientRect();
        return { text: th.innerText.trim().replace(/\s+/g, ' '), left: rect.left, right: rect.right };
      });

      const table = document.querySelector('table');
      const scroller = table?.parentElement;
      const overflowPx = scroller ? scroller.scrollWidth - scroller.clientWidth : 0;

      const actionButtons = [...document.querySelectorAll('tbody tr:first-child td:last-child button')].map(
        (button) => {
          const rect = button.getBoundingClientRect();
          return {
            text: button.innerText.trim().replace(/\s+/g, ' '),
            left: rect.left,
            right: rect.right,
            top: rect.top,
            bottom: rect.bottom,
          };
        },
      );

      return { headers, overflowPx, actionButtons, innerWidth: window.innerWidth };
    });

    const problems = [];
    if (result.overflowPx > 1) {
      problems.push(`grid container overflows horizontally by ${Math.round(result.overflowPx)}px`);
    }
    for (const header of result.headers) {
      if (header.right > result.innerWidth + 1) {
        problems.push(`header "${header.text}" extends past viewport (right=${Math.round(header.right)} > ${result.innerWidth})`);
      }
    }
    if (result.actionButtons.length === 0) {
      problems.push('no row action buttons found in first row');
    }
    for (const button of result.actionButtons) {
      if (button.right > result.innerWidth + 1 || button.left < -1) {
        problems.push(`action button "${button.text}" is outside the viewport (left=${Math.round(button.left)}, right=${Math.round(button.right)})`);
      }
    }

    const screenshotPath = path.join(screenshotDir, `grid-${viewport.width}.png`);
    await page.screenshot({ path: screenshotPath });

    // ST-25: header-click sorting (checked once, at the widest viewport, after
    // the screenshot so the capture shows the default order). Note: this
    // asserts a strict global reversal, which holds when no Offer rows are
    // pinned above the rest (the local dataset has none on the Active grid).
    if (viewport.width === 1440) {
      const activeTable = () => page.evaluateHandle(() => document.querySelectorAll('table')[0]);
      const companyOrder = async () => {
        const table = await activeTable();
        return table.evaluate((el) =>
          [...el.querySelectorAll('tbody tr')].map((tr) => tr.querySelector('td a span')?.textContent?.trim() ?? ''),
        );
      };
      const clickCompanyHeader = async () => {
        const table = await activeTable();
        await table.evaluate((el) => {
          const button = [...el.querySelectorAll('thead th button')].find((b) =>
            b.textContent.includes('Company / Job'),
          );
          button?.click();
        });
      };
      const companyAriaSort = async () => {
        const table = await activeTable();
        return table.evaluate((el) => {
          const th = [...el.querySelectorAll('thead th')].find((t) => t.textContent.includes('Company / Job'));
          return th?.getAttribute('aria-sort') ?? null;
        });
      };

      const before = await companyOrder();
      await clickCompanyHeader();
      await new Promise((resolve) => setTimeout(resolve, 300));
      const afterFirst = await companyOrder();
      const sortAfterFirst = await companyAriaSort();

      await clickCompanyHeader();
      await new Promise((resolve) => setTimeout(resolve, 300));
      const afterSecond = await companyOrder();
      const sortAfterSecond = await companyAriaSort();

      const ascending = [...afterFirst].sort((a, b) => a.localeCompare(b));
      if (JSON.stringify(afterFirst) !== JSON.stringify(ascending)) {
        problems.push(`Company header first click did not sort A→Z (aria-sort=${sortAfterFirst})`);
      }
      if (sortAfterFirst !== 'ascending') {
        problems.push(`Company header aria-sort after first click = ${sortAfterFirst}, expected ascending`);
      }
      if (JSON.stringify(afterSecond) !== JSON.stringify([...afterFirst].reverse())) {
        problems.push('Company header second click did not reverse the order');
      }
      if (sortAfterSecond !== 'descending') {
        problems.push(`Company header aria-sort after second click = ${sortAfterSecond}, expected descending`);
      }
      if (JSON.stringify(afterSecond) === JSON.stringify(before)) {
        problems.push('Company header clicks did not change the row order');
      }
    }

    if (problems.length > 0) {
      failures++;
      console.log(`FAIL ${viewport.width}x${viewport.height} — screenshot: ${screenshotPath}`);
      for (const problem of problems) console.log(`  - ${problem}`);
    } else {
      console.log(
        `PASS ${viewport.width}x${viewport.height} — ${result.headers.length} headers and ${result.actionButtons.length} row actions visible; screenshot: ${screenshotPath}`,
      );
    }

    await page.close();
  }
} finally {
  await browser.close();
}

process.exit(failures > 0 ? 1 : 0);
