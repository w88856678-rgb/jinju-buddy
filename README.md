# 金句 Buddy

工作人员在控台收音、编辑和挑选金句，观众屏接收已点选的内容。待场时 Buddy 在左侧自己玩。在 LED 监看旁点「Buddy 打招呼」，控台立即显示准备状态。待场动作平滑接入原片的走位和挥手，全程 12.76 秒，跟随当前底色或透明叠加设置。两块屏提前载入动作，再按同一时刻起步。点「回到待场」可立即让 Buddy 继续自己玩。点选金句会切到 Buddy 思考、举花出句的画面。大屏与控台监看共用腾讯体两行版式，换句上滚 180 毫秒。每次发送从后台发布算起最多展示 10 秒，最后 200 毫秒淡出。重连按剩余时间显示，总结二维码由工作人员手动切换。

## 打开公网体验

- [体验首页](https://w88856678-rgb.github.io/jinju-buddy/)
- [外部观众屏](https://w88856678-rgb.github.io/jinju-buddy/audience.html)，打开即可看现场金句和 Buddy 动效。控台 LED 监看下可复制同一个「外部观众」链接。
- [工作人员控台](https://w88856678-rgb.github.io/jinju-buddy/?view=control)，在运行后台的 Mac 上打开。
- [完整动效演示](https://w88856678-rgb.github.io/jinju-buddy/#demo)，可随时回看。

开场时保持 Mac 登录、唤醒、联网。Mac 通过 HTTPS 将已点选的画面发至云端。观众页从云端读取当前画面，绘制后回报，Mac 控台可查看回执。两个 GitHub Pages 入口固定。开场前打开投影页，等控台 LED 监看里的每块投影显示「高清就绪」。编号后面的四位代码也显示在投影页的标签标题上。体验场共用每天 24 小时云端收音和 10,000 次金句模型请求，按北京时间零点更新。

## 自己运行

需要 Node.js 22.16 或更高版本。运行 `npm ci`，复制 `.env.example` 为 `.env`，再运行 `npm start`。按示例配置，本机控台位于 `http://127.0.0.1:4195/e/public-demo/control`，观众页位于 `/e/public-demo/stage?look=dark`。控制口令在服务端 `BUDDY_DATA_DIR/<活动编号>/control.key`，默认数据目录为项目的 `data`。

设置 `BUDDY_EVENT_ID=public-demo` 和 `BUDDY_PUBLIC_DEMO=1` 后，访客可直接体验控台。公开体验使用活动目录下独立的 `open-rehearsal` 数据库目录。关闭开关后，控台恢复使用原口令和原活动库。

收音使用服务端腾讯云实时语音识别凭据。金句提炼可通过 `BUDDY_QUOTE_MODEL` 选择 `gpt-6-luna` 或 `hy4-flash`。Luna 通过 OpenAI 官方接口读取服务端 `OPENAI_API_KEY` 或 `~/.config/jinju-buddy/openai-api-key.txt`。Hy4 使用其专属的 `BUDDY_HY4_ENDPOINT` 和 `TOKENLINK_API_KEY`。支持 WebSocket 的 HTTPS 入口可用于外部设备收音。服务器可通过 `BUDDY_FONT_DIR` 使用自己的腾讯体 W3/W7。

## 验证

运行 `npm test` 与 `npm run test:browser`。浏览器用例创建临时活动，覆盖两行排版、Buddy 动效、人工发送、双屏回执、二维码、断线重连和模拟收音。运行 `node test/hd-stage.js` 可验证双屏慢网预加载、高清定帧和收尾时机。
