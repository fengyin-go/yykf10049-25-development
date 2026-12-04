import { listRows, saveRows } from '@/data/local-store'
import { gapState, resetGapState, saveGapState } from '@/data/gap-store'
import {
  canFinalizeReview,
  collectSourceTrace,
  decideHoldReceipt,
  describeReading,
  makeTicketNo,
  missingSlotsOf,
  nextHoldId,
  nextReadingId,
  slotAlreadyFilled,
  verifyBox,
} from '@/domain/gap-review/rules'
import type {
  GapActionResult,
  GapReviewState,
  HoldLocation,
  TemperatureReading,
  VerificationResult,
} from '@/domain/gap-review/types'
import type { EntryRow } from '@/data/types'

/** 补录一条读数的入参。 */
export interface SupplementInput {
  boxNo: string
  slot: string
  temperature: string
  source: TemperatureReading['source']
  sourceNote: string
  recorder: string
  ticketNo: string | null
}

function now(): string {
  return new Date().toISOString().replace('T', ' ').slice(0, 16)
}

/** 把补录读数回写到「环境条件」模块，来源、箱号、时段、复核状态都可查。 */
function writeBackToEnvCond(reading: TemperatureReading): number {
  const envRows = listRows('env_cond')
  // 回写 id 直接接在环境条件表现有最大 id 之后，避免与通用模块种子/既有记录撞号。
  const envId = Math.max(0, ...envRows.map((row) => Number(row.id) || 0)) + 1
  const row: EntryRow = {
    id: envId,
    status: reading.reviewed ? '已确认' : '待确认',
    pending: !reading.reviewed,
    abnormal: false,
    记录时间: `2026-12-04 ${reading.slot}`,
    温度读数: reading.temperature,
    湿度读数: '—',
    风速等级: '—',
    负责人: reading.recorder,
    附注: `箱号 ${reading.boxNo}｜来源：${reading.source}${reading.sourceNote ? `（${reading.sourceNote}）` : ''}｜缺段补证回写${reading.ticketNo ? `｜补证单 ${reading.ticketNo}` : ''}`,
  }
  saveRows('env_cond', [...envRows, row])
  return envId
}

/** 读数复核状态变化时，同步更新回写到环境条件模块的记录状态。 */
function syncEnvCondReview(reading: TemperatureReading): void {
  if (reading.envCondId === null) return
  const envRows = listRows('env_cond')
  const idx = envRows.findIndex((row) => Number(row.id) === reading.envCondId)
  if (idx < 0) return
  envRows[idx] = {
    ...envRows[idx],
    status: reading.reviewed ? '已确认' : '待确认',
    pending: !reading.reviewed,
  }
  saveRows('env_cond', envRows)
}

/** 整箱核验：失败时说明原因，并按箱号与实际时段生成/更新缺段补证单。 */
export function verifyBoxRun(boxNo: string): VerificationResult {
  const state = gapState()
  const result = verifyBox(state, boxNo, now())
  state.lastVerification = { ...state.lastVerification, [boxNo]: result }

  if (!result.ok && result.missingSlots.length > 0) {
    const run = state.boxRuns.find((item) => item.boxNo === boxNo)!
    const openIndex = state.tickets.findIndex(
      (t) => t.boxNo === boxNo && t.status !== '已复核',
    )
    if (openIndex >= 0) {
      // 重试原箱次：刷新原补证单的欠证时段（已实际补齐的时段不再列出）。
      const stillMissing = missingSlotsOf(state, run)
      state.tickets[openIndex] = {
        ...state.tickets[openIndex],
        missingSlots: stillMissing,
        reason: result.reasons.join('；'),
      }
    } else {
      const ticketNo = makeTicketNo(state.tickets.length)
      state.tickets = [
        ...state.tickets,
        {
          ticketNo,
          boxNo,
          missingSlots: [...result.missingSlots],
          reason: result.reasons.join('；'),
          status: '待复核',
          reviewNote: '',
          createdAt: now(),
          reviewedAt: '',
        },
      ]
    }
  }
  saveGapState(state)
  return result
}

/**
 * 提交补录读数。
 * 同一时段重复提交的测量只记一次时段补齐：读数各自留痕（冲突可分别追来源），
 * 但不会重复解除该时段欠证。
 */
