import type { Example } from '../examples'

function browserExample(): string {
  return `console.log('Program entered; Node uptime:', process.uptime().toFixed(3), 's');
console.log('[playground] Loading Playwright');
console.time('Load Playwright');
const { chromium } = require('playwright');
console.timeEnd('Load Playwright');

(async () => {
  console.log('[playground] Launching Chromium');
  console.time('Launch Chromium');
  const browser = await chromium.launch();
  console.timeEnd('Launch Chromium');
  try {
    console.log('[playground] Creating page');
    console.time('Create page');
    const page = await browser.newPage();
    console.timeEnd('Create page');
    console.log('[playground] Running page actions');
    console.time('Page content and click');
    await page.setContent(\`
      <title>Playwright in your browser</title>
      <h1>Hello from Chromium</h1>
      <button onclick="document.querySelector('h1').textContent='It works!'">Try it</button>
    \`);
    await page.getByRole('button', { name: 'Try it' }).click();
    console.log(await page.title());
    console.log(await page.getByRole('heading').textContent());
    console.timeEnd('Page content and click');
    console.log('[playground] Taking screenshot');
    console.time('Take screenshot');
    await page.screenshot({ path: 'example.png' });
    console.timeEnd('Take screenshot');
  } finally {
    console.log('[playground] Closing Chromium');
    console.time('Close Chromium');
    await browser.close();
    console.timeEnd('Close Chromium');
  }
})();`
}

export const browserExamples: Example[] = [
  { id: 'local-chromium', title: 'Chromium: offline page', code: browserExample() },
]
