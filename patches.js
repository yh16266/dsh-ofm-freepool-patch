/**
 * Free-pool patch definitions for `dsh-our-free-model`.
 *
 * Each patch is a pure function over the installed `src/core.js` source text.
 * Detection is semantic (not marker-based) so a hand-patched install and an
 * installation patched by an older revision of this plugin are both recognised,
 * and an upstream release that already fixes the issue is left untouched.
 *
 * States: `applied` (bug fixed / already patched), `pending` (known original
 * shape), `unsupported` (source changed in a way this revision does not know).
 */

const PASSIVE_START = '  function recordPassiveResult(model, resultState, extra = {}) {'
const PASSIVE_END = '\n  function noteFreeLaneOutcome'
const REPROBE_START = '  async function runProbeRound(onlyModel) {'
const REPROBE_END = '\n  async function refreshAvailability'

function sliceBetween(source, startMarker, endMarker) {
  const start = source.indexOf(startMarker)
  if (start < 0) return null
  const end = source.indexOf(endMarker, start + startMarker.length)
  if (end < 0) return null
  return { start, end, text: source.slice(start, end) }
}

const PASSIVE_PATCHED = [
  '  function recordPassiveResult(model, resultState, extra = {}) {',
  '    availability.edit((value) => {',
  '      // A fresh measurement on the current egress supersedes an older verdict:',
  '      // drop the `stale` flag left by an egress change, or the newest passive',
  '      // result would be discarded by modelAvailability() and the card would',
  '      // keep reading "unknown" after a real turn just succeeded.',
  '      const { stale: _stale, ...previous } = value.results?.[model] ?? {};',
  '      return {',
  '        ...value,',
  '        results: {',
  '          ...value.results,',
  '          [model]: { ...previous, state: resultState, source: "passive", at: Date.now(), ...extra }',
  '        }',
  '      };',
  '    });',
  '    availability.flush();',
  '  }',
].join('\n')

const REPROBE_TARGETS_PATCHED = [
  '    // 手动「重新探测可用性」要覆盖整个免费池：只探一个模型会让出口变化后的其他',
  '    // 模型一直停在 stale/unknown（且每次都探同一行）。传 model 时仍只探指定模型。',
  '    const targets = typeof onlyModel === "string" && onlyModel !== "" ? probeable.filter((entry) => entry.id === onlyModel) : probeable;',
].join('\n')

const TARGETS_LINE_RE = /^[ \t]*const targets = typeof onlyModel[^\n]*\n/m

// ── channel-mark: temporary "unavailable" mark for channel models ────────────
// Channel models (EAC / Kilo / aggregate / subscription / extension) have no
// passive probe: modelAvailability() ignores their `results` rows and only reads
// manualResults, so a failed turn used to leave the card "listed / unknown" and
// the model stayed selectable. This block writes a temporary manualResults row
// carrying `channelMark + until`, which the existing UI already renders as
// "暂不可用" with the detail, and which computeMembership drops from the picker.
// TTL expiry (swept at the top of state()), a successful real turn, or a
// successful manual test releases the model.

const STATE_HEAD_ORIGINAL = '  const state = () => {\n    const settingsSnapshot = settings.get();'
const STATE_HEAD_PATCHED = '  const state = () => {\n    pruneExpiredChannelMarks();\n    const settingsSnapshot = settings.get();'
const SESSION_FOR_LINE = '  const sessionFor = (seed) =>'
const RECORD_USAGE_ORIGINAL = [
  '    recordUsage: (record) => {',
  '      if (disposed) return;',
  '      recordUsage(stats, record);',
  '      stats.edit((value) => pruneDays(value, 120));',
  '    },',
].join('\n')
const RECORD_USAGE_PATCHED = [
  '    recordUsage: (record) => {',
  '      if (disposed) return;',
  '      recordUsage(stats, record);',
  '      stats.edit((value) => pruneDays(value, 120));',
  '      noteChannelOutcome(record);',
  '    },',
].join('\n')
const TEST_CATCH_ORIGINAL = '      if (error?.code !== CODE.aborted) persist({ state: STATE.unknown, source: "manual", at: Date.now(), detail: String(error?.message ?? error).slice(0, 200) });'
const TEST_CATCH_PATCHED = [
  '      if (error?.code !== CODE.aborted) {',
  '        const mark = channelMarkFor(entry, error?.code, error?.message);',
  '        persist(mark ?? activeChannelMark(key) ?? { state: STATE.unknown, source: "manual", at: Date.now(), detail: String(error?.message ?? error).slice(0, 200) });',
  '      }',
].join('\n')

