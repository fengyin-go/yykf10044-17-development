/**
 * 分袋收种场景 · 真实浏览器端到端验收（Playwright + 本地 sysroot 的 headless Chromium）。
 *
 * 驱动 http://127.0.0.1:5173 的真实 Vue 应用，按需求脚本顺序操作：
 *  文件导入 → 手录 B12=30 → 供苗领复点查原两笔 → B13 库位扫描保存 →
 *  退出/重导/依据核查 → 回执接续核销 +18 → 门岗&供苗重复/并发核销幂等 →
 *  B14 仅预览不可发 → 供苗记录待办与采种入口。
 *
 * 运行：LD_LIBRARY_PATH 指向本地解包的依赖库后 node scripts/e2e-bag-receipt.mjs
 */
import { chromium } from '/workspace/.e2e-tools/node_modules/playwright/index.mjs'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const ORIGIN = process.env.E2E_ORIGIN || 'http://127.0.0.1:5173'
const SHOTS = process.env.E2E_SHOTS || '/workspace/scripts/.e2e-shots'
const FIXTURE_M22 = '/workspace/frontend/public/fixtures/m22-分袋清册.csv'
const FIXTURE_B14 = '/workspace/frontend/public/fixtures/m22-b14-仅预览.csv'
// 本机（ARM64 容器）用 scripts/run-e2e.sh 注入本地解包的系统库与 headless shell；
// 普通机器上直接 `node scripts/e2e-bag-receipt.mjs` 即可使用 Playwright 自带浏览器。
const L1 = process.env.BAG_E2E_LIB_DIRS?.split(':')[0] || '/workspace/.e2e-tools/sysroot/usr/lib/aarch64-linux-gnu'
const L2 = process.env.BAG_E2E_LIB_DIRS?.split(':')[1] || '/workspace/.e2e-tools/sysroot/lib/aarch64-linux-gnu'
const SHELL = process.env.BAG_E2E_EXECUTABLE || path.join(os.homedir(), '.cache/ms-playwright/chromium_headless_shell-1187/chrome-linux/headless_shell')

fs.mkdirSync(SHOTS, { recursive: true })

const failures = []
const passes = []
async function step(name, fn) {
  try {
    await fn()
    passes.push(name)
    console.log(`  ✅ ${name}`)
  } catch (error) {
    failures.push({ name, error })
    console.error(`  ❌ ${name}\n     ${error instanceof Error ? error.stack?.split('\n').slice(0, 4).join('\n     ') : String(error)}`)
  }
}
function assert(cond, message) {
  if (!cond) throw new Error(message)
}
async function text(locator) {
  return (await locator.innerText({ timeout: 10000 })).replace(/\s+/g, ' ').trim()
}
async function waitForText(locator, wanted, timeout = 10000) {
  const deadline = Date.now() + timeout
  let last = ''
  while (Date.now() < deadline) {
    last = (await locator.innerText().catch(() => '')).replace(/\s+/g, ' ').trim()
    if (last === wanted) return last
    await new Promise((resolve) => setTimeout(resolve, 150))
  }
  throw new Error(`等待文本 ${JSON.stringify(wanted)} 超时，实际为 ${JSON.stringify(last)}`)
}
async function waitForNotice(locator, pattern, timeout = 20000) {
  const deadline = Date.now() + timeout
  let last = ''
  while (Date.now() < deadline) {
    last = (await locator.innerText().catch(() => '')).replace(/\s+/g, ' ').trim()
    if (pattern.test(last)) return last
    await new Promise((resolve) => setTimeout(resolve, 150))
  }
  throw new Error(`等待提示匹配 ${pattern} 超时，最后文本：${last}`)
}
async function shot(page, name) {
  await page.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage: true }).catch(() => {})
}

const launchOptions = {
  headless: true,
  args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
  env: { ...process.env },
}
if (process.env.BAG_E2E_EXECUTABLE || fs.existsSync(SHELL)) {
  launchOptions.executablePath = SHELL
}
if (process.env.BAG_E2E_LIB_DIRS) {
  launchOptions.env.LD_LIBRARY_PATH = process.env.BAG_E2E_LIB_DIRS
}
const browser = await chromium.launch(launchOptions)

const pageErrors = []
const consoleErrors = []

