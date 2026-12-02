import { chromium } from '/workspace/.e2e-tools/node_modules/playwright/index.mjs'
import os from 'node:os'
import path from 'node:path'

const ORIGIN = 'http://127.0.0.1:5173'
const L1 = '/workspace/.e2e-tools/sysroot/usr/lib/aarch64-linux-gnu'
const L2 = '/workspace/.e2e-tools/sysroot/lib/aarch64-linux-gnu'
const SHELL = path.join(os.homedir(), '.cache/ms-playwright/chromium_headless_shell-1187/chrome-linux/headless_shell')

const browser = await chromium.launch({
  executablePath: SHELL,
  headless: true,
  args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
  env: { ...process.env, LD_LIBRARY_PATH: `${L1}:${L2}` },
})
const ctx = await browser.newContext({ viewport: { width: 1440, height: 960 }, locale: 'zh-CN' })
const setup = await ctx.newPage()
setup.on('pageerror', (e) => console.log('PAGEERROR', String(e)))

await setup.goto(`${ORIGIN}/bag-receipt/import`, { waitUntil: 'networkidle' })
await setup.locator('[data-testid="load-sample-manifest"]').click()
await setup.locator('[data-testid="manifest-preview"]').waitFor()
await setup.locator('[data-testid="confirm-import-manifest"]').click()
await setup.locator('[data-testid="import-result"]').waitFor()
await setup.goto(`${ORIGIN}/bag-receipt/location`, { waitUntil: 'networkidle' })
await setup.locator('[data-testid="scan-demo-fill"]').click()
await setup.locator('[data-testid="scan-submit"]').click()
await setup.locator('[data-testid="placement-saved-panel"]').waitFor()
console.log('setup scan done')

const g = await ctx.newPage()
const s = await ctx.newPage()
g.on('pageerror', (e) => console.log('G PAGEERROR', String(e)))
s.on('pageerror', (e) => console.log('S PAGEERROR', String(e)))
await g.goto(`${ORIGIN}/bag-receipt/gate`, { waitUntil: 'networkidle' })
await s.goto(`${ORIGIN}/bag-receipt/supply`, { waitUntil: 'networkidle' })
await g.locator('[data-testid="gate-writeoff-B13"]').waitFor()
await s.locator('[data-testid="supply-writeoff-B13"]').waitFor()

const t0 = Date.now()
await Promise.all([
  g.locator('[data-testid="gate-writeoff-B13"]').click(),
  s.locator('[data-testid="supply-writeoff-B13"]').click(),
])
console.log('clicks dispatched in', Date.now() - t0, 'ms')
await new Promise((r) => setTimeout(r, 1500))

const gNotice = await g.locator('[data-testid="gate-writeoff-result-B13"]').innerText().catch((e) => `NO-G-NOTICE ${e.message}`)
const sNotice = await s.locator('[data-testid="supply-writeoff-result-B13"]').innerText().catch((e) => `NO-S-NOTICE ${e.message}`)
console.log('GATE NOTICE:', gNotice)
console.log('SUPPLY NOTICE:', sNotice)
const stateG = await g.evaluate(() => JSON.parse(localStorage.getItem('nursery-marker:bag-receipt:v1') || '{}'))
const stateS = await s.evaluate(() => JSON.parse(localStorage.getItem('nursery-marker:bag-receipt:v1') || '{}'))
console.log('G view: movements=', stateG.stockMovements?.length, 'writeoffs=', stateG.writeoffs?.map((w) => `${w.channel}:${w.outcome}`))
console.log('S view: movements=', stateS.stockMovements?.length, 'writeoffs=', stateS.writeoffs?.map((w) => `${w.channel}:${w.outcome}`))
const stockS = await s.locator('[data-testid="stock-qty-B13"]').innerText().catch(() => '?')
console.log('supply table B13 qty cell:', stockS)
await s.screenshot({ path: '/workspace/scripts/.e2e-shots/race-repro.png', fullPage: true })
await browser.close()
