# 苗木标记本

育苗技术员在田间离线标记苗木生长、虫害观测和土壤样本，回到网络后核对本机留存记录。

界面使用 Vue 3 + Vite + TypeScript。业务数据由
`frontend/src/data/` 下的本地数据层提供：首次打开用示例数据播种，之后的登记、筛选与状态流转
结果都持久化在浏览器 `localStorage` 里，刷新或重开浏览器都还在。dev server 已关掉自动打开页面，
启动后按终端打印的地址手工打开。

## 目录结构

```text
.
├── frontend/                 Vue 3 + Vite + TypeScript 前端（唯一运行单元）
│   ├── src/views/WorkbenchView.vue|tsx  全部模块共享工作台
│   ├── src/views/bag-receipt/          分袋收种五个页面 + 回执袋卡片
│   ├── src/bag-receipt/                 分袋收种领域模型 / CSV 解析 / 引擎 / 跨页锁 / 供苗待办同步
│   ├── src/domain/           每个模块独立数据计算与状态逻辑
│   ├── src/api/local-service.ts   本地数据服务：列表、筛选、动作流转、导出
│   ├── src/data/             模块元数据 / 示例数据 / localStorage 持久化
│   ├── public/fixtures/      M22 分袋清册等验收 CSV
│   └── vite.config.ts        dev server 配置（open: false，无 /api 代理）
├── scripts/                  场景验收：verify-bag-receipt.ts（领域 34 断言）、e2e-bag-receipt.mjs（浏览器 21 步）
├── .gitignore
└── docker-compose.yml
```

## 启动

```bash
cd frontend
npm ci
npm run dev
```

前端默认监听 `http://127.0.0.1:5173/`，dev server 不会自动打开浏览器，需要自己访问。

生产构建：

```bash
cd frontend
npm run build
```

## 业务模块

| 模块 | 目录 | 业务对象 | 主要字段 |
| --- | --- | --- | --- |
| 样地登记 | `plot` | 样地 | 样地编号、地理位置、面积亩数 |
| 苗木标记 | `seedling` | 苗木 | 苗木编号、树种名称、种植日期 |
| 生长记录 | `growth` | 生长记录 | 记录日期、株高变化、胸径变化 |
| 虫害观测 | `pest` | 虫害观测 | 观测日期、虫害种类、危害等级 |
| 土壤样本 | `soil` | 土壤样本 | 采样日期、采样深度、酸碱度pH |
| 现场拍照 | `photo` | 现场拍照 | 拍摄日期、拍摄对象、照片描述 |
| 浇水日志 | `water` | 浇水日志 | 浇水日期、浇水量升、浇水方式 |
| 施肥记录 | `fertilizer` | 施肥记录 | 施肥日期、肥料种类、施用量克 |
| 移栽记录 | `transplant` | 移栽记录 | 移栽日期、移出样地、移入样地 |
| 死亡报告 | `death` | 死亡报告 | 死亡日期、死亡原因、处置方式 |
| 树种目录 | `species` | 树种 | 树种名称、科属分类、适宜土壤 |
| 供苗记录 | `supplier` | 供苗记录 | 供应商名称、供苗批次、供苗数量 |
| 苗圃分区 | `zone` | 苗圃分区 | 分区编号、分区面积、灌溉方式 |
| 气候记录 | `climate` | 气候记录 | 记录日期、最高温度、最低温度 |
| 修剪记录 | `pruning` | 修剪记录 | 修剪日期、修剪类型、修剪强度 |
| 支撑桩 | `stake` | 支撑桩 | 桩体编号、安装日期、桩体材质 |
| 覆根记录 | `mulch` | 覆根记录 | 覆根日期、覆盖材料、覆盖厚度 |
| 根系检查 | `root` | 根系检查 | 检查日期、根系深度、须根密度 |
| 冠幅测量 | `canopy` | 冠幅测量 | 测量日期、东西冠幅、南北冠幅 |
| 采种记录 | `seed` | 采种记录 | 采集日期、母树编号、种子数量 |

## 分袋收种（文件导入 → 入圃点收回执 → 库位入位 → 核销发料）

采种记录下的专项延伸模块，入口在左侧导航「分袋收种」（`/bag-receipt`），
采种记录工作台顶部也有入口横幅。它把「分袋收种文件导入」拆成五个互相核对的页面：

