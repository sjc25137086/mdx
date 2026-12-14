# 来源与本站改动

- 浏览器前端和 IKEMEN GO WASM 桥接：https://github.com/Nawaf-AlHussain/FightingGameEngine-Web ，导入 main 对应提交 488409b6a0289e7ec604708ed0d46f5c6fff0bbb（2026-11-27）。保留上游架构、引擎文件及原有注释。
- 当前经典像素人物（清单 v11）：草薙京来自 https://github.com/GDxU/mugen-kyo （fa8c7a8aae9e7aeb63584a83538ee750d3062bb6）；八神、红丸、千鹤来自 https://github.com/humbertodias/kof （e58e9c863405aff24d4edf604187cd49cedcf018）；特瑞来自 https://github.com/ixnaydk/MUGEN-terry （10def1d1d5f5573c4cf12eb93646985567be0dbc）；洛克来自 https://github.com/ixnaydk/MUGEN-rock （7e708bef71a7b9b577baa2926afdc6ddb0949279）。原作者信息保留在定义文件，草薙京仓库 LICENSE 也随包保留。
- 早期 v9 重型包来自 AshKusa/Mugen-KOF-H（2e85297f38037c5122444fbb2665ac1b65e1b507），已移至本机受限备份；现用目录不再保留该包。
- 教堂场景与背景音乐：https://github.com/humbertodias/kof ，提交 e58e9c863405aff24d4edf604187cd49cedcf018。音乐随场景预载，路径适配为 stages/OST_XI02.ogg。

这是社区角色组成的同人版本。公开仓库和可下载资源本身不代表所有人物、美术、音频都采用统一开源许可；引擎与内容来源分别保留，后续发行或替换资源时应核对各自说明。

本站增加中文联机主流程、同源资源、两人 WSS 内存中继和部署配置。修复分组消息竞争、对局参数被清除导致重启及旧中文编码导致文件找不到的问题。默认隐藏诊断，?diag=1 可查看桥接信息。保留浏览器 IndexedDB 资源缓存，不连接玩家数据库。

二进制资源保持原字节；文本转 UTF-8，部分定义增加目录同名入口或修正资源路径。最终摘要在 public/roster/SOURCE.json，运行说明见项目根 docs/operations.md。

早期 v9 包依赖整合包的组队管理器：站立时依据 var(1)/fvar 控制出战状态，缺少管理器会锁住所有普通操作。本站在本体的站立状态里设置单角色出战标志，并在原站立控制器结束后恢复可操作控制；只在 RoundState=2 且非 helper 时生效，保留受击与招式状态的控制权。准备脚本保留 Statedef 的 type/physics 等头部属性，再插入控制器，避免破坏 MUGEN 文法。

同时修复缓存版本校验：角色/场景列表、下载防重、赛前检查、最终 VFS 注入都校验当前清单版本，无版本戳旧缓存视为过期。现用清单已升至 v11。只看文件名和输入流增长不足以验证可玩性；真实浏览器测试现在先确认回合计时器运行，再检查按键引起的空间变化。

当前轻量包保留原图像、调色板和音频字节，排除上游历史备份及电子表格。补齐局部 common1_small.cns，校正 Linux 文件名大小写，统一基础体力 1000。草薙京原默认开关强制 AI 接管，改为仅 AILevel>0 时启用；千鹤旧 print 调试控制器映射为 DisplayToClipboard，保留触发器内变量赋值。HUD 使用正常人物名。六名人物共约 30.8 MB，人物加场景约 33.1 MB，完整发布静态资源约 96.7 MB。

准备入口为根 scripts/prepare-kof-assets.py，实际实现 scripts/prepare-kof-lite.py；默认生成 dist/kof-roster-next，不覆盖现用目录。备份现用 roster 后再将验证过的候选切入 apps/kof-game/public/roster。全包 141 个文件已按固定提交重新生成并逐一比对一致。

## 2026-11-29 帧调度兼容补丁

