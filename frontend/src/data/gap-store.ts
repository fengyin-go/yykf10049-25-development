import { seedGapReviewState } from '@/domain/gap-review/seed'
import type { GapReviewState } from '@/domain/gap-review/types'

// 缺段补证独立持久化键，与通用模块的 field-sampler:entries 分开。
const GAP_STORAGE_KEY = 'field-sampler:gap-review'

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

function readStorage(): GapReviewState {
  const fallback = seedGapReviewState()
  if (typeof window === 'undefined' || !window.localStorage) {
    return fallback
  }
  const raw = window.localStorage.getItem(GAP_STORAGE_KEY)
  if (!raw) {
    window.localStorage.setItem(GAP_STORAGE_KEY, JSON.stringify(fallback))
    return fallback
  }
  try {
    // 与种子合并，保证后续新增字段有默认值。
    return { ...fallback, ...(JSON.parse(raw) as GapReviewState) }
  } catch {
    window.localStorage.setItem(GAP_STORAGE_KEY, JSON.stringify(fallback))
    return fallback
  }
}

let cache: GapReviewState | null = null

export function gapState(): GapReviewState {
  if (cache === null) {
    cache = readStorage()
  }
  return cache
}

export function saveGapState(state: GapReviewState): void {
  cache = state
  if (typeof window !== 'undefined' && window.localStorage) {
    window.localStorage.setItem(GAP_STORAGE_KEY, JSON.stringify(state))
  }
}

export function resetGapState(): GapReviewState {
  const fresh = seedGapReviewState()
  saveGapState(clone(fresh))
  return fresh
}

export function gapStorageKey(): string {
  return GAP_STORAGE_KEY
}
