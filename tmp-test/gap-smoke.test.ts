/**
 * 缺段补证端到端冒烟测试（纯服务层，不依赖浏览器）。
 * 运行：tsc 编译到 dist 后，用 node --test 执行。
 *
 * 覆盖题面全部验收点：
 * 1. C3 仅有 10:00、11:30 时，欠证单指向 10:30、11:00 两格。
 * 2. 增加 10:30 读数后只解除第一格，仍不能通过整箱核验。
 * 3. 同一时段两份补录（4°C 原记录仪 / 8°C 现场补测册，注明时钟校过），
 *    只解除 10:30 缺测；两读数冲突但都可追来源、供负责人复核。
 * 4. 暂存申请回执写库位是否可用 + 另一条来源待核原因。
 * 5. 库位全部占用时回执转为「先挂异常核对」。
 * 6. 最终接收在 11:00 未补齐时拒绝；实际补齐 11:00 后在原保存复核单办成，可查两条来源。
 * 7. 补录结果回写箱次复核清单与环境条件模块。
 */
import assert from 'node:assert/strict'
import { describe, it, beforeEach } from 'node:test'

import { resetGapState } from '@/data/gap-store'
import {
  finalizeReview,
  getGapState,
  reviewReading,
  reviewTicket,
  submitHoldRequest,
  supplementReading,
  toggleLocation,
  verifyBoxRun,
} from '@/api/gap-service'
import { buildCells, missingSlotsOf } from '@/domain/gap-review/rules'
import { _peekEnvCond, _resetAllTables } from '@/data/local-store'

function freshState() {
  const state = resetGapState()
  return state
}

/** 断言动作成功并收窄返回类型（成功分支一定带 receipt/hold）。 */
function assertOk<T extends { ok: boolean; message: string }>(r: T): asserts r is T & { ok: true } {
  assert.equal(r.ok, true, r.message)
}

