const { chromium } = require('playwright-extra');
const stealth = require('puppeteer-extra-plugin-stealth')();
chromium.use(stealth);

const PRODUCT_URL = process.env.PRODUCT_URL;
const WEBHOOK_URL = process.env.APPS_SCRIPT_WEBHOOK_URL;
const TARGET_PRICE = 299.99;
const TARGET_STORE = 'Troy';
const ZIP_CODE = '48083';

(async () => {
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    viewport: { width: 1280, height: 800 },
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
  });
  const page = await context.newPage();

  try {
    await page.goto(PRODUCT_URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForTimeout(4000); // Allow client-side store hydration

    // 1. Check current store name (targets the visible header element)
    const storeNameLocator = page.locator('.header-store-locator-info.smw-current-location > span:visible').first();
    const currentStoreText = await storeNameLocator.innerText().catch(() => '');
    console.log(`Initial store detected: "${currentStoreText.trim()}"`);

    // 2. Conditionally switch to Troy only if not already selected
    if (!currentStoreText.toLowerCase().includes(TARGET_STORE.toLowerCase())) {
      console.log(`Switching store to ${TARGET_STORE}...`);

      // 3. Click Open Store Button
      const openStoreBtn = page.locator('.header-store-locator-info.smw-current-location > button:visible').first();
      await openStoreBtn.click();

      // 4. Fill the visible ZIP Input Box
      const zipInput = page.locator('#locationForSearch:visible').first();
      await zipInput.waitFor({ state: 'visible', timeout: 10000 });
      await zipInput.click();
      await zipInput.fill(ZIP_CODE);
      await page.waitForTimeout(500);

      // 5. Click the visible Search (Magnifying Glass) Button
      const searchBtn = page.locator('#pickupstore_location_search_button:visible').first();
      await searchBtn.click();
      await page.waitForTimeout(2000);

      // 6. Find the store container that contains "Troy" and click its button
      const troyStoreRow = page.locator('div, li').filter({
        hasText: /Troy,\s*MI|Big Beaver/i,
        has: page.locator('#inStock_at_store_facet > button:visible')
      }).last();

      await troyStoreRow.waitFor({ state: 'visible', timeout: 15000 });
      await troyStoreRow.locator('#inStock_at_store_facet > button:visible').first().click();

      // Wait for page/pricing to reload for Troy
      await page.waitForTimeout(4000);
      const updatedStore = await storeNameLocator.innerText().catch(() => '');
      console.log(`Updated store detected: "${updatedStore.trim()}"`);

      if (!updatedStore.toLowerCase().includes(TARGET_STORE.toLowerCase())) {
        throw new Error(`Failed to switch store to ${TARGET_STORE}. Still showing: "${updatedStore.trim()}"`);
      }
    } else {
      console.log(`${TARGET_STORE} store is already active. Skipping store selection.`);
    }

    // Extract product title and price
    const title = await page.locator('h1').first().innerText().catch(() => 'Monitored Item');
    const priceLocator = page.locator('div.product-details.page-title > div > p').first();
    await priceLocator.waitFor({ state: 'visible', timeout: 10000 });
    const rawPrice = await priceLocator.innerText();
    const numericPrice = parseFloat(rawPrice.replace(/[^0-9.]/g, ''));

    console.log(`Title: ${title.trim()} | Raw Price: "${rawPrice.trim()}" | Parsed: $${numericPrice}`);

    // Trigger Google Apps Script email if price is below $249.99
    if (!isNaN(numericPrice) && numericPrice < TARGET_PRICE) {
      console.log(`Price ($${numericPrice}) is below $${TARGET_PRICE}. Sending webhook...`);
      const res = await fetch(WEBHOOK_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: title.trim(),
          store: TARGET_STORE,
          price: numericPrice,
          inStock: true,
          url: PRODUCT_URL
        })
      });
      console.log('Webhook response:', await res.text());
    } else {
      console.log('Price did not meet alert threshold.');
    }

  } catch (err) {
    await page.screenshot({ path: 'error-screenshot.png', fullPage: true }).catch(() => {});
    console.error('Scrape failed:', err);
    process.exit(1);
  } finally {
    await browser.close();
  }
})();