async function newMainPage(context) {
  const page = await context.newPage()
  page.on('pageerror', (err) => pageErrors.push(String(err)))
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text())
  })
  return page
}

const context = await browser.newContext({ viewport: { width: 1440, height: 960 }, locale: 'zh-CN' })
const page = await newMainPage(context)

// 干净起点
await page.goto(`${ORIGIN}/bag-receipt/import`, { waitUntil: 'networkidle' })
await page.evaluate(() => window.localStorage.clear())
await page.reload({ waitUntil: 'networkidle' })

let receiptId = ''
let taskId = ''
let placementId = ''

console.log('\n[UI-1] 手机文件点收：真实选择 CSV 导入 M22 清册')
await step('文件输入框选择 m22-分袋清册.csv 并出现预览', async () => {
  await page.locator('[data-testid="manifest-file-input"]').setInputFiles(FIXTURE_M22)
  await page.locator('[data-testid="manifest-preview"]').waitFor({ state: 'visible' })
  assert((await text(page.locator('[data-testid="preview-qty-M22-B12"]'))) === '32', 'B12 预览粒数应为 32')
  assert((await text(page.locator('[data-testid="preview-qty-M22-B13"]'))) === '18', 'B13 预览粒数应为 18')
  await shot(page, '01-import-preview')
})
await step('填写点收人并确认导入，生成入圃点收回执', async () => {
  await page.locator('[data-testid="importer-name"]').fill('点收人·阿青')
  await page.locator('[data-testid="confirm-import-manifest"]').click()
  await page.locator('[data-testid="import-result"]').waitFor({ state: 'visible' })
  const msg = await text(page.locator('[data-testid="import-result-message"]'))
  assert(msg.includes('入圃点收回执'), `导入结果应提及回执：${msg}`)
  const href = await page.locator('[data-testid^="link-receipt-"]').first().getAttribute('href')
  receiptId = (href || '').split('/').pop() || ''
  assert(/^RP-20261202-\d{3}$/.test(receiptId), `回执号异常：${receiptId}`)
  await shot(page, '02-import-result')
})

console.log('\n[UI-2] 回执详情：另一人手录 B12=30')
await step('打开回执详情，B12 卡片存在清册 32 来源', async () => {
  await page.goto(`${ORIGIN}/bag-receipt/receipts/${receiptId}`, { waitUntil: 'networkidle' })
  await page.locator('[data-testid="receipt-line-M22::B12"]').waitFor({ state: 'visible' })
  const card = page.locator('[data-testid="receipt-line-M22::B12"]')
  const cardText = await text(card)
  assert(cardText.includes('32'), 'B12 卡片应显示清册 32')
  assert(cardText.includes('点收人·阿青'), '应保留清册经手来源')
})
await step('手录 B12 实点 30 并提交，出现差额并存提示', async () => {
  const card = page.locator('[data-testid="receipt-line-M22::B12"]')
  await card.locator('[data-testid="manual-qty-B12"]').fill('30')
  await card.locator('[data-testid="manual-actor-B12"]').fill('手录人·阿岚')
  await card.locator('[data-testid="manual-submit-B12"]').click()
  await card.locator('[data-testid="manual-notice-B12"]').waitFor({ state: 'visible' })
  const notice = await text(card.locator('[data-testid="manual-notice-B12"]'))
  assert(notice.includes('30') && notice.includes('差额'), `手录提示异常：${notice}`)
  const sourceTexts = await card.locator('[data-testid^="source-record-"]').allInnerTexts()
  const joined = sourceTexts.join(' ')
  assert(joined.includes('32') && joined.includes('30'), '原两笔 32/30 都应在来源列表')
  assert(joined.includes('另一人手录'), '应标注另一人手录来源')
  await card.locator('[data-testid="discrepancy-rule"]').waitFor({ state: 'visible' })
  await shot(page, '03-b12-discrepancy')
})

