/**
 * OFM Free-Pool Patch — plugin entry (Host half).
 *
 * Keeps the free-pool fixes for `dsh-our-free-model` applied to the installed
 * package: once at startup, after every change to its sources (an in-app
 * upgrade rewrites `src/core.js` and would otherwise drop the fixes), and from
 * the settings page. Backups of the original `core.js` are kept under
 * `~/.dsh/ofm-freepool-patch/backups/`, and every patch is recognised
 * semantically so a hand-patched install or an upstream release that already
 * fixes the issue is left untouched.
 *
 * Configuration: `autoApply` (patch when the host loads), `watch` (re-apply
 * when the package files change), and an optional `target` directory override
 * for a non-standard install.
 *
 * No third-party dependencies.
 */

import fs from 'node:fs'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { PATCHES, inspectSource, applyPatches } from './patches.js'

export const name = 'ofm-freepool-patch'
export const inject = []

const TARGET_PACKAGE = 'dsh-our-free-model'
const DEFAULTS = { autoApply: true, watch: true, target: '' }

const STATE_ROOT = path.join(os.homedir(), '.dsh', 'ofm-freepool-patch')
const STATE_FILE = path.join(STATE_ROOT, 'state.json')
const BACKUP_DIR = path.join(STATE_ROOT, 'backups')
const MAX_HISTORY = 20
const MAX_BACKUPS = 8

function normalizeSettings(raw, base = DEFAULTS) {
  const source = raw && typeof raw === 'object' ? raw : {}
  const target = typeof source.target === 'string' ? source.target.trim() : base.target
  return {
    autoApply: typeof source.autoApply === 'boolean' ? source.autoApply : base.autoApply,
    watch: typeof source.watch === 'boolean' ? source.watch : base.watch,
    target: target.length <= 500 ? target : base.target,
  }
}

function expandHome(input) {
  const text = String(input ?? '').trim()
  if (text === '~') return os.homedir()
  if (text.startsWith('~/')) return path.join(os.homedir(), text.slice(2))
  return text
}

function candidateDirs(settings) {
  const out = []
  if (settings.target !== '') out.push(expandHome(settings.target))
  const profilesRoot = path.join(os.homedir(), '.dsh', 'profiles')
  let names = []
  try {
    names = fs.readdirSync(profilesRoot, { withFileTypes: true })
      .filter(entry => entry.isDirectory())
      .map(entry => entry.name)
  } catch { /* no profiles yet */ }
  names.sort((a, b) => (a === 'desktop' ? -1 : b === 'desktop' ? 1 : a.localeCompare(b)))
  for (const profile of names) {
    out.push(path.join(profilesRoot, profile, 'packages', TARGET_PACKAGE))
    out.push(path.join(profilesRoot, profile, 'node_modules', TARGET_PACKAGE))
  }
  return out
}

function resolveTargetDir(settings) {
  for (const candidate of candidateDirs(settings)) {
    try {
      const real = fs.realpathSync(candidate)
      if (!fs.statSync(real).isDirectory()) continue
      if (!fs.existsSync(path.join(real, 'package.json'))) continue
      return real
    } catch { /* try the next candidate */ }
  }
  return null
}

function unsupportedPatches() {
  return PATCHES.map(patch => ({ id: patch.id, title: patch.title, state: 'unsupported' }))
}

async function readTarget(settings) {
  const dir = resolveTargetDir(settings)
  if (dir === null) {
    return { found: false, dir: null, version: null, coreFile: null, mtimeMs: null, patches: unsupportedPatches(), error: null }
  }
  const coreFile = path.join(dir, 'src', 'core.js')
  let version = null
  try {
    version = JSON.parse(await fsp.readFile(path.join(dir, 'package.json'), 'utf8')).version ?? null
  } catch { /* leave version null */ }
  try {
    const source = await fsp.readFile(coreFile, 'utf8')
    const stat = await fsp.stat(coreFile)
    return { found: true, dir, version, coreFile, mtimeMs: stat.mtimeMs, patches: inspectSource(source), error: null }
  } catch (error) {
    return { found: true, dir, version, coreFile, mtimeMs: null, patches: unsupportedPatches(), error: String(error?.message ?? error) }
  }
}

async function readState() {
  try {
    const raw = JSON.parse(await fsp.readFile(STATE_FILE, 'utf8'))
    return {
      applied: Array.isArray(raw.applied) ? raw.applied : [],
      history: Array.isArray(raw.history) ? raw.history : [],
      lastAt: raw.lastAt ?? null,
      lastReason: raw.lastReason ?? null,
      lastVersion: raw.lastVersion ?? null,
      lastDir: raw.lastDir ?? null,
      lastBackup: raw.lastBackup ?? null,
    }
  } catch {
    return { applied: [], history: [], lastAt: null, lastReason: null, lastVersion: null, lastDir: null, lastBackup: null }
  }
}

