# 魔道轩

包含站点首页、攻略与管理后台、图库、脚本资源、随机抽奖以及多个游戏服务。此源码版本不包含运营数据、发布包或生产环境配置。

## 本机启动

使用 Node.js 22.13 或更新版本。在仓库根目录执行以下命令。

```sh
npm install --prefix apps/guides-server --no-package-lock
npm run preview:guides
```

预览只监听本机。终端会打印访问地址和一次性演示账号信息，每次启动使用新的临时数据目录。需要持久化时参阅[后台说明](apps/guides-server/README.md)。

## 游戏与测试

```sh
npm ci --prefix apps/dice-game
npm ci --prefix apps/games-server
npm ci --prefix apps/arcade-server
npm ci --prefix apps/kof-game
npm test
```

首页位于 apps/site。tools 提供预览入口，tests/unit 存放单元测试。集成测试需要自行启动对应的服务，使用 TEST_ORIGIN 指定棋类和骰子联调站点。

## 本地配置

- 将 .env.example 复制为 .env.local。使用 node --env-file=.env.local 加载所需变量，不要提交真实配置。
- 网站备案显示信息由 apps/site/registration.local.json 的 icp 字段提供，文件存在时会公开展示。只填写站点公开信息。
- 在 apps/site/resources 下，将 manifest.example.json 复制为 manifest.json 即可创建空资源清单。脚本发布包和版本清单只在本机维护。使用 scripts/prepare-resources.py 时，通过 --source 指定本地源目录，房间密码由使用者在本机设置。
- 中继允许的来源由 RELAY_ORIGINS 指定，多个来源用逗号分隔。自定义中继地址可写入 apps/kof-game/public/game/netrelay-url.txt，该文件会提供给浏览器。可选的 Cloudflare 配置见[中继说明](apps/kof-game/netrelay/cloudflare/README.md)。
- 可选的格斗发布工作流需要自行配置 GitHub 环境变量与密钥，安装端需在受信任的服务端环境中指定 KOF_RELEASES、KOF_ACTIVE 和 KOF_RELAY 三个绝对路径。打包不需要生产参数。
- 部署脚本、运维文档、历史备份、玩家数据和实际配置都在版本控制之外。新环境需单独配置和备份。

第三方代码和素材的来源及授权范围请查阅各组件附带的许可和来源记录。项目未统一授权第三方内容。
