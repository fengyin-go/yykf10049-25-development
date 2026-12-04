/**
 * 缺段补证核心规则（纯函数，不接触 localStorage / Vue，便于单测与重试）。
 */
import type {
  BoxRun,
  CheckCell,
  GapReviewState,
  HoldDisposition,
  HoldRequest,
  TemperatureReading,
  VerificationResult,
} from './types'

/** 箱次默认的途中留证时段。 */
export const SLOT_TIMES = ['10:00', '10:30', '11:00', '11:30']
/** 保存条件允许温度区间（含端点）。 */
export const TEMP_MIN = 2
export const TEMP_MAX = 6
/** 暂存兜底温度（原仪器 4°C）。 */
export const FALLBACK_TEMP = 4

export function parseTemperature(value: string): number {
  const n = Number(value?.trim())
  return Number.isFinite(n) ? n : Number.NaN
}

export function inRange(temp: string, min = TEMP_MIN, max = TEMP_MAX): boolean {
  const n = parseTemperature(temp)
  return Number.isFinite(n) && n >= min && n <= max
}

export function readingsOf(state: GapReviewState, boxNo: string, slot?: string): TemperatureReading[] {
  return state.readings.filter(
    (r) => r.boxNo === boxNo && (slot === undefined || r.slot === slot),
  )
}

/**
 * 逐格计算箱次复核清单。
 * - 无任何读数 => 欠测（未知读数不得当作正常）。
 * - 有读数且至少一条在区间内 => 已补齐（多来源冲突时仍记一次时段补齐，但标记 conflict）。
 * - 有读数但全部超出 2—6°C => 超范围。
 */
export function buildCells(state: GapReviewState, run: BoxRun): CheckCell[] {
  return run.slots.map((slot) => {
    const readings = readingsOf(state, run.boxNo, slot)
    const temps = readings.map((r) => parseTemperature(r.temperature))
    const validTemps = temps.filter((n) => Number.isFinite(n))
    const conflict = new Set(validTemps.map((n) => String(n))).size > 1
    if (readings.length === 0) {
      return { slot, state: '欠测', readings, conflict: false, outOfRange: false }
    }
    const anyInRange = readings.some((r) => inRange(r.temperature, run.tempMin, run.tempMax))
    if (!anyInRange) {
      return { slot, state: '超范围', readings, conflict, outOfRange: true }
    }
    return { slot, state: '已补齐', readings, conflict, outOfRange: false }
  })
}

/** 欠证时段：只有实际补齐（出现区间内读数）的时段才会从欠证中解除。 */
export function missingSlotsOf(state: GapReviewState, run: BoxRun): string[] {
  return buildCells(state, run)
    .filter((cell) => cell.state === '欠测')
    .map((cell) => cell.slot)
}

/**
 * 整箱核验。任一格欠测或超范围即失败；冲突不阻断「时段补齐」，但作为待核原因写明。
 * 这是「重试原箱次」复用的同一个函数，保证重试按当前读数重新判定。
 */
export function verifyBox(state: GapReviewState, boxNo: string, checkedAt: string): VerificationResult {
  const run = state.boxRuns.find((item) => item.boxNo === boxNo)
  if (!run) {
    return { boxNo, ok: false, cells: [], missingSlots: [], reasons: [`没有找到箱次 ${boxNo}`], checkedAt }
  }
  const cells = buildCells(state, run)
  const missingSlots = cells.filter((c) => c.state === '欠测').map((c) => c.slot)
  const reasons: string[] = []
  if (missingSlots.length) {
    reasons.push(`途中读数缺段，欠证时段：${missingSlots.join('、')}（未知读数不得当作正常，须实际补齐）`)
  }
  const outOfRange = cells.filter((c) => c.outOfRange).map((c) => c.slot)
  if (outOfRange.length) {
    reasons.push(`时段 ${outOfRange.join('、')} 读数全部超出允许温度 ${run.tempMin}—${run.tempMax}°C`)
  }
  const conflicts = cells.filter((c) => c.conflict).map((c) => c.slot)
  if (conflicts.length) {
    reasons.push(`时段 ${conflicts.join('、')} 存在多来源读数冲突，可分别追溯来源，待负责人复核`)
  }
  const ok = missingSlots.length === 0 && outOfRange.length === 0
  return { boxNo, ok, cells, missingSlots, reasons, checkedAt }
}