async function writeState(state) {
  await fsp.mkdir(STATE_ROOT, { recursive: true })
  const tmp = `${STATE_FILE}.tmp`
  await fsp.writeFile(tmp, JSON.stringify(state, null, 2), 'utf8')
  await fsp.rename(tmp, STATE_FILE)
}

async function saveBackup(coreFile, source) {
  await fsp.mkdir(BACKUP_DIR, { recursive: true })
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const file = path.join(BACKUP_DIR, `core-${stamp}.js`)
  await fsp.writeFile(file, source, 'utf8')
  try {
    const existing = (await fsp.readdir(BACKUP_DIR)).filter(entry => entry.startsWith('core-') && entry.endsWith('.js')).sort()
    for (const stale of existing.slice(0, Math.max(0, existing.length - MAX_BACKUPS))) {
      try { await fsp.unlink(path.join(BACKUP_DIR, stale)) } catch { /* best effort */ }
    }
  } catch { /* pruning is best effort */ }
  return file
}

function readJsonBody(req, limit = 32 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0
    let settled = false
    const chunks = []
    const fail = error => {
      if (settled) return
      settled = true
      reject(error)
    }
    req.on('data', chunk => {
      if (settled) return
      size += chunk.length
      if (size > limit) {
        fail(new Error('request body too large'))
        try { req.destroy() } catch { /* ignore */ }
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      if (settled) return
      settled = true
      if (size === 0) return resolve({})
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))) } catch { reject(new Error('invalid JSON body')) }
    })
    req.on('error', fail)
  })
}

