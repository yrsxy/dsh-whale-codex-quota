# 鲸鱼气泡 · Codex 额度

在鲸鱼那只气泡的右上角叠一个同风格的小气泡，只显示 Codex 订阅的剩余额度：5 小时与每周，各带重置倒计时。原来的气泡不动，也不加别的东西。

![鲸鱼气泡右上角的小 Codex 气泡](docs/preview.svg)

## 使用

1. 启用 `dsh-whale-widget`、`dsh-codex-subscription` 和本插件，并在 Codex 订阅插件里登录。
2. 启动 DSH。小气泡会自己出现在原气泡右上角，随原气泡一起弹出、收起、被按下。

额度读不到时显示 `--`，不会编数字。

## 边界

- 只取 Codex 的主额度（5 小时 / 每周），其他窗口不显示。
- 挂在 `dsh-whale-widget` 的气泡挂件上，鲸鱼改了挂件结构就得跟着更新。
- 自己的 HTTP 路由（配置 / 脚本 / 额度）都要过宿主准入：DSH `0.3` 起由宿主在进 handler 前按 `webserver/authorize` 判定，路由显式声明 `auth: 'required'`；`0.2.x` 没有这层，插件主动问 `connection.requestRejection`，跨站或未认证拿到 401/403。插件自己再叠一道：只认本机、页面地址取 `location.origin`、Service Worker / 扩展发起的不放行，额度路由还要一张启动时生成的能力票。

针对 DSH `0.2.2-rc.5`–`0.3.0-rc.1`、鲸鱼 `0.4.2`、Codex 订阅 `3.2.29` 编写。