/** 同一时段重复提交只记一次时段补齐：判断该箱该时段是否已有读数。 */
export function slotAlreadyFilled(state: GapReviewState, boxNo: string, slot: string): boolean {
  return readingsOf(state, boxNo, slot).length > 0
}

/** 暂存申请回执：库位可用性 + 先按原仪器 4°C 暂存或先挂异常核对 + 待核来源原因。 */
export function decideHoldReceipt(
  state: GapReviewState,
  boxNo: string,
): { disposition: HoldDisposition; locationAvailable: boolean; locationNo: string; receiptNote: string } {
  const location = state.locations.find((loc) => loc.targetTemperature === FALLBACK_TEMP && !loc.occupied)
  const locationAvailable = Boolean(location)
  // 另一条来源待核：同一时段出现多来源且温度冲突，或仍有未复核读数（两条来源都可供负责人复核）。
  const run = state.boxRuns.find((item) => item.boxNo === boxNo)
  const conflictSlots = run ? buildCells(state, run).filter((c) => c.conflict).map((c) => c.slot) : []
  const pendingReadings = state.readings.filter((r) => r.boxNo === boxNo && !r.reviewed)
  const pendingOtherSource = conflictSlots.length > 0 || pendingReadings.length > 0

  if (locationAvailable) {
    const noteParts = [
      `库位 ${location!.locationNo} 可用，先按原仪器 ${FALLBACK_TEMP}°C 暂存；最终接收仍须实际补齐全部欠证时段（含 11:00）`,
    ]
    if (pendingOtherSource) {
      const detail: string[] = []
      if (conflictSlots.length) detail.push(`时段 ${conflictSlots.join('、')} 存在不同来源读数冲突，可分别追溯来源`)
      if (pendingReadings.length) detail.push(`尚有 ${pendingReadings.length} 条读数未经负责人复核`)
      noteParts.push(`另一条来源待核：${detail.join('；')}，暂存期间须挂账核对`)
    }
    return {
      disposition: '先按原仪器4°C暂存',
      locationAvailable: true,
      locationNo: location!.locationNo,
      receiptNote: noteParts.join('；'),
    }
  }
  return {
    disposition: '先挂异常核对',
    locationAvailable: false,
    locationNo: '',
    receiptNote: `4°C 库位不可用（均被占用），先挂异常核对；待库位释放或读数来源核清后再处置，最终接收仍须实际补齐 11:00`,
  }
}

/** 保存复核单能否办成：所有固定时段均已实际补齐（含 11:00），且无超范围格。 */
export function canFinalizeReview(state: GapReviewState, boxNo: string): { ok: boolean; missing: string[] } {
  const run = state.boxRuns.find((item) => item.boxNo === boxNo)
  if (!run) return { ok: false, missing: [] }
  const cells = buildCells(state, run)
  const unresolved = cells.filter((c) => c.state !== '已补齐').map((c) => c.slot)
  return { ok: unresolved.length === 0, missing: unresolved }
}

/** 办成时汇总两条（或多条）来源，保证可分别追溯。 */
export function collectSourceTrace(state: GapReviewState, boxNo: string): string[] {
  return readingsOf(state, boxNo)
    .slice()
    .sort((a, b) => a.slot.localeCompare(b.slot) || a.id - b.id)
    .map((r) => `${r.slot} ${r.temperature}°C｜来源：${r.source}${r.sourceNote ? `（${r.sourceNote}）` : ''}｜提交人：${r.recorder}`)
}

export function nextReadingId(state: GapReviewState): number {
  state.seq.reading += 1
  return state.seq.reading
}

export function nextHoldId(state: GapReviewState): number {
  state.seq.hold += 1
  return state.seq.hold
}

/** 生成缺段补证单编号。 */
export function makeTicketNo(existing: number): string {
  return `GAP-${String(existing + 1).padStart(4, '0')}`
}

/** 新增读数的来源描述标准化。 */
export function describeReading(r: TemperatureReading): string {
  return `${r.boxNo}｜${r.slot}｜${r.temperature}°C｜${r.source}${r.sourceNote ? `（${r.sourceNote}）` : ''}`
}

export type { HoldRequest }