export function supplementReading(input: SupplementInput): GapActionResult {
  const state = gapState()
  const run = state.boxRuns.find((item) => item.boxNo === input.boxNo)
  if (!run) return { ok: false, message: `没有找到箱次 ${input.boxNo}` }
  if (!run.slots.includes(input.slot)) {
    return { ok: false, message: `时段 ${input.slot} 不在箱次 ${input.boxNo} 的留证时段内` }
  }
  const rawTemp = input.temperature?.trim() ?? ''
  const temp = Number(rawTemp)
  if (!rawTemp || !Number.isFinite(temp)) {
    return { ok: false, message: '温度读数必须是有效数字，空白/未知读数不得当作正常' }
  }
  if (input.ticketNo) {
    const ticket = state.tickets.find((t) => t.ticketNo === input.ticketNo)
    if (!ticket) return { ok: false, message: `没有找到补证单 ${input.ticketNo}` }
    if (ticket.status === '已驳回') return { ok: false, message: '补证单已驳回，不能继续补录' }
  }
  const repeated = slotAlreadyFilled(state, input.boxNo, input.slot)
  const reading: TemperatureReading = {
    id: nextReadingId(state),
    boxNo: input.boxNo,
    slot: input.slot,
    temperature: String(temp),
    source: input.source,
    sourceNote: input.sourceNote.trim(),
    recorder: input.recorder.trim() || '保管员',
    arrivedAt: now(),
    reviewed: false,
    envCondId: null,
    ticketNo: input.ticketNo,
  }
  reading.envCondId = writeBackToEnvCond(reading)
  state.readings = [...state.readings, reading]

  // 回写箱次复核清单：刷新关联补证单的欠证时段，只解除实际补齐的格。
  state.tickets = state.tickets.map((ticket) => {
    if (ticket.boxNo !== input.boxNo || ticket.status === '已复核') return ticket
    const stillMissing = missingSlotsOf(state, run)
    return { ...ticket, missingSlots: stillMissing }
  })
  saveGapState(state)

  return {
    ok: true,
    message: repeated
      ? `时段 ${input.slot} 已有读数，本次补录按独立来源留痕（冲突可分别追溯），该时段只记一次补齐，不重复解除欠证：${describeReading(reading)}`
      : `已补录并回写箱次复核清单：${describeReading(reading)}`,
  }
}

/** 主管复核读数（两条来源都可供负责人复核）。 */
export function reviewReading(readingId: number, pass: boolean, note: string): GapActionResult {
  const state = gapState()
  const idx = state.readings.findIndex((r) => r.id === readingId)
  if (idx < 0) return { ok: false, message: `没有找到读数 #${readingId}` }
  const reading = { ...state.readings[idx], reviewed: pass }
  state.readings[idx] = reading
  syncEnvCondReview(reading)

  // 同补证单下的读数全部复核后，仅当欠证时段已全部实际补齐才把单子推进到已复核；
  // 仍有欠格（如 11:00 未补）时保持待复核——只有实际补齐才能从欠证中解除。
  if (reading.ticketNo) {
    const linked = state.readings.filter((r) => r.ticketNo === reading.ticketNo)
    const ticketRun = state.boxRuns.find((item) => item.boxNo === reading.boxNo)
    const stillMissing = ticketRun ? missingSlotsOf(state, ticketRun) : []
    state.tickets = state.tickets.map((ticket) => {
      if (ticket.ticketNo !== reading.ticketNo) return ticket
      if (!pass) {
        return { ...ticket, status: '已驳回', reviewNote: note || '读数复核未通过', reviewedAt: now() }
      }
      const allReviewed = linked.every((r) => r.reviewed)
      if (allReviewed && stillMissing.length === 0) {
        return { ...ticket, status: '已复核', missingSlots: [], reviewNote: note || '来源已核，同意补证', reviewedAt: now() }
      }
      return {
        ...ticket,
        missingSlots: stillMissing.length ? stillMissing : ticket.missingSlots,
        reviewNote: note || (stillMissing.length ? `读数已复核，仍欠 ${stillMissing.join('、')}` : ticket.reviewNote),
      }
    })
  }
  saveGapState(state)
  return { ok: true, message: `读数 #${readingId} 复核${pass ? '通过' : '未通过'}，环境条件回写记录已同步` }
}

