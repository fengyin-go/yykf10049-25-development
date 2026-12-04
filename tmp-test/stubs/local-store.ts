// 测试用桩：代替 @/data/local-store，用内存表记录环境条件模块的回写。
import type { EntryRow } from '@/data/types'

const tables: Record<string, EntryRow[]> = { env_cond: [] }

export function listRows(key: string): EntryRow[] {
  if (!tables[key]) tables[key] = []
  return tables[key]
}

export function saveRows(key: string, rows: EntryRow[]): void {
  tables[key] = rows
}

export function allRows(): Record<string, EntryRow[]> {
  return tables
}

export function resetRows(key: string): EntryRow[] {
  tables[key] = []
  return tables[key]
}

/** 测试专用：清空所有模块表，避免用例间累积回写记录。 */
export function _resetAllTables(): void {
  for (const key of Object.keys(tables)) tables[key] = []
}

export function _peekEnvCond(): EntryRow[] {
  return tables.env_cond
}
