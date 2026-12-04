// 真实模块集成校验：用内存 localStorage 垫片跑通「缺段补证 -> 双存储键持久化 -> 环境条件回写」。
// 与单元测试不同，这里不替换 @/data/local-store，验证浏览器真实落盘路径。
class MemLocalStorage {
  constructor() { this.map = new Map() }
  getItem(k) { return this.map.has(k) ? this.map.get(k) : null }
  setItem(k, v) { this.map.set(k, String(v)) }
  removeItem(k) { this.map.delete(k) }
  clear() { this.map.clear() }
  has(k) { return this.map.has(k) }
}
const mem = new MemLocalStorage()
globalThis.window = { localStorage: mem }

const storage = await import('@/data/gap-store')
const service = await import('@/api/gap-service')
const localStore = await import('@/data/local-store')
const assert = await import('node:assert/strict')

// 初始现场
let s = storage.gapState()
assert.equal(s.boxRuns[0].boxNo, 'C3')
assert.equal(s.readings.length, 2, '种子仅 10:00、11:30 两条')
assert.ok(mem.has('field-sampler:gap-review'), '缺段补证状态写入独立存储键')

// 核验失败 -> 开单
const v1 = service.verifyBoxRun('C3')
assert.deepEqual(v1.missingSlots, ['10:30', '11:00'])
const ticketNo = storage.gapState().tickets[0].ticketNo

// 双来源补 10:30（4°C 原记录仪 / 8°C 现场补测册）
service.supplementReading({ boxNo: 'C3', slot: '10:30', temperature: '4', source: '原记录仪', sourceNote: '迟到读数', recorder: '保管员', ticketNo })
service.supplementReading({ boxNo: 'C3', slot: '10:30', temperature: '8', source: '现场补测册', sourceNote: '替换电池前后时钟校过', recorder: '保管员', ticketNo })
// 实际补齐 11:00
service.supplementReading({ boxNo: 'C3', slot: '11:00', temperature: '4', source: '原记录仪', sourceNote: '补传', recorder: '保管员', ticketNo })

// 环境条件模块（field-sampler:entries）在原 3 条种子之外收到 3 条回写，id 接续不撞号
const envRows = localStore.listRows('env_cond')
const writeBacks = envRows.filter((r) => String(r['附注']).includes('缺段补证回写'))
assert.equal(writeBacks.length, 3, '回写环境条件模块条数')
const envIds = envRows.map((r) => Number(r.id))
assert.equal(new Set(envIds).size, envIds.length, '回写 id 不与既有环境条件记录撞号')
assert.ok(Math.max(...envIds) >= 4, '回写 id 接在种子最大 id 之后')
assert.ok(mem.has('field-sampler:entries'), '通用模块存储键存在')

// 模拟刷新：直接比对 localStorage 落盘内容与当前内存状态一致
const persisted = JSON.parse(mem.getItem('field-sampler:gap-review'))
assert.equal(persisted.readings.length, 5, '刷新后读数仍持久化（2 原始 + 3 补录）')
assert.equal(persisted.tickets[0].missingSlots.length, 0, '补齐后欠证格清空')
assert.deepEqual(JSON.parse(JSON.stringify(persisted)), JSON.parse(JSON.stringify(storage.gapState())))

// 办成
const fin = service.finalizeReview('PRES-C3-001')
assert.equal(fin.ok, true, fin.message)
const review = storage.gapState().reviews[0]
assert.equal(review.status, '办成')
assert.ok(review.sourceTrace.some((line) => line.includes('现场补测册') && line.includes('替换电池前后时钟校过')))

// 重置回种子
service.resetGapReview()
assert.equal(storage.gapState().readings.length, 2)

console.log('集成校验通过：独立键 field-sampler:gap-review 与通用键 field-sampler:entries 均正确落盘，回写 id 不撞号，重置正常。')