const CHANNEL_MARK_HELPER = `
  // ── channel-mark (ofm-freepool-patch) ─────────────────────────────────────
  // Channel models (EAC / Kilo / aggregate / subscription / extension) have no
  // passive probe. A real turn that fails records a temporary manualResults row
  // carrying channelMark + until: the card shows "暂不可用" with the detail and
  // computeMembership drops the model from the picker. TTL expiry (swept at the
  // top of state()), a successful turn, or a successful manual test releases it.
  const CHANNEL_MARK_TTL_MS = 10 * 60 * 1e3;
  const CHANNEL_MARK_CODES = /* @__PURE__ */ new Set([
    "EAC_UPSTREAM_FAILED",
    "NO_PROGRESS",
    CODE.timeout,
    CODE.transport,
    CODE.server,
    CODE.empty,
    CODE.quota,
    CODE.exhausted
  ]);
  function isMarkableChannel(entry) {
    return Boolean(entry) && typeof entry.channel === "string" && entry.channel !== "" && entry.channel !== "combo" && entry.accountChannel !== true && !isComboEntry(entry);
  }
  function channelMarkFor(entry, code, message) {
    if (!isMarkableChannel(entry)) return null;
    if (typeof code !== "string" || code === CODE.aborted || !CHANNEL_MARK_CODES.has(code)) return null;
    const now = Date.now();
    const minutes = Math.round(CHANNEL_MARK_TTL_MS / 6e4);
    const text = String(message ?? "").replaceAll("\\n", " ").trim().slice(0, 160);
    return {
      state: STATE.unavailable,
      source: "manual",
      at: now,
      until: now + CHANNEL_MARK_TTL_MS,
      channelMark: true,
      detail: "临时不可用（" + code + "）" + (text === "" ? "" : "：" + text) + "；" + minutes + " 分钟后自动恢复"
    };
  }
  function activeChannelMark(model) {
    const row = availability.get().manualResults?.[model];
    return row && row.channelMark === true && typeof row.until === "number" && row.until > Date.now() ? row : null;
  }
  function pruneExpiredChannelMarks() {
    const rows = availability.get().manualResults ?? {};
    const now = Date.now();
    let expired = false;
    for (const row of Object.values(rows)) {
      if (row && row.channelMark === true && typeof row.until === "number" && row.until <= now) {
        expired = true;
        break;
      }
    }
    if (!expired) return false;
    availability.edit((value) => {
      const next = {};
      for (const [id, row] of Object.entries(value.manualResults ?? {})) {
        if (row && row.channelMark === true && typeof row.until === "number" && row.until <= now) continue;
        next[id] = row;
      }
      return { ...value, manualResults: next };
    });
    availability.flush();
    return true;
  }
  function noteChannelOutcome(record) {
    if (disposed || !record || typeof record.model !== "string") return;
    const entry = catalog.find((candidate) => candidate.id === record.model);
    if (!isMarkableChannel(entry)) return;
    const current = availability.get().manualResults?.[record.model];
    if (record.ok === true) {
      if (!current || current.channelMark !== true) return;
      availability.edit((value) => ({
        ...value,
        manualResults: {
          ...value.manualResults,
          [record.model]: {
            state: STATE.available,
            source: "manual",
            at: Date.now(),
            ...typeof record.ttftMs === "number" ? { ttftMs: record.ttftMs } : {},
            ...typeof record.elapsedMs === "number" ? { latencyMs: record.elapsedMs } : {}
          }
        }
      }));
      availability.flush();
      emitTopology();
      return;
    }
    if (record.aborted === true) return;
    const mark = channelMarkFor(entry, record.failure?.code, record.failure?.message);
    if (mark === null) return;
    availability.edit((value) => ({ ...value, manualResults: { ...value.manualResults, [record.model]: mark } }));
    availability.flush();
    emitTopology();
  }
`

const MARK_MARKERS = [
  'function noteChannelOutcome(record)',
  'function channelMarkFor(entry, code, message)',
  'function pruneExpiredChannelMarks()',
  'function activeChannelMark(model)',
  'noteChannelOutcome(record);',
  'pruneExpiredChannelMarks();',
  'channelMarkFor(entry, error?.code, error?.message)',
]

const REFUSED_ALL_ORIGINAL = '  if (refusedAll) usable = catalog;'
const REFUSED_ALL_PATCHED = '  if (refusedAll) usable = catalog.filter((entry) => !entry.channel || verdictOf(entry) !== STATE.unavailable);'

