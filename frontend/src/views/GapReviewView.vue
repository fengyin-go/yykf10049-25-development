<template>
  <section class="page gap-page" data-testid="gap-review-page">
    <header class="page-head">
      <div>
        <h2>保存条件 · 缺段补证</h2>
        <p class="page-desc">
          保存条件允许 2—6°C，箱次按 10:00 / 10:30 / 11:00 / 11:30 逐格留证。读数缺失导致核验失败时先说明原因、开缺段补证单，
          主管可复核并重试原箱次；只有实际补齐的时段才能从欠证中解除，未知读数不得当作正常，最终接收仍须实际补齐 11:00。
        </p>
      </div>
      <div class="page-actions">
        <button class="btn" type="button" data-testid="gap-reset" @click="resetAll">重置缺段补证演示数据</button>
      </div>
    </header>

    <div class="stat-row">
      <article class="stat-card">
        <span class="stat-label">在管箱次</span>
        <strong class="stat-value">{{ state.boxRuns.length }}</strong>
      </article>
      <article class="stat-card">
        <span class="stat-label">读数台账（条）</span>
        <strong class="stat-value">{{ state.readings.length }}</strong>
      </article>
      <article class="stat-card">
        <span class="stat-label">待复核补证单</span>
        <strong class="stat-value">{{ ticketPending }}</strong>
      </article>
      <article class="stat-card">
        <span class="stat-label">暂存申请</span>
        <strong class="stat-value">{{ state.holds.length }}</strong>
      </article>
    </div>

    <nav class="tab-bar" data-testid="gap-tabs">
      <button
        v-for="tab in tabs"
        :key="tab.key"
        type="button"
        class="tab-btn"
        :class="{ active: activeTab === tab.key }"
        :data-testid="`tab-${tab.key}`"
        @click="activeTab = tab.key"
      >
        {{ tab.label }}
      </button>
    </nav>

    <p v-if="notice" class="notice-text" :data-testid="gapNoticeTestId">{{ notice }}</p>
    <p v-if="errorText" class="error-text" data-testid="gap-error">{{ errorText }}</p>

    <!-- ① 箱次复核清单 -->
    <div v-if="activeTab === 'checklist'" data-testid="tab-panel-checklist">
      <div v-for="run in state.boxRuns" :key="run.boxNo" class="box-block">
        <div class="box-head">
          <h3>箱号 {{ run.boxNo }} ｜允许温度 {{ run.tempMin }}—{{ run.tempMax }}°C</h3>
          <div class="row-actions">
            <button class="btn primary" type="button" :data-testid="`verify-${run.boxNo}`" @click="doVerify(run.boxNo)">
              整箱核验 / 重试原箱次
            </button>
          </div>
        </div>
        <div class="table-scroll">
          <table class="data-table">
            <thead>
              <tr>
                <th>时段</th>
                <th>复核状态</th>
                <th>读数（°C）与来源</th>
                <th>冲突/超范围标记</th>
              </tr>
            </thead>
            <tbody>
              <tr
                v-for="cell in cellsOf(run.boxNo)"
                :key="cell.slot"
                :data-testid="`cell-${run.boxNo}-${cell.slot}`"
                :data-cell-state="cell.state"
              >
                <td>{{ cell.slot }}</td>
                <td>
                  <span class="state-badge" :class="`badge-${cell.state}`">{{ cell.state }}</span>
                </td>
                <td>
                  <div v-if="!cell.readings.length" class="muted">未知读数，不得当作正常（欠证）</div>
                  <ul v-else class="reading-list">
                    <li v-for="r in cell.readings" :key="r.id" :data-testid="`reading-${r.id}`">
                      <strong>{{ r.temperature }}°C</strong>｜来源：{{ r.source }}
                      <template v-if="r.sourceNote">（{{ r.sourceNote }}）</template>
                      ｜{{ r.recorder }}｜到达 {{ r.arrivedAt }}
                      <span class="review-flag" :class="r.reviewed ? 'pass' : 'pending'">
                        {{ r.reviewed ? '已复核' : '待复核' }}
                      </span>
                    </li>
                  </ul>
                </td>
                <td>
                  <span v-if="cell.conflict" class="flag conflict" data-testid="conflict-flag">读数冲突（可分别追来源）</span>
                  <span v-if="cell.outOfRange" class="flag outrange">超出 2—6°C</span>
                  <span v-if="!cell.conflict && !cell.outOfRange" class="muted">—</span>
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <div v-if="verificationOf(run.boxNo)" class="verify-result" :data-testid="`verify-result-${run.boxNo}`">
          <p>
            核验结论：
            <strong :class="verificationOf(run.boxNo)!.ok ? 'pass-text' : 'fail-text'">
              {{ verificationOf(run.boxNo)!.ok ? '通过' : '未通过' }}
            </strong>
            ｜欠证格：
            <span data-testid="missing-slots">{{ verificationOf(run.boxNo)!.missingSlots.join('、') || '无' }}</span>
          </p>
          <ul v-if="verificationOf(run.boxNo)!.reasons.length" class="reason-list">
            <li v-for="(reason, i) in verificationOf(run.boxNo)!.reasons" :key="i">{{ reason }}</li>
          </ul>
        </div>
      </div>
    </div>

    <!-- ② 读数台账 -->
    <div v-if="activeTab === 'readings'" data-testid="tab-panel-readings">
      <div class="page-actions">
        <button class="btn primary" type="button" data-testid="open-supplement" @click="openSupplement">
          补录读数（缺段补证）
        </button>
      </div>
      <div class="table-scroll">
        <table class="data-table">
          <thead>
            <tr>
              <th>#</th><th>箱号</th><th>时段</th><th>读数°C</th><th>来源</th><th>来源说明</th>
              <th>提交人</th><th>到达时间</th><th>复核</th><th>补证单</th><th>环境条件回写</th><th>操作</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="r in state.readings" :key="r.id" :data-testid="`ledger-row-${r.id}`">
              <td>{{ r.id }}</td>
              <td>{{ r.boxNo }}</td>
              <td>{{ r.slot }}</td>
              <td>{{ r.temperature }}</td>
              <td>{{ r.source }}</td>
              <td>{{ r.sourceNote || '—' }}</td>
              <td>{{ r.recorder }}</td>
              <td>{{ r.arrivedAt }}</td>
              <td>{{ r.reviewed ? '已复核' : '待复核' }}</td>
              <td>{{ r.ticketNo || '原记录仪直送' }}</td>
              <td>{{ r.envCondId === null ? '未回写' : `环境条件#${r.envCondId}` }}</td>
              <td class="row-actions">
                <button v-if="!r.reviewed" class="link" type="button" :data-testid="`review-reading-pass-${r.id}`" @click="doReviewReading(r.id, true)">
                  复核通过
                </button>
                <button v-if="!r.reviewed" class="link danger" type="button" :data-testid="`review-reading-reject-${r.id}`" @click="doReviewReading(r.id, false)">
                  驳回
                </button>
                <span v-else class="muted">—</span>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>

    <!-- ③ 缺段补证单 -->
    <div v-if="activeTab === 'tickets'" data-testid="tab-panel-tickets">
      <div v-if="!state.tickets.length" class="empty-state">暂无补证单：先在「箱次复核清单」对缺段箱次执行整箱核验，失败后自动开单。</div>
      <article v-for="ticket in state.tickets" :key="ticket.ticketNo" class="ticket-card" :data-testid="`ticket-${ticket.ticketNo}`">
        <div class="ticket-head">
          <h3>补证单 {{ ticket.ticketNo }} ｜箱号 {{ ticket.boxNo }}</h3>
          <span class="state-badge" :class="ticket.status === '已复核' ? 'badge-已补齐' : ticket.status === '已驳回' ? 'badge-欠测' : 'badge-超范围'">
            {{ ticket.status }}
          </span>
        </div>
        <p><strong>欠证时段（按箱号与实际时段列出）：</strong><span data-testid="ticket-missing">{{ ticket.missingSlots.join('、') || '已全部实际补齐' }}</span></p>
        <p><strong>核验失败原因：</strong>{{ ticket.reason }}</p>
        <p><strong>主管复核意见：</strong>{{ ticket.reviewNote || '待主管复核' }}</p>
        <p class="muted">开单 {{ ticket.createdAt }} ｜复核 {{ ticket.reviewedAt || '—' }}</p>
        <div class="row-actions">
          <button class="btn primary" type="button" :data-testid="`ticket-supplement-${ticket.ticketNo}`" @click="openSupplementForTicket(ticket.ticketNo)">
            按本单补录
          </button>
          <button class="btn" type="button" :data-testid="`ticket-review-pass-${ticket.ticketNo}`" @click="doReviewTicket(ticket.ticketNo, true)">
            主管复核通过
          </button>
          <button class="btn" type="button" :data-testid="`ticket-review-reject-${ticket.ticketNo}`" @click="doReviewTicket(ticket.ticketNo, false)">
            驳回重试
          </button>
          <button class="btn ghost" type="button" :data-testid="`ticket-retry-${ticket.ticketNo}`" @click="doVerify(ticket.boxNo)">
            重试原箱次
          </button>
        </div>
      </article>
    </div>

    <!-- ④ 暂存申请 -->
    <div v-if="activeTab === 'holds'" data-testid="tab-panel-holds">
      <form class="filter-bar" @submit.prevent="submitHold">
        <label class="filter-item">
          <span>箱号</span>
          <input v-model="holdForm.boxNo" data-testid="hold-boxNo" required />
        </label>
        <label class="filter-item">
          <span>保管员</span>
          <input v-model="holdForm.applicant" data-testid="hold-applicant" />
        </label>
        <label class="filter-item grow">
          <span>申请原因</span>
          <input v-model="holdForm.reason" data-testid="hold-reason" />
        </label>
        <button class="btn primary" type="submit" data-testid="hold-submit">提交暂存申请</button>
      </form>

      <h3>4°C 暂存库位</h3>
      <div class="table-scroll">
        <table class="data-table">
          <thead><tr><th>库位编号</th><th>目标温度</th><th>是否可用</th><th>操作</th></tr></thead>
          <tbody>
            <tr v-for="loc in state.locations" :key="loc.locationNo" :data-testid="`loc-${loc.locationNo}`">
              <td>{{ loc.locationNo }}</td>
              <td>{{ loc.targetTemperature }}°C</td>
              <td :data-testid="`loc-state-${loc.locationNo}`">{{ loc.occupied ? '占用（不可用）' : '可用' }}</td>
              <td>
                <button class="link" type="button" :data-testid="`loc-toggle-${loc.locationNo}`" @click="doToggleLocation(loc.locationNo)">
                  切换占用
                </button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <h3>暂存申请回执</h3>
      <div v-if="!state.holds.length" class="empty-state">暂无暂存申请。</div>
      <article v-for="hold in state.holds" :key="hold.id" class="ticket-card" :data-testid="`hold-receipt-${hold.id}`">
        <p><strong>箱号：</strong>{{ hold.boxNo }} ｜<strong>申请人：</strong>{{ hold.applicant }} ｜{{ hold.createdAt }}</p>
        <p><strong>申请原因：</strong>{{ hold.reason }}</p>
        <p>
          <strong>回执处置：</strong>
          <span class="state-badge" :class="hold.disposition === '先按原仪器4°C暂存' ? 'badge-已补齐' : 'badge-超范围'">{{ hold.disposition }}</span>
        </p>
        <p data-testid="hold-location-line">
          <strong>库位是否可用：</strong>{{ hold.locationAvailable ? `可用（${hold.locationNo}）` : '不可用' }}
        </p>
        <p><strong>回执说明：</strong>{{ hold.receiptNote }}</p>
      </article>
    </div>

    <!-- ⑤ 保存复核单 -->
    <div v-if="activeTab === 'review'" data-testid="tab-panel-review">
      <article v-for="review in state.reviews" :key="review.reviewNo" class="ticket-card" :data-testid="`review-${review.reviewNo}`">
        <div class="ticket-head">
          <h3>保存复核单 {{ review.reviewNo }} ｜箱号 {{ review.boxNo }}</h3>
          <span class="state-badge" :class="review.status === '办成' ? 'badge-已补齐' : 'badge-欠测'">{{ review.status }}</span>
        </div>
        <p><strong>保存条件：</strong>{{ review.tempRange }}</p>
        <p><strong>说明：</strong>{{ review.note }}</p>
        <p v-if="review.finalizedAt"><strong>办成时间：</strong>{{ review.finalizedAt }}</p>
        <div v-if="review.sourceTrace.length" class="trace-box" data-testid="source-trace">
          <strong>两条来源均可查（逐条可追溯）：</strong>
          <ul>
            <li v-for="(line, i) in review.sourceTrace" :key="i">{{ line }}</li>
          </ul>
        </div>
        <div class="row-actions">
          <button class="btn primary" type="button" :data-testid="`finalize-${review.reviewNo}`" @click="doFinalize(review.reviewNo)">
            在原保存复核单办成
          </button>
        </div>
      </article>
    </div>

    <!-- 补录弹窗 -->
    <div v-if="showSupplement" class="modal-backdrop" data-testid="supplement-modal">
      <form class="modal" @submit.prevent="submitSupplement">
        <h3>缺段补录读数</h3>
        <label class="create-field">
          <span>箱号</span>
          <input v-model="supplement.boxNo" data-testid="supp-boxNo" required />
        </label>
        <label class="create-field">
          <span>实际时段</span>
          <select v-model="supplement.slot" data-testid="supp-slot" required>
            <option v-for="slot in SLOT_OPTIONS" :key="slot" :value="slot">{{ slot }}</option>
          </select>
        </label>
        <label class="create-field">
          <span>温度读数（°C，未知读数不得当作正常）</span>
          <input v-model="supplement.temperature" data-testid="supp-temperature" inputmode="decimal" required />
        </label>
        <label class="create-field">
          <span>来源</span>
          <select v-model="supplement.source" data-testid="supp-source" required>
            <option value="原记录仪">原记录仪</option>
            <option value="现场补测册">现场补测册</option>
            <option value="环境条件">环境条件</option>
          </select>
        </label>
        <label class="create-field">
          <span>来源说明（如：替换电池前后时钟校过）</span>
          <input v-model="supplement.sourceNote" data-testid="supp-sourceNote" />
        </label>
        <label class="create-field">
          <span>提交人</span>
          <input v-model="supplement.recorder" data-testid="supp-recorder" />
        </label>
        <div class="page-actions">
          <button class="btn" type="button" @click="showSupplement = false">取消</button>
          <button class="btn primary" type="submit" data-testid="supp-submit">确认补录并回写</button>
        </div>
      </form>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, reactive, ref } from 'vue'