describe('缺段补证流程', () => {
  beforeEach(() => {
    _resetAllTables()
    freshState()
  })

  it('场景1：C3 仅 10:00、11:30，核验失败且欠证单精确指向 10:30、11:00 两格', () => {
    const state = getGapState()
    const run = state.boxRuns.find((r) => r.boxNo === 'C3')!
    assert.deepEqual(missingSlotsOf(state, run), ['10:30', '11:00'])

    const result = verifyBoxRun('C3')
    assert.equal(result.ok, false)
    assert.deepEqual(result.missingSlots, ['10:30', '11:00'])
    assert.ok(result.reasons[0].includes('10:30、11:00'), '失败原因须先说明缺段：' + result.reasons.join('；'))

    const after = getGapState()
    assert.equal(after.tickets.length, 1, '核验失败自动开缺段补证单')
    const ticket = after.tickets[0]
    assert.equal(ticket.status, '待复核')
    assert.deepEqual(ticket.missingSlots, ['10:30', '11:00'], '缺段按箱号与实际时段列出')
    assert.ok(ticket.reason.includes('未知读数不得当作正常'))
  })

  it('场景2：补 10:30 后只解除第一格，整箱仍不能通过', () => {
    verifyBoxRun('C3')
    const ticketNo = getGapState().tickets[0].ticketNo

    const r = supplementReading({
      boxNo: 'C3',
      slot: '10:30',
      temperature: '4',
      source: '原记录仪',
      sourceNote: '迟到读数，原记录仪导出',
      recorder: '保管员',
      ticketNo,
    })
    assert.equal(r.ok, true)

    const state = getGapState()
    const run = state.boxRuns.find((x) => x.boxNo === 'C3')!
    assert.deepEqual(missingSlotsOf(state, run), ['11:00'], '只有 11:00 仍欠证')
    const cells = buildCells(state, run)
    const cell1030 = cells.find((c) => c.slot === '10:30')!
    assert.equal(cell1030.state, '已补齐')

    const ticket = state.tickets.find((t) => t.ticketNo === ticketNo)!
    assert.deepEqual(ticket.missingSlots, ['11:00'], '补录结果回写箱次复核清单')

    const result = verifyBoxRun('C3')
    assert.equal(result.ok, false, '11:00 未补齐，整箱核验不通过')
    assert.deepEqual(result.missingSlots, ['11:00'])
  })

  it('场景3：同一 10:30 两份补录（4°C/8°C 冲突）只记一次时段补齐，两条来源均可追溯复核', () => {
    verifyBoxRun('C3')
    const ticketNo = getGapState().tickets[0].ticketNo

    const r1 = supplementReading({
      boxNo: 'C3', slot: '10:30', temperature: '4',
      source: '原记录仪', sourceNote: '原记录仪迟到读数', recorder: '保管员', ticketNo,
    })
    assert.equal(r1.ok, true)

    const r2 = supplementReading({
      boxNo: 'C3', slot: '10:30', temperature: '8',
      source: '现场补测册', sourceNote: '替换电池前后时钟校过', recorder: '保管员', ticketNo,
    })
    assert.equal(r2.ok, true)
    assert.ok(r2.message.includes('只记一次补齐'), r2.message)

    const state = getGapState()
    const run = state.boxRuns.find((x) => x.boxNo === 'C3')!
    const cell = buildCells(state, run).find((c) => c.slot === '10:30')!
    assert.equal(cell.readings.length, 2, '两条读数都留痕')
    assert.equal(cell.conflict, true, '4°C 与 8°C 冲突被识别')
    assert.equal(cell.state, '已补齐', '冲突不阻断时段补齐，只解除一次 10:30 缺测')
    const sources = cell.readings.map((x) => x.source)
    assert.deepEqual(sources.sort(), ['原记录仪', '现场补测册'])
    assert.ok(cell.readings.some((x) => x.sourceNote.includes('替换电池前后时钟校过')))
    assert.ok(cell.readings.every((x) => !x.reviewed), '两条来源都待负责人复核')

    // 负责人可分别复核两条来源
    const ids = cell.readings.map((x) => x.id)
    assert.equal(reviewReading(ids[0], true, '').ok, true)
    assert.equal(reviewReading(ids[1], true, '时钟校过，认可').ok, true)
    assert.ok(getGapState().readings.find((x) => x.id === ids[1])!.reviewed)

    // 即使 10:30 两条读数都复核通过，11:00 仍欠证，补证单不得提前置为已复核
    const ticketAfterReview = getGapState().tickets.find((t) => t.ticketNo === ticketNo)!
    assert.notEqual(ticketAfterReview.status, '已复核', '仍有欠格时补证单保持待复核')
    assert.deepEqual(ticketAfterReview.missingSlots, ['11:00'])

    // 同时段重复提交不改变欠证格解除数量：仍只剩 11:00
    assert.deepEqual(missingSlotsOf(getGapState(), run), ['11:00'])
  })

  it('场景4：暂存回执写库位可用与另一条来源待核原因（先按原仪器 4°C 暂存）', () => {
    verifyBoxRun('C3')
    const ticketNo = getGapState().tickets[0].ticketNo
    // 造出同格冲突、且有待核读数
    supplementReading({ boxNo: 'C3', slot: '10:30', temperature: '4', source: '原记录仪', sourceNote: '迟到', recorder: '保管员', ticketNo })
    supplementReading({ boxNo: 'C3', slot: '10:30', temperature: '8', source: '现场补测册', sourceNote: '替换电池前后时钟校过', recorder: '保管员', ticketNo })

    const res = submitHoldRequest('C3', '保管员', '10:30 读数迟到且双来源待核')
    assertOk(res)
    assert.equal(res.receipt.locationAvailable, true)
    assert.equal(res.receipt.disposition, '先按原仪器4°C暂存')
    assert.ok(res.receipt.locationNo.startsWith('LOC-4C'))
    assert.ok(res.receipt.receiptNote.includes('库位 LOC-4C-01 可用'))
    assert.ok(res.receipt.receiptNote.includes('另一条来源待核'), res.receipt.receiptNote)
    assert.ok(res.receipt.receiptNote.includes('10:30'))
    assert.ok(res.receipt.receiptNote.includes('最终接收仍须实际补齐'))
  })

  it('场景5：4°C 库位全部占用时，回执转为先挂异常核对', () => {
    toggleLocation('LOC-4C-01') // 占用唯一空闲库位
    const res = submitHoldRequest('C3', '保管员', '库位紧张')
    assertOk(res)
    assert.equal(res.receipt.locationAvailable, false)
    assert.equal(res.receipt.disposition, '先挂异常核对')
    assert.ok(res.receipt.receiptNote.includes('库位不可用'))
  })

  it('场景6：11:00 未补齐禁止最终接收；实际补齐后原复核单办成且两条来源可查', () => {
    verifyBoxRun('C3')
    const ticketNo = getGapState().tickets[0].ticketNo
    supplementReading({ boxNo: 'C3', slot: '10:30', temperature: '4', source: '原记录仪', sourceNote: '迟到读数', recorder: '保管员', ticketNo })
    supplementReading({ boxNo: 'C3', slot: '10:30', temperature: '8', source: '现场补测册', sourceNote: '替换电池前后时钟校过', recorder: '保管员', ticketNo })

    // 11:00 仍缺：拒绝办成
    const blocked = finalizeReview('PRES-C3-001')
    assert.equal(blocked.ok, false)
    assert.ok(blocked.message.includes('11:00'), blocked.message)
    assert.equal(getGapState().reviews[0].status, '待补齐')

    // 实际补齐 11:00
    const supp11 = supplementReading({
      boxNo: 'C3', slot: '11:00', temperature: '4',
      source: '原记录仪', sourceNote: '补传', recorder: '保管员', ticketNo,
    })
    assert.equal(supp11.ok, true)

    // 整箱核验通过，补证单可复核关闭
    const verified = verifyBoxRun('C3')
    assert.equal(verified.ok, true, '全部时段实际补齐后整箱核验通过')
    assert.deepEqual(verified.missingSlots, [])
    const ticketReview = reviewTicket(ticketNo, true, '来源核清')
    assert.equal(ticketReview.ok, true)
    assert.equal(getGapState().tickets.find((t) => t.ticketNo === ticketNo)!.status, '已复核')

    // 原保存复核单办成
    const done = finalizeReview('PRES-C3-001')
    assert.equal(done.ok, true, done.message)
    const review = getGapState().reviews.find((r) => r.reviewNo === 'PRES-C3-001')!
    assert.equal(review.status, '办成')
    assert.ok(review.finalizedAt.length > 0)
    const joined = review.sourceTrace.join('\n')
    assert.ok(joined.includes('原记录仪'), '可查原记录仪来源')
    assert.ok(joined.includes('现场补测册'), '可查现场补测册来源')
    assert.ok(joined.includes('替换电池前后时钟校过'))
    // 四个时段都在来源链里，含 11:00
    for (const slot of ['10:00', '10:30', '11:00', '11:30']) {
      assert.ok(joined.includes(slot), `来源链缺少时段 ${slot}`)
    }
  })

  it('场景7：补录回写环境条件模块，复核状态双向同步', () => {
    verifyBoxRun('C3')
    const ticketNo = getGapState().tickets[0].ticketNo
    supplementReading({ boxNo: 'C3', slot: '10:30', temperature: '4', source: '原记录仪', sourceNote: '迟到', recorder: '保管员', ticketNo })

    const envRows = _peekEnvCond()
    assert.equal(envRows.length, 1, '补录产生一条环境条件回写记录')
    const row = envRows[0]
    assert.ok(String(row['记录时间']).includes('10:30'))
    assert.equal(row['温度读数'], '4')
    assert.ok(String(row['附注']).includes('原记录仪'))
    assert.ok(String(row['附注']).includes(ticketNo))
    assert.equal(row.status, '待确认')

    const readingId = getGapState().readings.find((r) => r.slot === '10:30')!.id
    reviewReading(readingId, true, '')
    assert.equal(_peekEnvCond()[0].status, '已确认', '复核通过后回写记录同步为已确认')
  })

  it('规则校验：未知/非数字读数不得录入；非留证时段拒绝', () => {
    verifyBoxRun('C3')
    const ticketNo = getGapState().tickets[0].ticketNo
    const bad = supplementReading({ boxNo: 'C3', slot: '10:30', temperature: '', source: '原记录仪', sourceNote: '', recorder: '保管员', ticketNo })
    assert.equal(bad.ok, false)
    assert.ok(bad.message.includes('未知读数不得当作正常'))

    const wrongSlot = supplementReading({ boxNo: 'C3', slot: '09:30', temperature: '4', source: '原记录仪', sourceNote: '', recorder: '保管员', ticketNo })
    assert.equal(wrongSlot.ok, false)
  })

  it('重试原箱次：驳回补证单后重试，欠证时段按当前实际读数重新判定', () => {
    verifyBoxRun('C3')
    const ticketNo = getGapState().tickets[0].ticketNo
    supplementReading({ boxNo: 'C3', slot: '10:30', temperature: '4', source: '原记录仪', sourceNote: '迟到', recorder: '保管员', ticketNo })

    const reject = reviewTicket(ticketNo, false, '来源不足，驳回')
    assert.equal(reject.ok, true)
    assert.equal(getGapState().tickets[0].status, '已驳回')

    // 重试原箱次：10:30 已实际补齐仍生效，欠证只剩 11:00
    const retry = verifyBoxRun('C3')
    assert.deepEqual(retry.missingSlots, ['11:00'])
  })
})