console.log('\n[UI-3] 供苗库存：领取 B12 复点并查原两笔')
await step('供苗页出现 B12 复点任务且原两笔可查', async () => {
  await page.goto(`${ORIGIN}/bag-receipt/supply`, { waitUntil: 'networkidle' })
  const task = page.locator('[data-testid^="recount-task-RC-"]').first()
  await task.waitFor({ state: 'visible' })
  taskId = (await task.getAttribute('data-testid'))?.replace('recount-task-', '') || ''
  assert(/^RC-20261202-\d{3}$/.test(taskId), `复点任务号异常：${taskId}`)
  const taskText = await text(task)
  assert(taskText.includes('32') && taskText.includes('30'), '任务应列出 32/30 原数量')
  assert(taskText.includes('点收人·阿青') && taskText.includes('手录人·阿岚'), '应列出两笔经手来源')
})
await step('填写领取人并领取复点，状态变为复点中', async () => {
  const task = page.locator(`[data-testid="recount-task-${taskId}"]`)
  await task.locator(`[data-testid="recount-claimant-${taskId}"]`).fill('供苗员·阿苗')
  await task.locator(`[data-testid="recount-claim-${taskId}"]`).click()
  await task.locator(`[data-testid="recount-notice-${taskId}"]`).waitFor({ state: 'visible' })
  const notice = await text(task.locator(`[data-testid="recount-notice-${taskId}"]`))
  assert(notice.includes('已领取'), `领取提示异常：${notice}`)
  await task.locator(`[data-testid="recount-qty-${taskId}"]`).waitFor({ state: 'visible' })
  await shot(page, '04-recount-claimed')
})

console.log('\n[UI-4] B13 库位扫描：袋号 + 库位标识，入位保存在设备')
await step('模拟扫码填入 B13 / K-M22-A03-02 并提交', async () => {
  await page.goto(`${ORIGIN}/bag-receipt/location?batch=M22&bag=B13`, { waitUntil: 'networkidle' })
  await page.locator('[data-testid="scan-demo-fill"]').click()
  await page.locator('[data-testid="scan-handler"]').fill('收苗员·阿岭')
  await page.locator('[data-testid="scan-submit"]').click()
  await page.locator('[data-testid="placement-saved-panel"]').waitFor({ state: 'visible' })
  const title = await text(page.locator('[data-testid="placement-saved-title"]'))
  assert(title.includes('这次实际入位已经保存在设备上'), `保存提示文案异常：${title}`)
  assert((await text(page.locator('[data-testid="saved-location"]'))) === 'K-M22-A03-02', '原库位错误')
  assert((await text(page.locator('[data-testid="saved-handler"]'))) === '收苗员·阿岭', '经手人错误')
  const time = await text(page.locator('[data-testid="saved-time"]'))
  assert(/\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}/.test(time), `发生时间格式异常：${time}`)
  placementId = await text(page.locator('[data-testid="saved-placement-id"]'))
  assert(/^PL-20261202-\d{3}$/.test(placementId), `入位号异常：${placementId}`)
  await page.locator(`[data-testid="device-placement-${placementId}"]`).waitFor({ state: 'visible' })
  await shot(page, '05-b13-scan-saved')
})

console.log('\n[UI-5] 退出页面 → 另一页重导同一清册 → 依据核查')
await step('退出扫描页回到文件点收（触发会话回收留痕）', async () => {
  await page.locator('[data-testid="scan-exit-page"]').click()
  await page.locator('[data-testid="bag-import-page"]').waitFor({ state: 'visible' })
  assert(page.url().includes('/bag-receipt/import'), '应停在文件点收页')
})
await step('在另一页重新选择同一清册导入，被幂等复用', async () => {
  await page.locator('[data-testid="manifest-file-input"]').setInputFiles(FIXTURE_M22)
  await page.locator('[data-testid="manifest-preview"]').waitFor({ state: 'visible' })
  await page.locator('[data-testid="confirm-import-manifest"]').click()
  await page.locator('[data-testid="import-result"]').waitFor({ state: 'visible' })
  const msg = await text(page.locator('[data-testid="import-result-message"]'))
  assert(msg.includes('同一清册已导入过'), `重导应识别同一清册：${msg}`)
  assert(msg.includes(receiptId), `重导应沿用原回执 ${receiptId}：${msg}`)
  const linkHref = await page.locator('[data-testid^="link-receipt-"]').first().getAttribute('href')
  assert(linkHref?.endsWith(receiptId), '重导结果链接必须指向原回执')
})
await step('此刻核查 M22/B13：不能发料，尚缺入位核销依据', async () => {
  await page.locator('[data-testid="readiness-blocked"]').waitFor({ state: 'visible' })
  const missing = await text(page.locator('[data-testid="readiness-missing"]'))
  assert(missing.includes('入位核销'), `尚缺依据应包含入位核销：${missing}`)
  const verdict = await text(page.locator('[data-testid="readiness-result-M22-B13"]'))
  assert(verdict.includes('此刻不能发料'), '核查结论应为不能发料')
  const stored = JSON.parse(await page.evaluate(() => window.localStorage.getItem('nursery-marker:bag-receipt:v1') || '{}'))
  assert(stored.receipts?.length === 1, '重导不得新增回执')
  assert(stored.placements?.length === 1, '重导不得补造入位事实')
  assert(stored.manifests?.[0]?.reimports?.length === 1, '应有一条重导留痕')
  await shot(page, '06-reimport-readiness-blocked')
})

