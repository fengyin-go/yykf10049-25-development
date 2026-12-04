/**
 * 保存条件 · 途中读数缺段补证 领域模型。
 *
 * 业务背景：保存条件要求 2—6°C，箱次按固定时段（10:00 / 10:30 / 11:00 / 11:30）
 * 逐格留证。途中读数可能缺段，缺段必须走「缺段补证单」补录，未知读数不得当作正常；
 * 只有实际补齐的时段才能从欠证中解除。同一时段允许存在多条不同来源的读数（冲突时
 * 分别可追来源），但只记一次时段补齐。
 */

/** 读数来源类型。原记录仪、现场补测册、环境条件模块均为可追溯的独立来源。 */
export type ReadingSourceType = '原记录仪' | '现场补测册' | '环境条件'

/** 一条温度读数。同一箱号同一时段可以存在多条（多来源/冲突），靠 source 与 sourceNote 追溯。 */
export interface TemperatureReading {
  id: number
  boxNo: string
  /** 实际时段，取值来自 SLOT_TIMES，例如 "10:30"。 */
  slot: string
  /** 温度读数（摄氏度，字符串保存以兼容台账录入，比较时解析）。 */
  temperature: string
  source: ReadingSourceType
  /** 来源说明，例如「替换电池前后时钟校过」。 */
  sourceNote: string
  /** 提交人（保管员 / 补录人）。 */
  recorder: string
  /** 读数到达时间，迟到读数也保留真实到达时间。 */
  arrivedAt: string
  /** 是否已由负责人复核通过。 */
  reviewed: boolean
  /** 对应到环境条件模块的记录 id（由回写产生），未回写为空。 */
  envCondId: number | null
  /** 关联的缺段补证单编号；原记录仪直送读数为空。 */
  ticketNo: string | null
}

/** 箱次复核清单中的一个时段格。 */
export interface CheckCell {
  slot: string
  /** 欠测（无任何读数，未知读数不得当作正常）/ 已补齐 / 超范围（待核）。 */
  state: '欠测' | '已补齐' | '超范围'
  /** 该格所有读数（含多来源、冲突）。 */
  readings: TemperatureReading[]
  /** 同格多来源读数温度不一致。 */
  conflict: boolean
  /** 存在但全部超出 2—6°C。 */
  outOfRange: boolean
}

/** 箱次（一次复核对象）。 */
export interface BoxRun {
  boxNo: string
  /** 允许温度区间，含端点。 */
  tempMin: number
  tempMax: number
  /** 要求留证的固定时段。 */
  slots: string[]
}

/** 缺段补证单状态。 */
export type TicketStatus = '待复核' | '已复核' | '已驳回'

/** 缺段补证单：读数缺失导致核验失败时先说明原因，主管能复核和重试原箱次。 */
export interface GapTicket {
  ticketNo: string
  boxNo: string
  /** 本单针对的缺段时段（按箱号与实际时段列出）。 */
  missingSlots: string[]
  /** 核验失败原因说明（先说明原因再补证）。 */
  reason: string
  status: TicketStatus
  /** 主管复核意见。 */
  reviewNote: string
  createdAt: string
  reviewedAt: string
}

/** 暂存处置方式。 */
export type HoldDisposition = '先按原仪器4°C暂存' | '先挂异常核对'

/** 暂存申请（保管员就原箱次提交）。 */
export interface HoldRequest {
  id: number
  boxNo: string
  applicant: string
  reason: string
  createdAt: string
  /** 回执处置。 */
  disposition: HoldDisposition | null
  /** 回执：库位是否可用。 */
  locationAvailable: boolean
  /** 回执：库位编号（可用时）。 */
  locationNo: string
  /** 回执：另一条来源待核等原因说明。 */
  receiptNote: string
}

/** 暂存库位（演示库位是否可用）。 */
export interface HoldLocation {
  locationNo: string
  targetTemperature: number
  occupied: boolean
}

/** 保存复核单状态。最终接收仍须实际补齐 11:00。 */
export type ReviewStatus = '待补齐' | '办成'

/** 保存复核单（原保存条件复核单，补证完成后在原单上办成）。 */
export interface PreservationReview {
  reviewNo: string
  boxNo: string
  tempRange: string
  status: ReviewStatus
  /** 办成时引用的全部读数来源，两条来源都可查。 */
  sourceTrace: string[]
  finalizedAt: string
  note: string
}

/** 缺段补证模块的完整本地状态。 */
export interface GapReviewState {
  boxRuns: BoxRun[]
  readings: TemperatureReading[]
  tickets: GapTicket[]
  holds: HoldRequest[]
  locations: HoldLocation[]
  reviews: PreservationReview[]
  /** 最近一次整箱核验结论（含逐格欠证指向与失败原因）。 */
  lastVerification: Record<string, VerificationResult>
  seq: { reading: number; hold: number }
}

/** 一次整箱核验结果。 */
export interface VerificationResult {
  boxNo: string
  ok: boolean
  cells: CheckCell[]
  /** 欠证时段（只有实际补齐才能从这里解除）。 */
  missingSlots: string[]
  /** 失败原因（读数缺失/超范围/冲突等待核）。 */
  reasons: string[]
  checkedAt: string
}

/** 服务层动作回执。 */
export interface GapActionResult {
  ok: boolean
  message: string
}
