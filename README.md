# 野外采样本

野外采样员离线记录采样点位和样品编号，封袋后拍照留证，回网后核对本机留存记录并同步提交。

界面使用 Vue 3 + Vite + TypeScript。业务数据由
`frontend/src/data/` 下的本地数据层提供：首次打开用示例数据播种，之后的登记、筛选与状态流转
结果都持久化在浏览器 `localStorage` 里，刷新或重开浏览器都还在。dev server 已关掉自动打开页面，
启动后按终端打印的地址手工打开。

## 目录结构

```text
.
├── frontend/                 Vue 3 + Vite + TypeScript 前端（唯一运行单元）
│   ├── src/views/WorkbenchView.vue|tsx  全部模块共享工作台
│   ├── src/domain/           每个模块独立数据计算与状态逻辑
│   ├── src/api/local-service.ts   本地数据服务：列表、筛选、动作流转、导出
│   ├── src/data/             模块元数据 / 示例数据 / localStorage 持久化
│   └── vite.config.ts        dev server 配置（open: false，无 /api 代理）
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
| 采样点位 | `location` | 采样点位 | 点位编号、经纬度值、海拔高度 |
| 样品登记 | `specimen` | 样品 | 样品编号、样品类型、采集深度 |
| 封袋记录 | `bag` | 封袋 | 封袋编号、含样品数、封袋时间 |
| 现场拍照 | `photo` | 照片 | 照片编号、拍摄时间、拍摄对象 |
| 路线记录 | `route` | 路线 | 路线编号、起点坐标、终点坐标 |
| 环境条件 | `env_cond` | 环境条件 | 记录时间、温度读数、湿度读数 |
| 地层描述 | `stratum` | 地层 | 描述编号、地层深度、岩性类型 |
| 工具管理 | `tool` | 工具 | 工具名称、规格型号、领用状态 |
| 污染防控 | `contamination` | 污染防控 | 防控编号、风险类型、防控措施 |
| 流转链条 | `chain` | 流转 | 流转编号、样品编号、交接人员 |
| 标签打印 | `label` | 标签 | 标签编号、标签格式、打印数量 |
| 保存条件 | `preserve` | 保存条件 | 条件编号、温度范围、湿度范围 |
| 缺段补证 | `gap_review`（专属页面，不走通用工作台） | 箱次/读数/补证单/暂存/复核单 | 箱号、时段、温度读数、来源、欠证格 |
| 出发清单 | `checklist` | 出发清单 | 清单编号、任务区域、装备项目 |
| 回网同步 | `sync` | 回网同步 | 同步批次、同步时间、同步条数 |
| 平行样品 | `duplicate` | 平行样 | 平行编号、原始样品、采样比例 |
| 盲样插入 | `blind` | 盲样 | 盲样编号、插入批次、插入位置 |
| 钻孔记录 | `borehole` | 钻孔 | 钻孔编号、开孔直径、终孔深度 |
| 水样采集 | `water_sample` | 水样 | 水样编号、采样深度、浊度值NTU |
| 气体检测 | `gas` | 气体检测 | 检测位置、气体类型、浓度读数 |
| 地质素描 | `geo_desc` | 地质素描 | 素描编号、素描对象、岩石类型 |

## 约定

- 所有模块共享 `frontend/src/views/WorkbenchView.vue|tsx`，读写统一走
  `frontend/src/api/local-service.ts`。
- 字段、状态、动作与流转目标集中在 `frontend/src/data/modules.ts`；示例数据在
  `frontend/src/data/seed.ts`。
- 状态流转由 `local-service.ts` 统一落盘，模块级字段校验和动作规则在
  `frontend/src/domain/<模块>.ts`，共享页面不写业务判断。
- 想回到初始数据：清掉浏览器里 `field-sampler:entries` 这一项，或调用 `resetModule(模块)`。

## 保存条件 · 缺段补证（专属流程）

保存条件允许 **2—6°C**，箱次按固定时段 `10:00 / 10:30 / 11:00 / 11:30` 逐格留证。
通用「保存条件」模块没有处理途中读数缺段的补证流程，因此新增独立的「缺段补证」页面
（导航入口 `/gap_review`，组件 `frontend/src/views/GapReviewView.vue`），不复用通用工作台。

### 规则（集中在 `frontend/src/domain/gap-review/`）

- **核验失败先说明原因**：整箱核验缺段即失败，按「箱号 + 实际时段」开缺段补证单，
  欠证单精确指向缺格（如箱 C3 仅有 10:00、11:30 时指向 10:30、11:00 两格）。
- **主管可复核、可重试原箱次**：重试复用同一个纯函数 `verifyBox`，按当前实际读数重新判定。
- **只有实际补齐的时段才从欠证解除**：补录回写箱次复核清单，未知/空白读数不得当作正常，
  非留证时段、非数字读数直接拒绝录入。
- **同时段重复提交只记一次时段补齐**：多条读数各自留痕；同格读数温度冲突（如 10:30 的
  4°C 原记录仪与 8°C 现场补测册）时标 `conflict`，两条来源都可分别追溯、供负责人复核，
  但该格只解除一次缺测。
- **暂存申请回执**：保管员就原箱次提交后，回执写明库位是否可用——有空闲 4°C 库位则
  「先按原仪器 4°C 暂存」，库位全占则「先挂异常核对」；同时把多来源冲突/未复核读数作为
  「另一条来源待核」原因写进回执，并提示最终接收仍须实际补齐 11:00。
- **最终接收门槛**：所有固定时段（含 11:00）都有区间内实际读数，才允许在原保存复核单上
  「办成」；办成单上可逐条查到全部来源（含「替换电池前后时钟校过」等来源说明）。
- **回写环境条件**：每条补录读数回写一条 `env_cond` 记录（附注带来源、箱号、补证单号），
  复核状态双向同步；回写 id 接环境条件表现有最大 id，避免撞号。

### 持久化

- 缺段补证状态独立存于 localStorage 键 `field-sampler:gap-review`
  （`frontend/src/data/gap-store.ts`），与通用模块的 `field-sampler:entries` 分开；
  回写的环境条件记录仍落在通用键里。页面顶部「重置缺段补证演示数据」可回到初始现场。

### 自动化校验（仓外目录 `tmp-test/`，不进应用构建）

- `tmp-test/gap-smoke.test.ts`：9 个服务层场景测试（缺格指向、逐格解除、双来源冲突、
  暂存回执两分支、11:00 门槛、回写同步、重试）。
- `tmp-test/integration-check.mjs`：用内存 localStorage 垫片验证两个存储键真实落盘与回写。
- 跑法：`cd tmp-test && ../frontend/node_modules/.bin/tsc -p tsconfig.smoke.json`
  后，单测 `GAP_LOCAL_STORE=stub node --loader ./alias-loader.mjs --test dist/tmp-test/gap-smoke.test.js`，
  集成 `node --loader ./alias-loader.mjs integration-check.mjs`。