console.log('\n[UI-6] 从入圃点收回执接续 B13 入位核销 → 只 +18')
await step('回执 B13 卡片显示原库位/经手/时间并执行接续核销', async () => {
  await page.goto(`${ORIGIN}/bag-receipt/receipts/${receiptId}`, { waitUntil: 'networkidle' })
  const card = page.locator('[data-testid="receipt-line-M22::B13"]')
  await card.waitFor({ state: 'visible' })
  assert((await text(card.locator('[data-testid="placement-location-B13"]'))).includes('K-M22-A03-02'), '回执应带出原库位')
  assert((await text(card.locator('[data-testid="placement-handler-B13"]'))) === '收苗员·阿岭', '回执应带出原经手人')
  await card.locator('[data-testid="continue-writeoff-B13"]').click()
  const notice = await waitForNotice(card.locator('[data-testid="writeoff-result-B13"]'), /18|核销|重复/)
  assert(notice.includes('18'), `核销提示应含 18：${notice}`)
  assert(notice.includes('一次'), `应声明只入账一次：${notice}`)
  const stock = await text(card.locator('[data-testid="receipt-stock-B13"] strong'))
  assert(stock === '18 粒', `B13 回执可发应为 18 粒，实际 ${stock}`)
  await shot(page, '07-receipt-writeoff-done')
})
await step('整页重开（模拟重新打开）后 B13 的入位与 18 粒仍在', async () => {
  await page.reload({ waitUntil: 'networkidle' })
  await page.locator('[data-testid="receipt-line-M22::B13"]').waitFor({ state: 'visible' })
  const stock = await text(page.locator('[data-testid="receipt-stock-B13"] strong'))
  assert(stock === '18 粒', `重开后 B13 可发应仍为 18：${stock}`)
  const loc = await text(page.locator('[data-testid="placement-location-B13"]'))
  assert(loc.includes('K-M22-A03-02'), '重开后原库位不变')
})

console.log('\n[UI-7] 门岗与供苗库存两个页面提交同一袋核销（重复提交幂等）')
const gatePage = await newMainPage(context)
const supplyPage = await newMainPage(context)
await gatePage.goto(`${ORIGIN}/bag-receipt/gate`, { waitUntil: 'networkidle' })
await supplyPage.goto(`${ORIGIN}/bag-receipt/supply`, { waitUntil: 'networkidle' })
await step('门岗页可凭回执核对 B13=18 与原入位事实', async () => {
  await gatePage.locator('[data-testid="gate-verify-bag"]').fill('B13')
  await gatePage.locator('[data-testid="gate-verify"]').click()
  await gatePage.locator('[data-testid="gate-verify-result"]').waitFor({ state: 'visible' })
  const result = await text(gatePage.locator('[data-testid="gate-verify-result"]'))
  assert(result.includes('18'), '门岗核对应见 18 粒')
  assert(result.includes('K-M22-A03-02'), '门岗核对应见原库位')
  assert((await text(gatePage.locator('[data-testid="gate-available-B13"]'))) === '18', '门岗看板 B13 可发应为 18')
  await shot(gatePage, '08-gate-verify')
})
await step('门岗、供苗两页同时提交 B13 核销，均被幂等拦截且库存不重复', async () => {
  await gatePage.locator('[data-testid="gate-writeoff-B13"]').waitFor({ state: 'visible' })
  await supplyPage.locator('[data-testid="supply-writeoff-B13"]').waitFor({ state: 'visible' })
  await Promise.all([
    gatePage.locator('[data-testid="gate-writeoff-B13"]').click(),
    supplyPage.locator('[data-testid="supply-writeoff-B13"]').click(),
  ])
  const gateNotice = await waitForNotice(gatePage.locator('[data-testid="gate-writeoff-result-B13"]'), /重复|已核销|已凭/)
  const supplyNotice = await waitForNotice(supplyPage.locator('[data-testid="supply-writeoff-result-B13"]'), /重复|已核销|已凭/)
  assert(gateNotice.includes('重复') || gateNotice.includes('已核销'), `门岗重复提示异常：${gateNotice}`)
  assert(supplyNotice.includes('重复') || supplyNotice.includes('已核销'), `供苗重复提示异常：${supplyNotice}`)
  await waitForText(supplyPage.locator('[data-testid="stock-qty-B13"]'), '18')
  assert((await text(supplyPage.locator('[data-testid="stock-qty-B12"]'))) === '0', 'B12 争议袋必须仍为 0')
  const movements = supplyPage.locator('[data-testid^="stock-movement-MV-"]')
  assert(await movements.count() === 1, `库存流水应只有 1 条，实际 ${await movements.count()}`)
  await shot(supplyPage, '09-supply-duplicate-guard')
  await shot(gatePage, '10-gate-duplicate-guard')
})

