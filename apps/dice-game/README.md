# 掷骰子游戏

Node.js + WebSocket 后端与 public/ 原生 HTML/CSS/JS 前端，唯一运行依赖为 ws。

## 当前规则

- 创建昵称，创建或加入 2～10 人的房间，全员准备后由房主开始。
- 当前后端固定 3 轮；每轮每人投一颗骰子，点数 1～6，30 秒未操作自动投掷。
- 欧皇杯三轮总分最大者胜，连续三轮均为 1 点可通杀；黑鬼杯三轮总分最小者胜，连续三轮均为 6 点可通杀。允许并列。
- 昵称更换采用独立编辑入口；保存成功前保留原身份。投掷结果读取服务端 points，不读取旧版三骰数组。

## 目录与运行

- server.js：HTTP、WebSocket、房间和计分逻辑。
- public/：昵称页、房间列表、游戏房间及样式。
- package.json、package-lock.json：应用依赖与锁定版本。

真实服务从本目录运行 `npm ci`、`npm start`；默认端口 3000，可用 PORT 与 ROLL_TIMEOUT_MS 覆盖。运行时会按原逻辑创建 data/players.json，玩家统计持久化，房间存在内存中。

日常验证优先回项目根目录运行 `npm test` 或 `npm run preview:dice`，使用内存数据，不启动真实玩家存储。旧 test-ws.js 已归入 tests/legacy/dice-ws.cjs，仅供参考。

服务端 API 为 POST /api/player、GET/POST /api/rooms、WS /ws?roomId=…&nickname=…；线上由 Nginx 映射到 /dice/。部署与资源路径详见根目录 docs/operations.md。

## 通杀展示与重连

结束表格以服务端 winner 名单高亮，支持通杀覆盖总分及并列获胜。房间会保留 instant、instantWinner，在完整快照与 game_over 中同时下发；刷新或断线重连后仍展示相同通杀说明。新对局会清空旧标记。

重连允许替换已关闭的同名连接，仍在线的重复昵称继续拒绝；重连与新连接共用消息、关闭事件绑定。本次没有调整房间自动解散策略。
