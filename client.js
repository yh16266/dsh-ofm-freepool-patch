/**
 * OFM Free-Pool Patch — browser half.
 *
 * Registers one settings section (`settings.section`, id `ofm-freepool-patch`):
 * patch status against the installed `dsh-our-free-model`, a manual
 * check-and-apply button, and the persisted autoApply/watch configuration
 * (saved through the Host half's configEditor API). No third-party
 * dependencies beyond React, which the client module loader provides.
 */
window.__ModuleLoader__.load({
  id: 'dsh-ofm-freepool-patch',
  factory: (require) => {
    const module = { exports: {} }
    const exports = module.exports
    const React = require('react')
    const { createElement: h, useState, useEffect, useCallback } = React

    const NS = 'settings.ofmFreepoolPatch'

    function localeTag(ctx) {
      try {
        const snapshot = typeof ctx.locale?.getLocale === 'function' ? ctx.locale.getLocale() : ctx.locale?.getSnapshot?.()
        const value = snapshot?.active ?? ctx.locale?.locale
        return typeof value === 'string' ? value : document.documentElement.lang || 'en'
      } catch { return 'en' }
    }

    const DICT = {
      zh: {
        nav: 'OFM 免费池补丁',
        title: 'OFM 免费池补丁',
        subtitle: '自动为已安装的 dsh-our-free-model 应用免费池修复；插件升级覆盖文件后会重新打上，升级后无需手动处理。',
        'status.watching': '监听中',
        'status.notWatching': '未监听',
        'status.found': '已找到 dsh-our-free-model',
        'status.notFound': '未找到 dsh-our-free-model',
        'status.version': '版本',
        'status.dir': '安装目录',
        'status.lastAt': '最近一次打补丁',
        'status.lastReason': '触发方式',
        'status.lastBackup': '最近备份',
        'patches.title': '补丁状态',
        'patches.applied': '已生效',
        'patches.pending': '待应用',
        'patches.unsupported': '不适用（源码结构已变化或上游已修复）',
        'patches.hint': '“已生效”= 补丁已在源码中；“待应用”= 点击下方按钮立即打补丁。',
        'actions.refresh': '刷新状态',
        'actions.apply': '立即检测并打补丁',
        'actions.applied': '补丁已应用。',
        'actions.skipped': '无需打补丁：补丁均已生效或上游已修复。',
        'config.title': '插件选项',
        'config.autoApply': '启动时自动打补丁',
        'config.watch': '文件变化时自动重新打补丁（升级后自动恢复）',
        'config.target': '目标目录（留空自动查找）',
        'config.save': '保存',
        'config.saved': '已保存，插件将重启以应用设置。',
        'config.restarting': '正在重启…',
        'error.load': '加载失败',
        'error.action': '操作失败',
      },
      en: {
        nav: 'OFM Free-Pool Patch',
        title: 'OFM Free-Pool Patch',
        subtitle: 'Keeps the free-pool fixes applied to the installed dsh-our-free-model package; re-applies after an upgrade overwrites its sources.',
        'status.watching': 'Watching',
        'status.notWatching': 'Not watching',
        'status.found': 'dsh-our-free-model found',
        'status.notFound': 'dsh-our-free-model not found',
        'status.version': 'Version',
        'status.dir': 'Install directory',
        'status.lastAt': 'Last patch',
        'status.lastReason': 'Trigger',
        'status.lastBackup': 'Last backup',
        'patches.title': 'Patch state',
        'patches.applied': 'Applied',
        'patches.pending': 'Pending',
        'patches.unsupported': 'Unsupported (source changed or already fixed upstream)',
        'patches.hint': '"Applied" means the fix is present in the source; "Pending" means you can apply it with the button below.',
        'actions.refresh': 'Refresh',
        'actions.apply': 'Check and apply now',
        'actions.applied': 'Patch applied.',
        'actions.skipped': 'Nothing to patch: all fixes are already applied or upstream fixed.',
        'config.title': 'Options',
        'config.autoApply': 'Apply on startup',
        'config.watch': 'Re-apply when files change (restore after upgrades)',
        'config.target': 'Target directory (empty = auto-detect)',
        'config.save': 'Save',
        'config.saved': 'Saved. The plugin will restart to apply the configuration.',
        'config.restarting': 'Restarting…',
        'error.load': 'Failed to load',
        'error.action': 'Action failed',
      },
    }

    function api(path, options = {}) {
      const base = (() => {
        try { return new URL('api/ofm-freepool-patch', document.baseURI).pathname } catch { return '/api/ofm-freepool-patch' }
      })()
      const timeout = options.timeout ?? 20000
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), timeout)
      return fetch(base + path, {
        method: options.method ?? 'GET',
        headers: { 'content-type': 'application/json' },
        body: options.body === undefined ? undefined : JSON.stringify(options.body),
        signal: controller.signal,
        credentials: 'same-origin',
      }).then(async (res) => {
        const text = await res.text()
        let data = {}
        try { data = text ? JSON.parse(text) : {} } catch { data = { error: text.slice(0, 200) } }
        if (!res.ok) throw new Error(data.error || `${res.status}`)
        return data
      }).finally(() => clearTimeout(timer))
    }

    const CSS = `
.ofp_root { display: flex; flex-direction: column; gap: 16px; padding: 4px 2px 32px; font-size: 13px; color: var(--dsw-alias-label-primary, inherit); }
.ofp_card { background: var(--dsw-alias-bg-layer-1, rgba(255,255,255,.04)); border: 1px solid var(--dsw-alias-border-l1, rgba(255,255,255,.10)); border-radius: 12px; padding: 14px 16px; }
.ofp_title { font-size: 16px; font-weight: 600; margin: 0 0 4px; }
.ofp_sub { color: var(--dsw-alias-label-secondary, #9aa0a6); margin: 0 0 10px; line-height: 1.5; }
.ofp_row { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; }
.ofp_badge { display: inline-flex; align-items: center; gap: 6px; padding: 2px 10px; border-radius: 999px; font-size: 12px; border: 1px solid var(--dsw-alias-border-l1, rgba(255,255,255,.15)); }
.ofp_badge.ok { color: var(--dsw-alias-state-success-primary, #34d399); border-color: color-mix(in srgb, var(--dsw-alias-state-success-primary, #34d399) 45%, transparent); }
.ofp_badge.bad { color: var(--dsw-alias-state-error-primary, #f87171); border-color: color-mix(in srgb, var(--dsw-alias-state-error-primary, #f87171) 45%, transparent); }
.ofp_badge.warn { color: var(--dsw-alias-state-warn-primary, #fbbf24); border-color: color-mix(in srgb, var(--dsw-alias-state-warn-primary, #fbbf24) 45%, transparent); }
.ofp_badge.idle { color: var(--dsw-alias-label-secondary, #9aa0a6); }
.ofp_grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(160px, 1fr)); gap: 10px; margin-top: 10px; }
.ofp_stat { background: var(--dsw-alias-bg-layer-2, rgba(255,255,255,.03)); border: 1px solid var(--dsw-alias-border-l1, rgba(255,255,255,.08)); border-radius: 10px; padding: 10px 12px; }
.ofp_stat .k { font-size: 11px; color: var(--dsw-alias-label-secondary, #9aa0a6); margin-bottom: 3px; }
.ofp_stat .v { font-size: 13px; font-weight: 600; word-break: break-all; }
.ofp_stat .v.small { font-size: 11px; font-weight: 500; }
.ofp_btn { appearance: none; border: 1px solid var(--dsw-alias-border-l2, rgba(255,255,255,.18)); background: var(--dsw-alias-bg-layer-2, rgba(255,255,255,.05)); color: inherit; border-radius: 8px; padding: 6px 12px; font-size: 12px; cursor: pointer; }
.ofp_btn:hover { background: var(--dsw-alias-bg-overlay, rgba(255,255,255,.10)); }
.ofp_btn:disabled { opacity: .5; cursor: default; }
.ofp_btn.primary { background: var(--dsw-alias-brand-primary, #4f8cff); color: #fff; border-color: transparent; }
.ofp_field { display: flex; flex-direction: column; gap: 4px; margin-top: 10px; }
.ofp_field label { font-size: 12px; color: var(--dsw-alias-label-secondary, #9aa0a6); }
.ofp_field input { background: var(--dsw-alias-bg-layer-2, rgba(255,255,255,.04)); border: 1px solid var(--dsw-alias-border-l1, rgba(255,255,255,.12)); border-radius: 8px; padding: 7px 10px; color: inherit; font-size: 13px; }
.ofp_check { display: flex; align-items: center; gap: 8px; margin-top: 8px; font-size: 13px; }
.ofp_err { color: var(--dsw-alias-state-error-primary, #f87171); font-size: 12px; }
.ofp_ok { color: var(--dsw-alias-state-success-primary, #34d399); font-size: 12px; }
.ofp_hint { font-size: 12px; color: var(--dsw-alias-label-secondary, #9aa0a6); margin: 0; }
.ofp_sectionTitle { font-size: 13px; font-weight: 600; margin: 0 0 6px; }
.ofp_list { display: flex; flex-direction: column; gap: 6px; margin-top: 8px; }
.ofp_item { display: flex; justify-content: space-between; align-items: center; gap: 10px; padding: 8px 10px; border: 1px solid var(--dsw-alias-border-l1, rgba(255,255,255,.08)); border-radius: 8px; background: var(--dsw-alias-bg-layer-2, rgba(255,255,255,.02)); }
.ofp_item .name { font-size: 12px; word-break: break-all; }
`

    function patchLabel(patch, t) {
      if (patch.state === 'applied') return { cls: 'ok', text: t('patches.applied') }
      if (patch.state === 'pending') return { cls: 'warn', text: t('patches.pending') }
      if (patch.state === 'unsupported') return { cls: 'idle', text: t('patches.unsupported') }
      return { cls: 'idle', text: String(patch.state) }
    }

    function SettingsPage(props) {
      const t = props.t ?? (key => DICT.en[key] ?? key)
      const locale = props.locale ?? 'en'
      const [status, setStatus] = useState(null)
      const [config, setConfig] = useState(null)
      const [busy, setBusy] = useState('')
      const [message, setMessage] = useState(null)
      const [error, setError] = useState(null)

      const load = useCallback(async () => {
        try {
          const data = await api('/status')
          setStatus(data)
          setConfig(data.config)
          setError(null)
        } catch (err) {
          setError(`${t('error.load')}: ${err.message}`)
        }
      }, [])

      useEffect(() => { void load() }, [load])

      const applyNow = async () => {
        setBusy('apply')
        setMessage(null)
        setError(null)
        try {
          const data = await api('/apply', { method: 'POST', body: {} })
          setStatus(prev => prev ? { ...prev, target: data.target, state: data.state } : prev)
          setMessage(data.applied?.length > 0 ? `${t('actions.applied')} (${data.applied.join(', ')})` : t('actions.skipped'))
        } catch (err) {
          setError(`${t('error.action')}: ${err.message}`)
        } finally {
          setBusy('')
        }
      }

      const saveConfig = async () => {
        if (!config) return
        setBusy('save')
        setMessage(null)
        setError(null)
        try {
          const data = await api('/config', { method: 'POST', body: config })
          setMessage(data.changed ? t('config.saved') : t('config.restarting'))
        } catch (err) {
          setError(`${t('error.action')}: ${err.message}`)
        } finally {
          setBusy('')
        }
      }

      const setCfg = (key, value) => setConfig(prev => ({ ...(prev ?? {}), [key]: value }))

      const target = status?.target ?? null
      const found = Boolean(target?.found)
      const watching = Boolean(status?.watching)
      const patchTitle = (patch) => {
        const zh = locale.startsWith('zh')
        return patch.title?.[zh ? 'zh' : 'en'] ?? patch.title?.en ?? patch.title?.zh ?? patch.id
      }

      return h('div', { className: 'ofp_root' },
        h('style', { dangerouslySetInnerHTML: { __html: CSS } }),
        h('div', { className: 'ofp_card' },
          h('h2', { className: 'ofp_title' }, t('title')),
          h('p', { className: 'ofp_sub' }, t('subtitle')),
          h('div', { className: 'ofp_row' },
            h('span', { className: `ofp_badge ${found ? 'ok' : 'bad'}` }, found ? t('status.found') : t('status.notFound')),
            h('span', { className: `ofp_badge ${watching ? 'ok' : 'idle'}` }, watching ? t('status.watching') : t('status.notWatching')),
          ),
          h('div', { className: 'ofp_grid' },
            h('div', { className: 'ofp_stat' }, h('div', { className: 'k' }, t('status.version')), h('div', { className: 'v' }, String(target?.version ?? '—'))),
            h('div', { className: 'ofp_stat' }, h('div', { className: 'k' }, t('status.dir')), h('div', { className: 'v small' }, String(target?.dir ?? '—'))),
            h('div', { className: 'ofp_stat' }, h('div', { className: 'k' }, t('status.lastAt')), h('div', { className: 'v small' }, String(status?.state?.lastAt ?? '—'))),
            h('div', { className: 'ofp_stat' }, h('div', { className: 'k' }, t('status.lastReason')), h('div', { className: 'v small' }, String(status?.state?.lastReason ?? '—'))),
          ),
          status?.state?.lastBackup ? h('div', { className: 'ofp_grid' },
            h('div', { className: 'ofp_stat' }, h('div', { className: 'k' }, t('status.lastBackup')), h('div', { className: 'v small' }, String(status.state.lastBackup))),
          ) : null,
          h('div', { className: 'ofp_row', style: { marginTop: 12 } },
            h('button', { className: 'ofp_btn', onClick: () => void load(), disabled: Boolean(busy) }, t('actions.refresh')),
            h('button', { className: 'ofp_btn primary', onClick: () => void applyNow(), disabled: Boolean(busy) }, t('actions.apply')),
          ),
          error ? h('div', { className: 'ofp_err', style: { marginTop: 8 } }, error) : null,
          message ? h('div', { className: 'ofp_ok', style: { marginTop: 8 } }, message) : null,
        ),
        h('div', { className: 'ofp_card' },
          h('div', { className: 'ofp_sectionTitle' }, t('patches.title')),
          h('p', { className: 'ofp_hint' }, t('patches.hint')),
          h('div', { className: 'ofp_list' },
            (target?.patches ?? []).map(patch => {
              const badge = patchLabel(patch, t)
              return h('div', { key: patch.id, className: 'ofp_item' },
                h('span', { className: 'name' }, patchTitle(patch)),
                h('span', { className: `ofp_badge ${badge.cls}` }, badge.text),
              )
            }),
          ),
        ),
        h('div', { className: 'ofp_card' },
          h('div', { className: 'ofp_sectionTitle' }, t('config.title')),
          h('label', { className: 'ofp_check' },
            h('input', { type: 'checkbox', checked: config?.autoApply !== false, onChange: e => setCfg('autoApply', e.target.checked) }),
            t('config.autoApply'),
          ),
          h('label', { className: 'ofp_check' },
            h('input', { type: 'checkbox', checked: config?.watch !== false, onChange: e => setCfg('watch', e.target.checked) }),
            t('config.watch'),
          ),
          h('div', { className: 'ofp_field' },
            h('label', null, t('config.target')),
            h('input', { value: config?.target ?? '', onChange: e => setCfg('target', e.target.value) }),
          ),
          h('div', { className: 'ofp_row', style: { marginTop: 12 } },
            h('button', { className: 'ofp_btn primary', onClick: () => void saveConfig(), disabled: Boolean(busy) }, t('config.save')),
          ),
        ),
      )
    }

    function apply(ctx) {
      const t = ctx.locale.bind(NS)
      ctx.effect(() => ctx.locale.register(NS, { zh: DICT.zh, en: DICT.en }), 'ofm-freepool-patch: locale')
      ctx.slots.inject('settings.section', () => ctx.slots.register({
        name: 'settings.section',
        id: 'ofm-freepool-patch',
        order: 37,
        label: () => t('nav'),
        locale: NS,
      }, props => h(SettingsPage, Object.assign({}, props, { t, locale: localeTag(ctx), ctx }))))
    }

    exports.name = 'ofm-freepool-patch'
    exports.inject = ['slots', 'locale']
    exports.apply = apply
    return module.exports
  },
})