浏览器后端名称 `WebGL 2` 未命中引擎 `await()` 的 `OpenGL` 前缀判断，因而绕过已有 `Window.SwapBuffers()` / requestAnimationFrame，落入空的渲染器 `Await()`。同机两端对照中，旧版虽然每秒提交约 42 张画面，浏览器刷新回调只有约 1.1～1.4 次，最长间隔 2.45 秒；恢复逐帧让出执行权后该长停顿消失。只看输入字节或绘制计数不能判断实际流畅度。

`scripts/patch-kof-frame-pacing.py` 对固定 SHA-256 的 WASM 在偏移 16449657 将七字节分类标签等长替换为 `OpenGL2`，使现有浏览器帧等待路径生效。该补丁未升级 Go 引擎，也未改指令、人物规则和画质。脚本可重复运行，拒绝任何未知二进制；原件在根 backups/changes/kof-frame-pacing-20261129。gzip 使用固定 mtime 重新生成，与原始 WASM 解压后一致。

原始 SHA-256：`66b4165cfb44a6f876b9ccaed52c85632d011fc28b45c7920983fb5aafc8f0ad`；修复后：`a57d1405e92dac75ffa1ae98aaaeee36899090f407d7e9e6a56c4fed4e2b45bf`。以后换引擎必须重新核对源代码与帧等待，不能放宽摘要检查。

代码依据见 [energyjp/ikemen-go-web system.go](https://github.com/energyjp/ikemen-go-web/blob/ed4f0c5c9603b951712b08324db9e80d0afe49f3/src/system.go)、[render_webgl.go](https://github.com/energyjp/ikemen-go-web/blob/ed4f0c5c9603b951712b08324db9e80d0afe49f3/src/render_webgl.go) 和 [system_js.go](https://github.com/energyjp/ikemen-go-web/blob/ed4f0c5c9603b951712b08324db9e80d0afe49f3/src/system_js.go)。这些链接用于解释调度路径，不能当作现有 Go 1.21.13 二进制的完整可复现源版本。

引擎清单增加独立 `engineStamp`，只刷新 WASM 缓存，并纳入联机 Build ID；人物清单仍是 v11，未改动的 UI、音频和人物缓存继续复用。性能面板改为统计默认 framebuffer 的最终画面提交，另在联机回归中测独立 rAF 链，分别检查绘制速度与浏览器显示机会。详细证据见根 docs/records/kof-frame-pacing-verification.json。


## 2026-11-29 本站公开房间大厅

新增本站 RoomLobby、只读房间 API 与 Nginx 代理，默认通过列表创建/加入；不再展示邀请码入口，旧邀请链接继续兼容。房间仍为两人内存房，保留原可靠输入字节流、构建/内容摘要、选人和重赛逻辑。加入原生密码对话框、手机列表优先布局，列表请求在离开大厅后停止。

bridge 的 openRoom 与旧入口复用同一 WSS 建连函数，增加房间确认超时、取消 Promise 和过期连接隔离。新页面使用带 room-lobby-1 版本的脚本 URL，以免返回用户命中不包含新 API 的旧缓存。未修改 WASM、人物、画质或帧调度补丁；源码/验证/上线记录见根 docs/records/kof-room-lobby-verification.json。


## 2026-11-29 浏览器会话与运行时本地补丁

本站在play/page.tsx改为异步实例化缓存模块，增加角色/阶段/局序号及双端准备屏障，协议版本为modaoxuan-session-2。public/game/wasm_exec.js额外维护每个Go实例的浏览器资源归属、释放和晚回调守卫；它是已定制的源码资产，不要用Go发行版原文件直接覆盖。全局rAF钩子须保留网页UI/另一实例的调度，绘制热路径不能全量记录资源。

浏览器bridge/runtime脚本以session-2查询版本更新；bridge哈希纳入协议版本，新旧网页拒绝混用。WASM二进制/gzip、game.pak、人物v11及各摘要均未修改；不通过资源清单stamp变更强制重下人物。单元、构建与连续三局/退出实际验证记录在根docs/records/kof-session-fix-verification.json。
