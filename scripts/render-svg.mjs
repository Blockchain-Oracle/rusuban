// Renders SVG files to PNG at their own size: node scripts/render-svg.mjs <src.svg>,<out.png>,<width>,<height> …
import { chromium } from 'playwright-core';

const [, , ...pairs] = process.argv;
const exe = process.env.CHROME;
const browser = await chromium.launch({ executablePath: exe });
for (const pair of pairs) {
  const [src, out, w, h] = pair.split(',');
  const page = await browser.newPage({ viewport: { width: +w, height: +h }, deviceScaleFactor: 1 });
  await page.goto(`file://${src}`);
  await page.waitForTimeout(2500);
  await page.screenshot({ path: out, clip: { x: 0, y: 0, width: +w, height: +h } });
  await page.close();
}
await browser.close();
