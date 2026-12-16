# OFM Free-Pool Patch

Keeps the free-pool fixes applied to an installed `dsh-our-free-model` package across upgrades, without manual re-patching.

The Our Free Model plugin ships free-pool bugs that this plugin fixes in place, plus a temporary-hide mechanism for channel models that fail:

1. **A successful turn never clears `stale`.** After an egress change the plugin marks every availability row stale; a real turn that later succeeds writes a fresh result but keeps `stale: true`, and the UI discards stale rows — so models you can actually use keep showing "not probed / unknown".
2. **"Re-probe availability" only probes one model.** The button took `pinned[0]` or the first probeable row and ran with concurrency 1, so the rest of the pool stayed stale and the same row was re-probed every time.
3. **Failed channel models are never marked unavailable.** EAC / Kilo / aggregate / subscription models have no passive probe, so a failed real turn (e.g. `EAC_UPSTREAM_FAILED`) left the card "listed / not tested" and the model stayed selectable. The `channel-mark` patches record a temporary `unavailable` mark (10-minute TTL) that hides the model and shows the failure reason; a successful turn, a successful manual test, or TTL expiry restores it.

This plugin applies both fixes (plus raising probe concurrency to 2) to the installed `src/core.js`, takes a backup first, and re-applies them whenever the file changes — so an in-app upgrade of Our Free Model that overwrites the sources gets the fixes back automatically.

## How it works

- **Semantic patch detection** — each patch is recognised by its source shape, not by a marker. A hand-patched install is detected as applied; an upstream release that already fixes the issue, or that changes the relevant functions, is left untouched and reported as *unsupported*.
- **Startup + watch** — applies pending patches when the host loads and, when `watch` is on, after the package directory changes (debounced). Watching re-applies after an upgrade.
- **Atomic state + backups** — copies the original `core.js` to `~/.dsh/ofm-freepool-patch/backups/` (last 8 kept) before writing, and records apply history in `~/.dsh/ofm-freepool-patch/state.json`.
- **Settings page** — **Settings → OFM Free-Pool Patch** shows target version/directory, per-patch state, the last apply/backup, and lets you apply manually or toggle auto-apply/watch and override the target directory.

## Patches

| id | effect |
| --- | --- |
| `passive-clears-stale` | `recordPassiveResult` drops the `stale` flag on a fresh success |
| `reprobe-covers-pool` | `runProbeRound` targets every probeable free-pool model (or the one passed in) |
| `probe-concurrency-2` | probe concurrency raised from 1 to 2 |
| `channel-mark` | a failed channel-model turn writes a temporary `unavailable` mark (TTL 10 min) with the failure detail; success/TTL clears it; manual-test failures keep the mark |
| `channel-mark-membership` | when every free-lane model is unavailable, marked channel models stay hidden instead of being resurrected |

## Usage

1. Install the bundle and enable it in your DSH profile.
2. It runs automatically: no configuration needed for a standard `~/.dsh/profiles/*/packages/dsh-our-free-model` install.
3. Open **Settings → OFM Free-Pool Patch** to check state or apply immediately.
4. After an Our Free Model upgrade, the watcher re-applies the patches on its own. If you keep Our Free Model's own auto-reload on (its `autoReloadWatch` setting), the upgraded plugin then reloads with the fixes already in place.

## Configuration

The cordis row accepts:

- `autoApply` (default `true`) — patch pending fixes when the host loads.
- `watch` (default `true`) — re-apply when the package files change.
- `target` (default `''`) — explicit package directory; empty auto-detects under `~/.dsh/profiles/`.

## Limitations

- The plugin edits the installed package's source file; a future upstream refactor that moves these functions will show as *unsupported* rather than silently corrupting the file.
- Region-blocked free models (`REGION_BLOCKED`) are not touched by these patches — that is an egress/account issue.

## License

MIT