import {
  finalizeReview,
  getGapState,
  resetGapReview,
  reviewReading,
  reviewTicket,
  submitHoldRequest,
  supplementReading,
  toggleLocation,
  verifyBoxRun,
} from '@/api/gap-service'
import { buildCells, SLOT_TIMES } from '@/domain/gap-review/rules'
import type { GapReviewState, VerificationResult } from '@/domain/gap-review/types'

const tabs = [
  { key: 'checklist', label: '箱次复核清单' },
  { key: 'readings', label: '读数台账' },
  { key: 'tickets', label: '缺段补证单' },
  { key: 'holds', label: '暂存申请' },
  { key: 'review', label: '保存复核单' },
] as const

const SLOT_OPTIONS = SLOT_TIMES
const activeTab = ref<(typeof tabs)[number]['key']>('checklist')
const state = reactive<GapReviewState>(getGapState())
const notice = ref('')
const errorText = ref('')
const gapNoticeTestId = 'gap-notice'
const showSupplement = ref(false)
const supplement = reactive({
  boxNo: 'C3',
  slot: '10:30',
  temperature: '',
  source: '原记录仪' as '原记录仪' | '现场补测册' | '环境条件',
  sourceNote: '',
  recorder: '保管员',
  ticketNo: null as string | null,
})
const holdForm = reactive({ boxNo: 'C3', applicant: '保管员', reason: '' })