/** 主管复核补证单。 */
export function reviewTicket(ticketNo: string, pass: boolean, note: string): GapActionResult {
  const state = gapState()
  const idx = state.tickets.findIndex((t) => t.ticketNo === ticketNo)
  if (idx < 0) return { ok: false, message: `没有找到补证单 ${ticketNo}` }
  const run = state.boxRuns.find((item) => item.boxNo === state.tickets[idx].boxNo)
  if (!run) return { ok: false, message: '关联箱次不存在' }
  if (!pass) {
    state.tickets[idx] = {
      ...state.tickets[idx],
      status: '已驳回',
      reviewNote: note || '补证驳回',
      reviewedAt: now(),
    }
    saveGapState(state)
    return { ok: true, message: `补证单 ${ticketNo} 已驳回，可在说明原因后重新提交并重试原箱次` }
  }
  const stillMissing = missingSlotsOf(state, run)
  state.tickets[idx] = {
    ...state.tickets[idx],
    missingSlots: stillMissing,
    status: stillMissing.length === 0 ? '已复核' : '待复核',
    reviewNote: note || (stillMissing.length ? `仍欠 ${stillMissing.join('、')}` : '来源已核，同意补证'),
    reviewedAt: stillMissing.length === 0 ? now() : '',
  }
  saveGapState(state)
  return {
    ok: true,
    message:
      stillMissing.length === 0
        ? `补证单 ${ticketNo} 复核通过，欠证已全部实际补齐`
        : `补证单 ${ticketNo} 已复核部分读数，仍欠时段：${stillMissing.join('、')}，整箱核验尚不能通过`,
  }
}

/** 保管员就原箱次提交暂存申请，回执写明库位可用性与另一条来源待核原因。 */
export function submitHoldRequest(boxNo: string, applicant: string, reason: string) {
  const state = gapState()
  if (!state.boxRuns.some((run) => run.boxNo === boxNo)) {
    return { ok: false as const, message: `没有找到箱次 ${boxNo}` }
  }
  const receipt = decideHoldReceipt(state, boxNo)
  const hold = {
    id: nextHoldId(state),
    boxNo,
    applicant: applicant.trim() || '保管员',
    reason: reason.trim() || '途中读数缺段，申请暂存待补证',
    createdAt: now(),
    disposition: receipt.disposition,
    locationAvailable: receipt.locationAvailable,
    locationNo: receipt.locationNo,
    receiptNote: receipt.receiptNote,
  }
  state.holds = [...state.holds, hold]
  saveGapState(state)
  return { ok: true as const, message: '暂存申请已受理', hold, receipt }
}

/** 切换库位占用（演示库位是否可用影响回执分支）。 */
export function toggleLocation(locationNo: string): HoldLocation[] {
  const state = gapState()
  state.locations = state.locations.map((loc) =>
    loc.locationNo === locationNo ? { ...loc, occupied: !loc.occupied } : loc,
  )
  saveGapState(state)
  return state.locations
}

/**
 * 在原保存复核单上办成。最终接收仍须实际补齐 11:00：
 * 只有所有固定时段（含 11:00）都有区间内实际读数时才可办成，来源全部可查。
 */
export function finalizeReview(reviewNo: string): GapActionResult {
  const state = gapState()
  const idx = state.reviews.findIndex((r) => r.reviewNo === reviewNo)
  if (idx < 0) return { ok: false, message: `没有找到保存复核单 ${reviewNo}` }
  const review = state.reviews[idx]
  const check = canFinalizeReview(state, review.boxNo)
  if (!check.ok) {
    return {
      ok: false,
      message: `最终接收未通过：仍有未实际补齐的时段 ${check.missing.join('、')}（11:00 必须实际补齐，未知读数不得当作正常）`,
    }
  }
  const trace = collectSourceTrace(state, review.boxNo)
  state.reviews[idx] = {
    ...review,
    status: '办成',
    sourceTrace: trace,
    finalizedAt: now(),
    note: `${review.note}；已在原保存复核单办成，可查 ${trace.length} 条来源读数`,
  }
  saveGapState(state)
  return { ok: true, message: `保存复核单 ${reviewNo} 已办成，两条来源均可在单上追溯` }
}

export function getGapState(): GapReviewState {
  return gapState()
}

export function resetGapReview(): GapReviewState {
  return resetGapState()
}