export const PATCHES = [
  {
    id: 'passive-clears-stale',
    title: { zh: '真实调用成功后清除 stale（修复误报“未探测”）', en: 'Clear stale after a successful turn' },
    detect(source) {
      const slice = sliceBetween(source, PASSIVE_START, PASSIVE_END)
      if (slice === null) return 'unsupported'
      if (slice.text.includes('const { stale: _stale')) return 'applied'
      if (slice.text.includes('...value.results?.[model]')) return 'pending'
      // The old row is no longer spread: a newer upstream that builds a fresh
      // result object already drops stale on its own.
      return 'applied'
    },
    apply(source) {
      const slice = sliceBetween(source, PASSIVE_START, PASSIVE_END)
      if (slice === null) return null
      return source.slice(0, slice.start) + PASSIVE_PATCHED + source.slice(slice.end)
    },
  },
  {
    id: 'reprobe-covers-pool',
    title: { zh: '「重新探测可用性」覆盖整个免费池', en: 'Reprobe covers the whole free pool' },
    detect(source) {
      const slice = sliceBetween(source, REPROBE_START, REPROBE_END)
      if (slice === null) return 'unsupported'
      if (slice.text.includes('probeable.filter((entry) => entry.pinned === true)')) return 'pending'
      if (slice.text.includes(': probeable;')) return 'applied'
      return 'unsupported'
    },
    apply(source) {
      const slice = sliceBetween(source, REPROBE_START, REPROBE_END)
      if (slice === null) return null
      const replaced = slice.text.replace(TARGETS_LINE_RE, REPROBE_TARGETS_PATCHED + '\n')
      if (replaced === slice.text) return null
      return source.slice(0, slice.start) + replaced + source.slice(slice.end)
    },
  },
  {
    id: 'probe-concurrency-2',
    title: { zh: '探测并发由 1 提到 2（全池探测不拖太久）', en: 'Probe concurrency 1 → 2' },
    detect(source) {
      const slice = sliceBetween(source, REPROBE_START, REPROBE_END)
      if (slice === null) return 'unsupported'
      if (slice.text.includes('}, 2);')) return 'applied'
      if (slice.text.includes('}, 1);')) return 'pending'
      return 'unsupported'
    },
    apply(source) {
      const slice = sliceBetween(source, REPROBE_START, REPROBE_END)
      if (slice === null) return null
      const replaced = slice.text.replace('}, 1);', '}, 2);')
      if (replaced === slice.text) return null
      return source.slice(0, slice.start) + replaced + source.slice(slice.end)
    },
  },
  {
    id: 'channel-mark',
    title: { zh: '通道模型失败后临时标记不可用（TTL 自动放回 / 成功即恢复）', en: 'Temporarily mark failed channel models unavailable' },
    detect(source) {
      const present = MARK_MARKERS.filter((marker) => source.includes(marker)).length
      if (present === MARK_MARKERS.length) return 'applied'
      if (present > 0) return 'unsupported'
      const originalAnchors = source.includes(STATE_HEAD_ORIGINAL)
        && source.includes(SESSION_FOR_LINE)
        && source.includes(RECORD_USAGE_ORIGINAL)
        && source.includes(TEST_CATCH_ORIGINAL)
      return originalAnchors ? 'pending' : 'unsupported'
    },
    apply(source) {
      let next = source
      const stateAt = next.indexOf(STATE_HEAD_ORIGINAL)
      if (stateAt < 0) return null
      next = next.slice(0, stateAt) + STATE_HEAD_PATCHED + next.slice(stateAt + STATE_HEAD_ORIGINAL.length)
      const sessionAt = next.indexOf(SESSION_FOR_LINE)
      if (sessionAt < 0) return null
      next = next.slice(0, sessionAt) + CHANNEL_MARK_HELPER + next.slice(sessionAt)
      const usageAt = next.indexOf(RECORD_USAGE_ORIGINAL)
      if (usageAt < 0) return null
      next = next.slice(0, usageAt) + RECORD_USAGE_PATCHED + next.slice(usageAt + RECORD_USAGE_ORIGINAL.length)
      const catchAt = next.indexOf(TEST_CATCH_ORIGINAL)
      if (catchAt < 0) return null
      next = next.slice(0, catchAt) + TEST_CATCH_PATCHED + next.slice(catchAt + TEST_CATCH_ORIGINAL.length)
      return next
    },
  },
  {
    id: 'channel-mark-membership',
    title: { zh: '免费池全不可用时不再误放回已标记的通道模型', en: 'Keep marked channel models hidden on refusedAll' },
    detect(source) {
      if (source.includes(REFUSED_ALL_PATCHED)) return 'applied'
      if (source.includes(REFUSED_ALL_ORIGINAL) && source.includes('function channelMarkFor(entry, code, message)')) return 'pending'
      return 'unsupported'
    },
    apply(source) {
      const at = source.indexOf(REFUSED_ALL_ORIGINAL)
      if (at < 0) return null
      return source.slice(0, at) + REFUSED_ALL_PATCHED + source.slice(at + REFUSED_ALL_ORIGINAL.length)
    },
  },
]

/** @returns {Array<{id:string,title:object,state:'applied'|'pending'|'unsupported'}>} */
export function inspectSource(source) {
  return PATCHES.map(patch => ({ id: patch.id, title: patch.title, state: patch.detect(source) }))
}

/**
 * Apply every pending patch once. Idempotent: already-applied and unsupported
 * patches are left untouched.
 *
 * @returns {{ source: string, applied: string[], patches: Array<{id:string,title:object,state:string}> }}
 */
export function applyPatches(source) {
  let next = source
  const applied = []
  for (const patch of PATCHES) {
    if (patch.detect(next) !== 'pending') continue
    const updated = patch.apply(next)
    if (updated !== null && updated !== next) {
      next = updated
      applied.push(patch.id)
    }
  }
  return { source: next, applied, patches: inspectSource(next) }
}