const ticketPending = computed(() => state.tickets.filter((t) => t.status === '待复核').length)

function reload() {
  const fresh = getGapState()
  Object.assign(state, fresh)
}

function cellsOf(boxNo: string) {
  const run = state.boxRuns.find((item) => item.boxNo === boxNo)
  return run ? buildCells(state, run) : []
}

function verificationOf(boxNo: string): VerificationResult | undefined {
  return state.lastVerification[boxNo]
}

function doVerify(boxNo: string) {
  errorText.value = ''
  const result = verifyBoxRun(boxNo)
  reload()
  notice.value = result.ok
    ? `箱 ${boxNo} 整箱核验通过：全部时段已实际补齐。`
    : `箱 ${boxNo} 核验未通过：${result.reasons.join('；')}。${result.missingSlots.length ? '已生成/更新缺段补证单。' : ''}`
}

function openSupplement() {
  Object.assign(supplement, { boxNo: 'C3', slot: '10:30', temperature: '', source: '原记录仪', sourceNote: '', recorder: '保管员', ticketNo: null })
  errorText.value = ''
  showSupplement.value = true
}

function openSupplementForTicket(ticketNo: string) {
  const ticket = state.tickets.find((t) => t.ticketNo === ticketNo)
  Object.assign(supplement, {
    boxNo: ticket?.boxNo ?? 'C3',
    slot: ticket?.missingSlots[0] ?? '10:30',
    temperature: '',
    source: '原记录仪',
    sourceNote: '',
    recorder: '保管员',
    ticketNo,
  })
  errorText.value = ''
  showSupplement.value = true
}

