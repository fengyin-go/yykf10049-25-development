import type { GapReviewState } from './types'
import { SLOT_TIMES, TEMP_MAX, TEMP_MIN } from './rules'

/**
 * 初始业务现场：
 * 箱 C3（允许 2—6°C）途中只有原记录仪直送的 10:00、11:30 两个时段读数，
 * 10:30、11:00 缺段。库位给出一台可用、一台占用的 4°C 暂存柜。
 */
export function seedGapReviewState(): GapReviewState {
  return {
    boxRuns: [
      { boxNo: 'C3', tempMin: TEMP_MIN, tempMax: TEMP_MAX, slots: [...SLOT_TIMES] },
    ],
    readings: [
      {
        id: 1,
        boxNo: 'C3',
        slot: '10:00',
        temperature: '4',
        source: '原记录仪',
        sourceNote: '途中自动记录',
        recorder: '原记录仪',
        arrivedAt: '2026-12-04 10:00',
        reviewed: true,
        envCondId: null,
        ticketNo: null,
      },
      {
        id: 2,
        boxNo: 'C3',
        slot: '11:30',
        temperature: '4',
        source: '原记录仪',
        sourceNote: '途中自动记录',
        recorder: '原记录仪',
        arrivedAt: '2026-12-04 11:30',
        reviewed: true,
        envCondId: null,
        ticketNo: null,
      },
    ],
    tickets: [],
    holds: [],
    locations: [
      { locationNo: 'LOC-4C-01', targetTemperature: 4, occupied: false },
      { locationNo: 'LOC-4C-02', targetTemperature: 4, occupied: true },
    ],
    reviews: [
      {
        reviewNo: 'PRES-C3-001',
        boxNo: 'C3',
        tempRange: `${TEMP_MIN}—${TEMP_MAX}°C`,
        status: '待补齐',
        sourceTrace: [],
        finalizedAt: '',
        note: '原保存复核单：途中读数缺段，待实际补齐后在本原单办成',
      },
    ],
    lastVerification: {},
    seq: { reading: 2, hold: 0 },
  }
}