export function apply(ctx, config = {}) {
  const logger = ctx.logger ?? console
  let settings = normalizeSettings(config, DEFAULTS)
  let disposed = false
  let inFlight = null
  let lastError = null
  let watcher = null
  let watchRetry = null
  let applyTimer = null

  async function applyNow(reason) {
    if (inFlight !== null) return inFlight
    inFlight = (async () => {
      const target = await readTarget(settings)
      if (!target.found || target.coreFile === null) {
        return { ok: false, reason, applied: [], backup: null, target, error: 'dsh-our-free-model package not found' }
      }
      let source
      try {
        source = await fsp.readFile(target.coreFile, 'utf8')
      } catch (error) {
        return { ok: false, reason, applied: [], backup: null, target, error: `cannot read ${target.coreFile}: ${String(error?.message ?? error)}` }
      }
      const pending = inspectSource(source).filter(patch => patch.state === 'pending')
      if (pending.length === 0) {
        const patches = inspectSource(source)
        return { ok: true, reason, applied: [], skipped: true, backup: null, target: { ...target, patches } }
      }
      const backup = await saveBackup(target.coreFile, source)
      const patched = applyPatches(source)
      if (patched.applied.length === 0) {
        return { ok: false, reason, applied: [], backup, target, error: 'patch definitions did not match the installed source' }
      }
      await fsp.writeFile(target.coreFile, patched.source, 'utf8')
      const state = await readState()
      const at = new Date().toISOString()
      const next = {
        applied: [...new Set([...state.applied, ...patched.applied])],
        history: [...state.history.slice(-(MAX_HISTORY - 1)), { at, reason, applied: patched.applied, version: target.version }],
        lastAt: at,
        lastReason: reason,
        lastVersion: target.version,
        lastDir: target.dir,
        lastBackup: backup,
      }
      await writeState(next)
      return { ok: true, reason, applied: patched.applied, backup, target: { ...target, patches: patched.patches } }
    })().catch(error => {
      lastError = String(error?.message ?? error)
      logger.warn?.(`ofm-freepool-patch: apply failed: ${lastError}`)
      return { ok: false, reason, applied: [], backup: null, target: null, error: lastError }
    }).finally(() => { inFlight = null })
    return inFlight
  }

  function scheduleApply(reason, delayMs = 800) {
    if (disposed) return
    if (applyTimer !== null) return
    applyTimer = setTimeout(() => {
      applyTimer = null
      if (disposed) return
      void applyNow(reason).then(result => {
        if (result.ok && result.applied.length > 0) {
          logger.info?.(`ofm-freepool-patch: re-applied ${result.applied.join(', ')} to ${result.target?.dir ?? TARGET_PACKAGE} (${reason})`)
        } else if (!result.ok && result.error) {
          lastError = result.error
          logger.warn?.(`ofm-freepool-patch: ${result.error}`)
        }
      })
    }, delayMs)
    applyTimer.unref?.()
  }

  function closeWatcher() {
    if (watcher !== null) {
      try { watcher.close() } catch { /* already closed */ }
      watcher = null
    }
  }

  function ensureWatcher() {
    if (disposed || !settings.watch || watcher !== null) return
    const dir = resolveTargetDir(settings)
    if (dir === null) {
      if (watchRetry === null) {
        watchRetry = setTimeout(() => {
          watchRetry = null
          ensureWatcher()
        }, 30000)
        watchRetry.unref?.()
      }
      return
    }
    try {
      watcher = fs.watch(dir, { recursive: true }, (_eventType, filename) => {
        const name = String(filename ?? '')
        if (name !== '' && !name.endsWith('core.js')) return
        scheduleApply('watch')
      })
      watcher.on('error', error => {
        lastError = `watcher: ${String(error?.message ?? error)}`
        logger.warn?.(`ofm-freepool-patch: ${lastError}`)
        closeWatcher()
        if (!disposed) {
          watchRetry = setTimeout(() => {
            watchRetry = null
            ensureWatcher()
          }, 5000)
          watchRetry.unref?.()
        }
      })
    } catch (error) {
      lastError = `watcher: ${String(error?.message ?? error)}`
      logger.warn?.(`ofm-freepool-patch: ${lastError}`)
    }
  }

  ctx.effect(() => {
    const boot = setTimeout(() => {
      if (disposed) return
      if (settings.autoApply) {
        void applyNow('startup').then(result => {
          if (result.ok && result.applied.length > 0) {
            logger.info?.(`ofm-freepool-patch: applied ${result.applied.join(', ')} to ${result.target?.dir ?? TARGET_PACKAGE}`)
          } else if (!result.ok && result.error) {
            lastError = result.error
            logger.warn?.(`ofm-freepool-patch: ${result.error}`)
          }
        })
      }
      ensureWatcher()
    }, 1200)
    boot.unref?.()
    return () => {
      disposed = true
      clearTimeout(boot)
      if (applyTimer !== null) { clearTimeout(applyTimer); applyTimer = null }
      if (watchRetry !== null) { clearTimeout(watchRetry); watchRetry = null }
      closeWatcher()
    }
  }, 'ofm-freepool-patch: startup + watch')

  async function api(req, res) {
    const url = new URL(req.url ?? '/', 'http://localhost')
    const marker = '/api/ofm-freepool-patch'
    const markerAt = url.pathname.indexOf(marker)
    const apiPrefix = markerAt >= 0 ? url.pathname.slice(0, markerAt + marker.length) : marker
    const routePath = url.pathname.slice(markerAt >= 0 ? apiPrefix.length : 0).replace(/\/+$/, '') || '/'
    const method = String(req.method ?? 'GET').toUpperCase()
    const send = (status, payload) => {
      res.writeHead(status, {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'no-store',
      })
      res.end(JSON.stringify(payload))
    }
    try {
      if (method === 'GET' && (routePath === '/' || routePath === '/status')) {
        const target = await readTarget(settings)
        return send(200, {
          ok: true,
          target,
          state: await readState(),
          config: settings,
          defaults: DEFAULTS,
          watching: watcher !== null,
          lastError,
          editorAvailable: ctx.get('configEditor') !== undefined && ctx.fiber?.entry !== undefined,
          entryId: ctx.fiber?.entry?.id ?? null,
        })
      }
      if (method === 'POST' && routePath === '/apply') {
        const result = await applyNow('manual')
        lastError = result.ok ? null : (result.error ?? lastError)
        return send(result.ok ? 200 : 500, {
          ok: result.ok,
          applied: result.applied,
          skipped: result.skipped === true,
          backup: result.backup,
          error: result.error ?? null,
          target: await readTarget(settings),
          state: await readState(),
        })
      }
      if (method === 'POST' && routePath === '/config') {
        const body = await readJsonBody(req)
        const next = normalizeSettings(body, settings)
        const changed = next.autoApply !== settings.autoApply
          || next.watch !== settings.watch
          || next.target !== settings.target
        if (!changed) {
          return send(200, { ok: true, changed: false, config: settings })
        }
        const entry = ctx.fiber?.entry
        const editor = ctx.get('configEditor')
        if (entry === undefined || editor === undefined) {
          return send(409, { ok: false, error: 'Configuration cannot be saved in this profile (configEditor unavailable).' })
        }
        await editor.edit(entry, current => ({ ...current, ...next }))
        return send(200, { ok: true, changed: true, restarting: true, config: next })
      }
      return send(404, { ok: false, error: 'not found' })
    } catch (error) {
      logger.warn?.(`ofm-freepool-patch: api error ${method} ${routePath}: ${String(error?.message ?? error)}`)
      try { return send(400, { ok: false, error: String(error?.message ?? error) }) } catch { /* response closed */ }
    }
  }

  ctx.inject(['webServer'], scoped => {
    const server = scoped.webServer
    scoped.effect(
      () => server.register({ kind: 'prefix', path: '/api/ofm-freepool-patch', auth: 'required', handler: api }),
      'ofm-freepool-patch: api routes',
    )
    logger.info?.('ofm-freepool-patch: settings API mounted at /api/ofm-freepool-patch')
  })
}