function submitSupplement() {
  errorText.value = ''
  const result = supplementReading({ ...supplement })
  if (!result.ok) {
    errorText.value = result.message
    return
  }
  notice.value = result.message
  showSupplement.value = false
  reload()
}

function doReviewReading(id: number, pass: boolean) {
  const result = reviewReading(id, pass, pass ? '来源已核，同意采用' : '来源存疑，驳回补录')
  notice.value = result.message
  if (!result.ok) errorText.value = result.message
  reload()
}

function doReviewTicket(ticketNo: string, pass: boolean) {
  const result = reviewTicket(ticketNo, pass, pass ? '主管复核通过' : '主管驳回，说明原因后重试原箱次')
  notice.value = result.message
  if (!result.ok) errorText.value = result.message
  reload()
}

function submitHold() {
  const result = submitHoldRequest(holdForm.boxNo, holdForm.applicant, holdForm.reason)
  if (!result.ok) {
    errorText.value = result.message
    return
  }
  notice.value = `暂存回执：${result.receipt.disposition}；${result.receipt.receiptNote}`
  reload()
}

function doToggleLocation(locationNo: string) {
  toggleLocation(locationNo)
  reload()
}

function doFinalize(reviewNo: string) {
  const result = finalizeReview(reviewNo)
  notice.value = result.message
  if (!result.ok) errorText.value = result.message
  reload()
}