console.log('\n[UI-8] B14 只预览清册、没做入位 → 仍不能发料')
await step('载入 B14 示例仅预览，不确认导入', async () => {
  await page.goto(`${ORIGIN}/bag-receipt/import`, { waitUntil: 'networkidle' })
  await page.locator('[data-testid="load-preview-b14"]').click()
  await page.locator('[data-testid="preview-row-M22-B14"]').waitFor({ state: 'visible' })
  assert((await text(page.locator('[data-testid="preview-qty-M22-B14"]'))) === '12', 'B14 预览应为 12')
  const stored = JSON.parse(await page.evaluate(() => window.localStorage.getItem('nursery-marker:bag-receipt:v1') || '{}'))
  assert(!(stored.manifests || []).some((m) => m.lines.some((l) => l.bagNo === 'B14')), '仅预览不得持久化 B14')
})
await step('核查 M22/B14：四层依据缺失，不能发料', async () => {
  await page.locator('[data-testid="readiness-batch"]').fill('M22')
  await page.locator('[data-testid="readiness-bag"]').fill('B14')
  await page.locator('[data-testid="readiness-check"]').click()
  await page.locator('[data-testid="readiness-blocked"]').waitFor({ state: 'visible' })
  const missing = await text(page.locator('[data-testid="readiness-missing"]'))
  assert(missing.includes('清册') || missing.includes('回执'), `B14 缺依据说明异常：${missing}`)
  await shot(page, '11-b14-preview-blocked')
})

console.log('\n[UI-9] 供苗记录模块待办 + 采种记录入口')
await step('/supplier 通用供苗记录工作台可见分袋待办行', async () => {
  await page.goto(`${ORIGIN}/supplier`, { waitUntil: 'networkidle' })
  const body = await text(page.locator('main'))
  assert(body.includes(`BAG-TODO-${receiptId}`), '供苗记录应含回执待办登记编号')
  assert(body.includes(`BAG-RECOUNT-${taskId}`), '供苗记录应含 B12 复点待办登记编号')
  assert(body.includes('分袋收种'), '供苗待办应标注分袋收种')
  await shot(page, '12-supplier-todos')
})
await step('/seed 采种记录页有分袋收种入口且可跳转', async () => {
  await page.goto(`${ORIGIN}/seed`, { waitUntil: 'networkidle' })
  const banner = page.locator('[data-testid="seed-bag-receipt-entry"]')
  await banner.waitFor({ state: 'visible' })
  await banner.click()
  await page.waitForURL('**/bag-receipt/import')
  assert(page.url().includes('/bag-receipt/import'), '入口应跳转到文件点收')
})