| 路由 | 页面 | 职责 |
| --- | --- | --- |
| `/bag-receipt/import` | 手机文件点收 | 选择 / 拖入分袋清册（CSV / JSON / TXT），先预览再导入，出具**入圃点收回执**；支持「仅预览不导入」 |
| `/bag-receipt/receipts`、`/bag-receipt/receipts/:id` | 入圃点收回执 | 逐袋列清文件点收数量、全部原数量证据与经手来源；登记另一人手录数量；领取复点入口；从回执接续入位核销 |
| `/bag-receipt/location` | 库位扫描 | 收苗员扫描袋号 + 库位标识，生成带原库位 / 经手人 / 发生时间的**独立入位事实**并保存在设备；退出页面或会话被系统回收都不丢事实 |
| `/bag-receipt/gate` | 门岗核对 | 凭原回执核对任一袋的点收数量、来源与入位事实，并可提交门岗渠道入位核销 |
| `/bag-receipt/supply` | 供苗库存 | 文件点收待办、B12 差额复点领取 / 查原两笔 / 提交复点、可发库存表、入账流水、供苗渠道核销、发料依据核查 |

### 业务不变量（由 `frontend/src/bag-receipt/engine.ts` 统一保证）

1. 清册文件数量只证明**预报 / 文件点收**；同一清册按内容哈希幂等导入，另一页重导只留痕、复用原回执，不重复生成来源、不补造入位依据。
2. 每笔数量（清册 32、另一人手录 30、复点结果）都是**只追加**的 `CountRecord`，带数量、来源说明、经手人、时间；B12 的 32 / 30 在复点前并列保留，不合并成两份库存，争议数量不计入可发。
3. 可发库存只来自「库位独立入位事实 + 入位核销」的 `StockMovement`；核销以入位事实号为幂等键，**一袋只入账一次**。回执 / 门岗 / 供苗 / 库位四个渠道重复或并发提交，只有第一次生效，其余登记为 `duplicate` 留痕，原库位、经手人、发生时间与点收来源永不改写。
4. 所有领域写操作在浏览器内走 Web Locks 跨页互斥（`withBagLock`），多个标签页同时提交同一袋也只会有一笔确认、一笔重复拦截。
5. 文件点收结果与复点任务按登记编号（`BAG-TODO-<回执号>`、`BAG-RECOUNT-<任务号>`）幂等同步进通用「供苗记录」模块（localStorage 键 `nursery-marker:entries`），在 `/supplier` 工作台与运营概览可见。
6. 分袋领域数据单独持久化在 `nursery-marker:bag-receipt:v1`；总览页「重置演示数据」可清空。

规范场景内置在 `frontend/public/fixtures/`：`m22-分袋清册.csv`（M22 / B12 = 32、B13 = 18）
与 `m22-b14-仅预览.csv`（B14 = 12，用于只预览未入位的反例）；文件点收页也有「载入示例」按钮走同一解析管线。

### 验收脚本

```bash
# 领域层场景验收：按规定顺序走完整条链并断言 34 项不变量（仅需 frontend 的 esbuild）
make verify-bags        # 等价于 bash scripts/run-verify.sh

# 真实浏览器 E2E（21 步，驱动真实 UI：文件选择、路由、双标签并发核销、截图）
cd frontend && npm run dev &   # 先起 dev server
make e2e-bags                  # 等价于 bash scripts/run-e2e.sh
```

E2E 使用独立工具目录 `/workspace/.e2e-tools` 中的 Playwright；在缺少 Chromium 系统库的
ARM64 容器里，`scripts/run-e2e.sh` 会注入本地解包的库与 headless shell 路径。
截图输出到 `scripts/.e2e-shots/`。

## 约定

- 所有模块共享 `frontend/src/views/WorkbenchView.vue|tsx`，读写统一走
  `frontend/src/api/local-service.ts`。
- 字段、状态、动作与流转目标集中在 `frontend/src/data/modules.ts`；示例数据在
  `frontend/src/data/seed.ts`。
- 状态流转由 `local-service.ts` 统一落盘，模块级字段校验和动作规则在
  `frontend/src/domain/<模块>.ts`，共享页面不写业务判断。
- 想回到初始数据：清掉浏览器里 `nursery-marker:entries` 这一项，或调用 `resetModule(模块)`。
