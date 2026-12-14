# TODO — Fighting Game Engine Web

## 轻量资源更换

- [x] 固定四个来源替换为六名经典像素人物，排除历史备份与电子表格。
- [x] 修正 AI 接管与旧调试指令，验证六人真人待机、操作和联机。
- [x] 生产构建与 141 文件重建校验一致。
- [ ] 招式全集、真实手机及手柄依旧按后续需求验证。


## 魔道轩接入（2026-11-29）

- [x] 六名拳皇同人角色、本地资源清单、中文联机入口。
- [x] 两人 WSS、房间密码、人数限制、断线清理和引擎同步。
- [x] 修复分组消息竞争、启动参数丢失和旧中文文件名编码。
- [x] 生产构建、上线、六人开局和手机入口布局检查。
- [ ] 后续按需要验证真实手机触控、手柄、跨地区长时间对战和全部招式。


## PRIMARY GOAL

**Browser-based fighting game platform: IKEMEN GO v2 WASM engine + React UI that handles ALL menus, with the roster streamed from a CDN assets repo and online play over WebRTC P2P.**

## CURRENT STATE (October 28, 2026) — ONLINE PLAY SHIPPED, DOCS REALIGNED

- ✅ Esc is reserved for the site's fight-exit flow (shipped
  `EscOpensMenu=0`; Settings toggle restores the native menu) and the
  Assets manifest casing is aligned with disk (F-006 closed — 6
  characters' CDN downloads no longer 404).
- ✅ Online multiplayer live (Phase 4): WebRTC P2P lockstep over
  `public/game/webrtc.js`, Cloudflare Workers signaling relay + ranked
  queue (`netrelay/cloudflare/`), room codes + QR, build-hash + roster
  fingerprint handshake (mismatched clients are REFUSED, not desynced),
  rematch-in-place, pre-fight RTT pill, mid-fight DC report, weak-link
  strip for slow links, guest stage prefetch, screen Wake Lock.
- ✅ Display ladder complete: TALL 4:3 / FITTED / 3:2 WIDE / 14:9 / 5:3 /
  EXPANDED (classic 4:3) + stage zoom on close action + portrait
  "Game Boy" mode (no landscape locks).
- ✅ Separated UI flow: /lobby → /mode-select (ISSUE 01) → /group-select
  (ISSUE 02) → /local roster (ISSUE 03) → stage select (ISSUE 04) →
  /match-prep → /play. Online rides the same select screens with live
  spectate cursors synced over the bridge (host's pick is flagged).
- ✅ PWA install (address-bar + menu entry), Squadron Comic skin with
  unique ISSUE numbers per screen (05 NETWORK on the netplay overlays),
  transparent character portraits.
- ✅ Demo asset mirror: the demo deployment reads
  `FightingGameEngine/DemoAssets` via the `ASSETS_GH_REPO` env pin in
  `vercel.json` — now a **Marvel-only roster with the full production
  stage set** (87 charsMARVEL characters + portraits; the 71-char DBZ
  `chars/` was removed; all 9 Assets stages + thumbs copied in and
  Masjid_Al_Mustafa removed; manifest at **v5** — `sources`, portrait
  fields, and the per-character `source` field the UI groups by).
  `scripts/sync-demo-assets.py` must NOT be run against it anymore
  without an include-list update — it would re-add the removed DBZ
  `chars/`.
- ✅ Frontend 2.1 complete (spec §56 DoD); 100% 60fps for ALL characters
  incl. heavy DBZ with specials (F-038 spatial grid broad-phase); no
  mid-round GC pauses (F-033); IndexedDB caching (F-037); .pak fast load
  (F-029); 87 characters + 9 stages on the production CDN.
- ✅ Comic Print System v2 (F-042): full-page motion on every chrome
  screen — staggered entrances, ambient print-shop loops, hover/press
  micro-interactions; transform/opacity only, reduced-motion honored.
- ✅ Motion completion pass (F-049): reduced-motion coverage closed
  (wipe sweep, spinner pulse, entrances/pulses), every transform hover
  gated behind (hover: hover) — no sticky lifts on touch — plus motion
  tokens, roster press feedback, settings entrance (dormant until the
  F-041 restore). Audit + 3-context verifier kept in /scripts.
- ✅ Phase 4 hardening batch (Oct 25): mid-fight flow-stall watchdog +
  stream-integrity probes (F-044) and ranked ladder persistence on the
  relay (F-045) — both purely additive; the ladder goes live with one
  `wrangler deploy` and degrades to today's silence until then.
- ✅ 6 game modes all working (VS CPU, VS Player, Training, Arcade,
  Survival, Time Attack). Watch is disabled for the public showcase
  (F-041) — machinery intact; restore = re-add the MODES catalog entry.
- ✅ **This repo (`FightingGameEngine-Demo`) and
  `FightingGameEngine-Web` mirror each other's code byte-for-byte**, with
  ONE deliberate exception: `vercel.json` `env.ASSETS_GH_REPO` — Demo
  pins `FightingGameEngine/DemoAssets`, Web pins `FightingGameEngine/
  Assets` (production). Histories diverge at those commits; never mirror
  that env line between the repos (see AGENT.md).
- ✅ Asset origin is public and now presented as a feature (F-046): the
  manifest `cdnBase`, portrait/stage `<img>` srcs and the network tab all
  carry `cdn.jsdelivr.net/gh/FightingGameEngine/DemoAssets@main/…`, and
  both asset repos are public — audited live; user chose "stay public".
  About gained section 04 "Open by design" linking the repo; Credits
  credit the MUGEN community; `stageThumbUrl` regex made
  repo-name-agnostic.
- ✅ Offline bad-character deep links fail loudly (F-052): P1/P2 manifest
  misses only threw in net mode; offline modes booted the engine at a
  nonexistent path and stranded the player silently. Both throw now —
  BOOT ERROR overlay in every mode. Full deployment stress pass green:
  stale-state matrix, legacy IDB migration, mid-boot reload, 6-way
  concurrent boots, asset sweep, API guards (scripts/stress-deployment.mjs).
- ✅ Returning-player boot crash fixed (F-051): pre-scrub saved configs
  (localStorage `engine-vfs12:save/config.ini`) still name the F-048-deleted
  mascot icons and the engine panics at boot when a WindowIcon open fails.
  vfs.js now aliases any unresolvable `external/icons/*` path to the neutral
  `icon_{256,96,48}.png`; seeded-stale boot verified + control + F-050 9/9.
  Engine-side fix (skip icon on js, neutralize embedded default) deferred to
  the engine rebuild.
- ✅ "Suddenly laggy" investigated + instrumented (F-053): baseline proof
  shows NO regression from the brand-scrub commits (pre-scrub 69f008c
  profiles identically — see FINDINGS). Fight-time is engine-inherent CPU
  (wasm decode/compositing ~65%, Go GC ~10% under GOGC=off). Shipped:
  `?fps=1` fight-perf HUD (5s-FPS pill, p90/gaps/longtask/heap + COPY for
  chat reports), warmup retimed to canvas+8s @ 2 workers (was +2s @ 4 —
  was streaming ~15MB against round-1 fight fetches), stale kfm fixture in
  the boot-death suite fixed. Next diagnostic step: reporter runs ?fps=1.
- ✅ "FPS is low from the start" — fight-time network stalls eliminated
  (F-054): root cause found in the fetch waterfall — the F-053 +8s warmup
  landed INSIDE round 1, and every lazy open BLOCKS the wasm game loop, so
  ~19MB of menu/UI assets + the round-start fight.snd open competed with
  fight-critical fetches for bandwidth/connections on every cold-cache
  visit (stamp bump at F-050, 7-day jsDelivr max-age, new device; the
  1-day Vercel lazy-file cache even made aged returning sessions pay 52
  revalidation roundtrips mid-fight). Shipped: vfs.js engine-vs-background
  fetch priority gate (bg workers yield to engine opens), fight-critical
  fight.snd warmed at vfs-init time (boot's network-idle phase) and exempt
  from the memory cap (retained on the on-demand path anyway), warmup
  queue smallest-first with warmup start retimed +8s → +1s, lazy-file
  cache-control immutable (stamped URLs), [perf] COPY report now carries
  res=/dpr= (settles the "1080p render mode?" question from the paste),
  1080p Settings option labeled "~2.25x heavier per frame". Sandbox floor
  (wasm decode/composite ~36s/45s) unchanged — engine-rebuild item.
  verify-prefetch-gate.mjs added (fight.snd warmed at t≈0.4s, engine opens
  <25ms, warmup progress ≥25 files/40s); fps-hud suite updated.
- [ ] Engine-rebuild perf items (F-053/F-054 deferred): GOGC/GOMEMLIMIT
  tuning review (GC-thrash near the 800/400MiB cap is the leading suspect
  for late-session degradation the sandbox cannot observe), sprite decode
  off the frame hot loop / async file loading (first-visit system.sff open
  at canvas+0.3s still blocks once per session — only an engine-side async
  loader or smaller screenpack moves it), skip WindowIcon on GOOS=js
  (F-051), neutralize embedded defaultConfig.ini icon paths.
- ✅ Engine error popups eliminated (F-050): the wasm panic handler's
  native `alert("I.K.E.M.E.N Error …")` dialog is intercepted on /play
  (module-scope shim) — crashes surface only through the app's own error
  overlay, brand scrubbed. Last branded motif texts ([Infobox Text]
  welcome + def comments + embedded footer-title fallback) neutralized;
  pak stamp now covers lazy bytes so text scrubs actually reach
  returning visitors.
- [ ] Optional brand polish: rename `FightingGameEngine/DemoAssets` →
  `openfighter-assets`. Steps 1–2 of the runbook (FINDINGS F-046) need
  the FightingGameEngine account; the demo-side follow-ups (vercel.json
  env, sync script default, About/README/AGENT names) are one commit
  here.

---

## Phase 0 — Foundation (COMPLETE)

- [x] Build IKEMEN GO v2 WASM from source (energyjp/ikemen-go-web, Go 1.21 + GOEXPERIMENT=arenas)
- [x] Extract engine JS files from WebMUGEN modding kit v1.7
- [x] Copy engine data files from energyjp source
- [x] Set up Next.js project with App Router + TypeScript + Tailwind CSS 4
- [x] Create VFS manifest generator + .pak bundler
- [x] Build `/play` page with WASM loader
- [x] Configure `vercel.json` with WASM MIME type + immutable cache headers
- [x] Deploy to Vercel

---

## Phase 1 — Core Playable (COMPLETE)

- [x] Engine boots via f_quickMatch (bypasses laggy menu)
- [x] Fights run at smooth 60fps using optimized game() path
- [x] React character select (mode, P1/P2, stage, AI level, resolution)
- [x] Player input (WASD/UIO/JKL for P1, arrows/numpad for P2)
- [x] AI opponent (level 1-8)
- [x] .pak bundling + parallel loading
- [x] Immutable caching
- [x] Auto-redirect after fight
- [x] Touch controls for mobile (reads key bindings from config.ini)
- [x] Escape/touch exit to quit fight back to the site

---

## Phase 2 — Asset Pipeline (COMPLETE)

- [x] CDN proxy route (/api/cdn/) — fetches from GitHub raw, serves with CORS
- [x] Character download from CDN (parallel, batched, with progress)
- [x] VFS injection API (ikemenInjectFile / ikemenHasFile)
- [x] Full roster from the Assets manifest on the select screen
- [x] Lenient state controller parsing (F-032 — empty [State] blocks skipped)
- [x] Browser caching of CDN files (force-cache)
- [x] IndexedDB caching of downloaded characters/stages (F-037, transactional)
- [x] Demo asset mirror (`ASSETS_GH_REPO` switch + `scripts/sync-demo-assets.py`)
- [x] Assets manifest casing aligned with disk (F-006 closed — 6 characters
  + 3 portraits were 404ing on case-sensitive CDNs)

---

## Phase 3 — UI Polish (COMPLETE)

- [x] Title/lobby screen (Squadron Comic poster v2)
- [x] Wipe transition between screens
- [x] Character portraits on select screen (transparent PNGs from CDN)
- [x] Settings/options screen — 9-tab React settings menu at /settings,
  all IKEMEN GO config options, keyboard remapping with capture flow
- [x] Mobile responsive UI (tap-to-lock select, touch controls, rotate overlay)
- [x] Keyboard remapping (KEYS tab, capture flow, conflict detection)
- [x] Match-prep screen with real asset readiness (spec §17/§48)
- [x] Progress/results screens with real names + mode rules (spec §21/§22)
- [x] Error/retry affordances on every fetch failure (spec §16/§33)

### Remaining (minor)
- [ ] Move list display (per-character command list)
- [ ] Sound effects for the site UI (engine sounds work; site chrome is silent)

Note: Fight HUD (lifebars/timer/rounds) is rendered natively by the
engine — no site-side overlay is planned.

---

## Phase 4 — Online Multiplayer (SHIPPED — hardening continues)

- [x] WebRTC netplay (`public/game/webrtc.js` — P2P data channels,
  lockstep input stream, STUN + optional TURN via `turn-creds.json`)
- [x] Room/lobby system — signaling relay deployed on Cloudflare Workers
  free tier (`netrelay/cloudflare/worker.js`), short room codes + QR
  scan, in-memory rooms (max 500, 30-min expiry)
- [x] Ranked queue — `?queue=1&build=...` matchmaking bucketed by Build
  ID + netcode so only byte-identical clients pair
- [x] Build ID verification — bridge build-check hash covers shipped
  pack + browser mods + theme + roster manifest fingerprint
  (`engineRosterHash`, cyrb64); mismatched clients are refused at the
  handshake with a hard-refresh message instead of desyncing mid-fight
- [x] Online flow over the site's own select screens — host picks the
  universe, BOTH players pick fighters + stage with live spectate
  cursors ('gcursor'/'scursor' IKWS frames); zero engine-side menus
- [x] Rematch in place (fresh Go runtime + WASM instance from the
  compiled module; REMATCH / CHANGE FIGHTERS / LOBBY panel)
- [x] BACK guard (history guard + themed LEAVE-SESSION confirm +
  beforeunload) and courtesy 'leave' frames on every exit path
- [x] Disconnect handling — pre-fight transport self-heal (pong
  disproof of stale failure latches), guest stage prefetch before 'go',
  Wake Lock across the net flow, weak-link strip vs full DC report
  (flagged-but-alive never walls the fight), mid-fight DC overlay
- [x] Pre-fight RTT pill (netping/netpong every 4s; green ≤70ms /
  royal ≤130 / crimson)

### Remaining (online)
- [x] Desync DETECTION beyond prevention (F-044, site-side half): the
  handshake still refuses mismatched builds up front; mid-fight, a
  flow-stall watchdog now surfaces a previously-flowing input stream
  going silent (~10s) as a non-destructive "FIGHT STALLED" strip, and
  stream-integrity probes cross-check cumulative byte counters between
  peers (a persistent >64KB excess = forked streams, reported to the
  diag overlay, never fatal). A true mid-fight engine STATE-hash compare
  still needs engine-side work — none happened here (no WASM rebuild).
- [x] Ranked ladder persistence (F-045): the relay worker now serves
  `LadderDO` + `/leaderboard/report|player|top` — both peers post
  mirror halves, the match counts only on agreement, disputes and
  replays are refused, orphan halves expire via the DO alarm. Client
  wired via `ladderBase()` (relay origin), with ranked-record readouts
  on the queue and postfight panels. NEEDS `wrangler deploy` (migration
  v2 registers the class); until then the site behaves exactly as
  before — silent skip, both compatibility directions graceful.
- [ ] Full match spectating (IKEMEN rollback supports spectators; today
  only the SELECT screens are spectated live)
- [ ] Remove the old-peer compatibility shims once the fleet is current
  (no-id frames degrade gracefully today)

---

## Phase 5 — Compatibility & Testing (NOT STARTED — needs real hardware)

- [ ] Test all characters from the production Assets repo
  - Categorize: works perfectly / minor glitches / major issues / crashes
  - Document findings in FINDINGS.md
- [ ] Test all stages
- [ ] Test across browsers (Chrome primary; Firefox, Safari, Edge)
- [ ] Test on mobile (Android Chrome, iOS Safari)
- [ ] Performance profiling on mid-range hardware
  - GC pause patterns with `?gctrace=1`
  - Heap profile with `?profile=1` for large rosters

---

## Potential Future Optimizations (researched)

### Tier 1: Safe, build-flag only
- [ ] **PGO (Profile-Guided Optimization)**: capture CPU profile during
  fight, rebuild with `-pgo=profile.pprof`. Go 1.21+ supports this for
  GOOS=js. Expected 5-15% faster hot paths.
- [ ] **`-gcflags="-B"` (disable bounds checks)**: 3-8% in array-heavy
  code. One build flag, no code changes. Low-medium risk.

### Tier 2: Medium effort, medium risk
- [x] ~~Spatial grid broad-phase collision~~ — DONE (F-038, 164ms spikes
  eliminated; the engine WASM already ships it)
- [ ] **sync.Pool for hot allocations**: pool frequently allocated
  structs (helpers, projectiles, explods). Requires a WASM rebuild.

### Tier 3: Confirmed dead ends (don't try)
- [x] ~~WASM SIMD~~: Go compiler doesn't autovectorize. No stable path.
- [x] ~~True multithreading~~: Go GOOS=js is single-threaded. No change as of Go 1.24.
- [x] ~~Web Worker~~: isolates from main thread but doesn't speed up engine.

### Build command with all optimizations (for future rebuilds)
```bash
GOEXPERIMENT=arenas GOWASM=satconv,signext GOOS=js GOARCH=wasm CGO_ENABLED=0 \
  go build -trimpath -pgo=profile.pprof -gcflags="-B" -o bin/ikemen-v2.wasm ./src
```

---

## Key Findings Summary

| ID | Status | Summary |
|----|--------|---------|
| F-006 | ✅ Fixed | Assets manifest casing vs disk — 6 chars' CDN fetches 404'd |
| F-017 | ✅ Breakthrough | IKEMEN GO CLI quick match — no WASM changes to skip menus |
| F-023 | ✅ Fixed | vfs.js Promise cache storm |
| F-025 | ✅ Applied | WASM rebuilt with yield fixes |
| F-028 | ✅ Breakthrough | f_quickMatch works — fights playable |
| F-029 | ✅ Breakthrough | .pak bundling — 1 HTTP request instead of 48 |
| F-032 | ✅ Breakthrough | Lenient state parsing — all chars load |
| F-033 | ✅ Breakthrough | GOGC=off — no mid-round GC pauses |
| F-035 | ✅ Breakthrough | Audio buffer + safety-net GC + GOWASM flags |
| F-037 | ✅ Feature | IndexedDB caching — download-on-select, instant fights |
| F-038 | ✅ Breakthrough | Spatial grid — 164ms spikes eliminated, 100% 60fps |
| F-039 | ✅ Fixed | Dead FILL/16:9 toggle removed (display always fits) |
| F-040 | ✅ Documented | Docs drift — 9 days of shipped work missing from docs |

Full list: FINDINGS.md (F-001 → F-054).

---

## Risks & Unknowns

| Risk | Impact | Mitigation |
|------|--------|------------|
| Go WASM GC pauses on large characters | Frame drops | Tuned (GOGC=off + safety-net GC); F-038 spatial grid |
| jsDelivr rate limiting / caching issues | Download failures | Fallback to raw GitHub; cache-buster bump `.r2` (see character-downloader.ts) |
| Vercel WASM MIME type misconfiguration | Black screen | vercel.json pins `application/wasm`; tested |
| Mobile WebGL2 performance | Sub-60fps | Display ladder + fitted modes; Game Boy portrait mode |
| Some characters incompatible with IKEMEN GO | Crashes | Far more compatible than Dolmexica; log in FINDINGS.md |
| Relay free-tier limits (Cloudflare WS wall-clock) | Queue/room 503s | Rooms expire 30min; ranked queue is bucketed; can move to paid tier |
| Arena stub + rollback memory management | Online desync under pressure | Watch Phase 4 field reports; revisit if reproducible |


## 2026-11-29 帧率排查后续

- [x] 固定版本帧调度兼容补丁、独立 engineStamp 与新旧引擎隔离。
- [x] 真实画面统计、独立 rAF、双端真人操作及公网验证。
- [ ] 后续引擎源码重建应直接修复浏览器 await 分支，并核对当前本地二进制的完整源版本。
- [ ] 冷启动素材解码/WASM 编译和真实手机性能仍需后续优化与设备验证；不承诺任意设备 60 FPS。


## 2026-11-29 房间大厅

- [x] 列表、创建/点击加入、房名/密码、人数/满员和自动关闭。
- [x] 大厅限定轮询、请求中止、旧连接隔离与版本化 bridge 缓存。
- [x] 本机/公网界面、抢座/密码/旧链接、390px 及真实双端对战。
- [x] 仅网页发布保留活跃中继，旧静态资源与连续 WSS 验证。
- [ ] 真实手机硬件、手柄和压力/长期断网仍按后续需要验证。


## 2026-11-29 双标签诊断

- [x] 用无焦点仿真的原生 QA Chrome 复现同窗双标签同步停住，并验证独立可见窗口实际操作。
- [ ] 若继续处理“等待后自动结束”，需单独获取该错误出现时的日志；本次尚未复现，不能标为已修复。


## 2026-11-29 手机画面引导

- [x] 对战内横屏大画面按钮、方向锁说明、接口拒绝/缺失降级、手机大厅提示。
- [x] 构建、7 组回归、手机尺寸与公网放大/横屏/320px 按键边界验证，只更新网页上线。
- [ ] 后续有真实手机时验证 Android/iOS 的系统方向锁、全屏与离开对战释放行为；当前模拟结果不等同真机。


## 2026-11-29 专项审核待修（kof-review.json）

- [x] 线上日志/版本、大厅异常、资源摘要与本机完整首局审核。
- [x] P1：定位并修复原地重赛双方启动失败，验证连续两局及换人。
- [x] P1：go/back/group 等对端消息按角色、阶段、清单和代次验证，阻止并发引擎启动。
- [x] P2：退出时释放旧音频节点和回调，验证结算后错误计数停止增长。
- [x] P2：修复手机退出按钮闭包旧状态，保持转屏不重启引擎。


上述四项已通过本机/公网连续会话并以session-2发布；见根docs/records/kof-session-fix-verification.json。真实设备与长时网络待后续验证。


## 2026-12-02 · 同屏键位

- [x] 左右分区、数字区别名、输入隔离和释放；对战帮助与攻略发布。
- [x] 十二组回归、生产构建及本机/公网双人实际移动攻击。
- [ ] 实体键盘多键冲突与不同键盘手感实机验证。