console.log('\n[UI-10] 全新上下文：门岗与供苗两页「同时首次提交」竞争')
{
  const raceContext = await browser.newContext({ viewport: { width: 1440, height: 960 }, locale: 'zh-CN' })
  const setup = await newMainPage(raceContext)
  await setup.goto(`${ORIGIN}/bag-receipt/import`, { waitUntil: 'networkidle' })
  await setup.locator('[data-testid="load-sample-manifest"]').click()
  await setup.locator('[data-testid="manifest-preview"]').waitFor({ state: 'visible' })
  await setup.locator('[data-testid="confirm-import-manifest"]').click()
  await setup.locator('[data-testid="import-result"]').waitFor({ state: 'visible' })
  await setup.goto(`${ORIGIN}/bag-receipt/location`, { waitUntil: 'networkidle' })
  await setup.locator('[data-testid="scan-demo-fill"]').click()
  await setup.locator('[data-testid="scan-submit"]').click()
  await setup.locator('[data-testid="placement-saved-panel"]').waitFor({ state: 'visible' })

  const g = await newMainPage(raceContext)
  const s = await newMainPage(raceContext)
  await g.goto(`${ORIGIN}/bag-receipt/gate`, { waitUntil: 'networkidle' })
  await s.goto(`${ORIGIN}/bag-receipt/supply`, { waitUntil: 'networkidle' })
  await g.locator('[data-testid="gate-writeoff-B13"]').waitFor({ state: 'visible' })
  await s.locator('[data-testid="supply-writeoff-B13"]').waitFor({ state: 'visible' })
  await Promise.all([
    g.locator('[data-testid="gate-writeoff-B13"]').click(),
    s.locator('[data-testid="supply-writeoff-B13"]').click(),
  ])
  const gNotice = await waitForNotice(g.locator('[data-testid="gate-writeoff-result-B13"]'), /已凭独立入位事实核销|重复提交|已核销/, 25000)
  const sNotice = await waitForNotice(s.locator('[data-testid="supply-writeoff-result-B13"]'), /已凭独立入位事实核销|重复提交|已核销/, 25000)
  const gClass = await g.locator('[data-testid="gate-writeoff-result-B13"]').getAttribute('class')
  const sClass = await s.locator('[data-testid="supply-writeoff-result-B13"]').getAttribute('class')
  const toneOf = (c) => (c.includes('success') ? 'success' : c.includes('warning') ? 'duplicate' : c.includes('error') ? 'error' : 'other')
  const tones = [toneOf(gClass || ''), toneOf(sClass || '')].sort()
  console.log('    race notices:', gNotice.slice(0, 40), '||', sNotice.slice(0, 40))
  await step('并发首提：恰好一个 success、一个 duplicate，库存仅 +18', async () => {
    assert(tones.length === 2 && tones.includes('success') && tones.includes('duplicate'), `竞争结果色调异常：${JSON.stringify(tones)}`)
    const persisted = await s.evaluate(() => JSON.parse(localStorage.getItem('nursery-marker:bag-receipt:v1') || '{}'))
    assert((persisted.stockMovements || []).filter((m) => m.bagNo === 'B13').length === 1, '持久化流水应仅 1 条 B13')
    assert((persisted.writeoffs || []).filter((w) => w.bagNo === 'B13' && w.outcome === 'confirmed').length === 1, '应仅 1 笔 confirmed 核销')
    assert((persisted.writeoffs || []).filter((w) => w.bagNo === 'B13' && w.outcome === 'duplicate').length === 1, '应留 1 笔 duplicate 留痕')
    await waitForText(s.locator('[data-testid="stock-qty-B13"]'), '18')
    assert(await s.locator('[data-testid^="stock-movement-MV-"]').count() === 1, '竞争后流水应仅 1 条')
  })
  await shot(s, '13-race-concurrent')
  await raceContext.close()
}

console.log('\n[UI-11] 浏览器运行时错误检查')
await step('主流程无未捕获 pageerror', async () => {
  const real = pageErrors.filter((e) => !e.includes('ResizeObserver'))
  assert(real.length === 0, `pageerror: ${real.join(' | ')}`)
})
await step('无关键 console error（忽略 favicon / ResizeObserver 噪声）', async () => {
  const real = consoleErrors.filter((e) => !/favicon|ResizeObserver|Failed to load resource.*favicon/i.test(e))
  assert(real.length === 0, `console errors: ${real.slice(0, 5).join(' | ')}`)
})

await context.close()
await browser.close()

console.log(`\n${failures.length === 0 ? `🎉 浏览器 E2E 全部通过：${passes.length} 个步骤` : `❌ ${failures.length} 个步骤失败 / ${passes.length} 通过`}`)
if (failures.length) {
  for (const f of failures) console.error(`- ${f.name}: ${f.error.message}`)
  process.exit(1)
}