function resetAll() {
  resetGapReview()
  reload()
  notice.value = '缺段补证演示数据已重置为初始现场（C3 仅有 10:00、11:30）。'
  errorText.value = ''
}
</script>

<style scoped>
.gap-page .tab-bar { display: flex; gap: 8px; flex-wrap: wrap; margin: 14px 0; }
.tab-btn { border: 1px solid var(--border); background: #fff; border-radius: 999px; padding: 7px 16px; cursor: pointer; font: inherit; }
.tab-btn.active { background: var(--brand); color: #fff; border-color: var(--brand); }
.box-block, .ticket-card { background: #fff; border: 1px solid var(--border); border-radius: 10px; padding: 14px; margin-bottom: 14px; }
.box-head, .ticket-head { display: flex; justify-content: space-between; align-items: center; gap: 12px; flex-wrap: wrap; }
.box-head h3, .ticket-head h3 { margin: 0 0 8px; font-size: 16px; }
.state-badge { border-radius: 999px; padding: 2px 10px; font-size: 12px; white-space: nowrap; }
.badge-欠测 { background: #fde2e1; color: #b42318; }
.badge-超范围 { background: #fef0c7; color: #b54708; }
.badge-已补齐 { background: #d1fadf; color: #067647; }
.reading-list { margin: 0; padding-left: 16px; }
.reading-list li { margin-bottom: 4px; }
.review-flag { border-radius: 6px; padding: 0 6px; font-size: 11px; margin-left: 6px; }
.review-flag.pass { background: #d1fadf; color: #067647; }
.review-flag.pending { background: #e4e7ec; color: #475467; }
.flag { border-radius: 6px; padding: 2px 8px; font-size: 12px; }
.flag.conflict { background: #fef0c7; color: #b54708; }
.flag.outrange { background: #fde2e1; color: #b42318; }
.muted { color: var(--muted); }
.notice-text { background: #eef4ff; border: 1px solid #b2ccff; color: #1849a9; border-radius: 8px; padding: 10px 12px; font-size: 13px; }
.verify-result { background: #f8fafc; border: 1px dashed var(--border); border-radius: 8px; padding: 10px 12px; margin-top: 10px; }
.reason-list { margin: 6px 0 0; padding-left: 18px; }
.pass-text { color: #067647; }
.fail-text { color: #b42318; }
.trace-box { background: #f6f8f6; border: 1px solid var(--border); border-radius: 8px; padding: 10px 12px; }
.trace-box ul { margin: 6px 0 0; padding-left: 18px; }
.link.danger { color: #b42318; }
.filter-item.grow { flex: 1 1 220px; }
.select, select { font: inherit; }
.create-field select { width: 100%; border: 1px solid #9eafa4; border-radius: 6px; padding: 8px; background: #fff; }
</style>
