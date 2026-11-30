# 发布清单 / Publishing checklist

目标：让 `dsh-whale-codex-quota` 出现在 **DSH 插件市场**（[awesome-dsh-plugin](https://awesome-dsh-plugin.com)）里，并且能在 macOS 与 Windows 上用一条命令装上。

## 三条通道

| 通道 | 作用 | 前提 |
|---|---|---|
| **npm** | `dsh plugin add dsh-whale-codex-quota` 秒装；**市场索引只收录 npm 上已有的包** | npm 账号 |
| **GitHub** | 源码托管；也是列表收录的唯一入口（条目里写仓库地址） | 仓库 + topic |
| **awesome-dsh-plugin PR** | 把条目写进市场数据源 | 仓库满 1 天 |

顺序：**先 npm，再 PR**。市场索引从 npm 读版本，只推 GitHub 不会出现在「发现」里。

## 0. 已就绪（本仓库完成）

- [x] `package.json` 声明 `dsh.bundle.patch` → `./cordis.patch.yml`（市场收录硬性要求，只有 `dsh.client` 会被拒）
- [x] 去掉 `private`，补 `license` / `author` / `repository` / `homepage` / `bugs` / `keywords` / `engines`
- [x] `LICENSE`（MIT © 2026 yrsxy）
- [x] `docs/preview.svg`：展示页配图，640×300，内嵌实机截图（WebP data URL，22 kB），无 `<text>`、无脚本、无远程资源
- [x] `docs/DETAIL.md` + `docs/DETAIL.zh.md`：各一行图，`locale/en.json` → `docs/DETAIL.md`、`locale/zh.json` → `docs/DETAIL.zh.md`
- [x] `market/yrsxy__dsh-whale-codex-quota.yml`：PR 用的条目（category `usage`）
- [x] 版本 **0.0.1**（首次发布）；`node --test` 14/14 通过；`npm pack --dry-run` 12 个文件、37.8 kB
- [x] **npm 已发布**（2026-11-28 02:59Z 发布 0.0.1，03:2x 发布 0.0.2；当前 `latest = 0.0.2`）
- [x] **GitHub 仓库已建**：`yrsxy/dsh-whale-codex-quota`（public，2026-11-28T03:21:46Z 创建，main 已推，topics 四个已加）
- [x] **fork 已存在**：`yrsxy/awesome-dsh-plugin`（2026-10-23 建），PR 直接从它拉分支，不用再建

展示页那张图怎么来的：从实机截图裁两块——左边是新小气泡的 1:1 近景（按椭圆遮罩抠出来，避免带进旁边的原气泡），右边是「原气泡 + 小气泡 + 角色」的上下文，两者贴在同色底上，不合成假界面。

## 1. npm 发布

```sh
sudo chown -R $(id -u):$(id -g) ~/.npm   # 本机 ~/.npm 里有 root 文件时会 EPERM；不想动就用 --cache
cd /Users/yangrenshun/Desktop/code/diy/dsh-whale-codex-quota
npm login                                 # 浏览器授权页点 Approve（需先开 2FA）
npm whoami
npm publish --access public
npm view dsh-whale-codex-quota version    # 应输出 0.0.1
```

### 1.1 用令牌直接发（把令牌给我，我来跑）

npm 现在强制 2FA，普通 token 发布时会卡在 OTP。要免交互，去 https://www.npmjs.com/settings/~/tokens 建一个
**Granular Access Token**，权限勾 `Read and write`，勾上 `Bypass 2FA`，只授权这个包（`dsh-whale-codex-quota`）。

拿到后我这样跑，令牌不落盘、不回显：

```sh
NPM_TOKEN=... npm publish --access public \
  --//registry.npmjs.org/:_authToken="$NPM_TOKEN"
npm view dsh-whale-codex-quota version
```

### 1.2 新包首发的「占位版本」不是发错包

首发那一刻 registry 上只会出现一个 **`0.0.0-stage`**：

```
dist-tags.latest = 0.0.0-stage
versions         = ['0.0.0-stage']
description      = Temporary package placeholder for staged publishing
```

这是 npm 的 [staged publishing](https://docs.npmjs.com/staged-publishing/) 机制：包名先被 `0.0.0-stage` 占住，真实版本进暂存区等维护者放行。**这不是失败，也不用重发**，实测约 45 秒后自动放行：

```
dist-tags.latest = 0.0.1
versions         = ['0.0.0-stage', '0.0.1']
```

`0.0.0-stage` 会一直留在 versions 列表里（无害，用户装到的是 `latest`）。若超过几分钟仍是 `0.0.0-stage`，去 npmjs.com 的个人页看 **Staged Packages** 手动批准。`npm` 11.12.1 没有 `npm stage` 子命令，别去试。

## 2. GitHub 仓库

```sh
cd /Users/yangrenshun/Desktop/code/diy/dsh-whale-codex-quota
git init && git add -A
git commit -m "feat: 0.0.1 - Codex quota bubble for dsh-whale-widget"
# 先在网页端建空仓库（不要勾 README / .gitignore）
git remote add origin https://github.com/yrsxy/dsh-whale-codex-quota.git
git branch -M main && git push -u origin main
```

建完必做：仓库页 → 齿轮 → Topics 填 `dsh-plugin`、`deepseek-harness`、`whale-widget`、`codex`。

### 2.1 用令牌建仓库并推（仓库还不存在时需要）

GitHub 的 fine-grained token 需要两项权限：`Administration: write`（建仓库）、`Contents: write`（推代码）。
拿到令牌后可以一条龙完成：

```sh
# 建仓库（私有改公开也行，市场收录要求公开）
curl -sS -X POST https://api.github.com/user/repos \
  -H "Authorization: Bearer $GH_TOKEN" \
  -d '{"name":"dsh-whale-codex-quota","description":"Codex quota bubble for dsh-whale-widget","private":false,"has_issues":true}'

cd /Users/yangrenshun/Desktop/code/diy/dsh-whale-codex-quota
git remote add origin https://github.com/yrsxy/dsh-whale-codex-quota.git    # 已加过会报已存在，可忽略
git push https://x-access-token:$GH_TOKEN@github.com/yrsxy/dsh-whale-codex-quota.git main
```

推完还要在仓库页加 topic（API 也能加：`PUT /repos/yrsxy/dsh-whale-codex-quota/topics`，body `{"names":["dsh-plugin","deepseek-harness","whale-widget","codex"]}`）。


## 3. 提交到 awesome-dsh-plugin

```sh
git clone https://github.com/awesome-dsh-plugin/awesome-dsh-plugin.git
cd awesome-dsh-plugin
cp /Users/yangrenshun/Desktop/code/diy/dsh-whale-codex-quota/market/yrsxy__dsh-whale-codex-quota.yml \
   data/plugins/yrsxy__dsh-whale-codex-quota.yml
git checkout -b add-dsh-whale-codex-quota
git add data/plugins/yrsxy__dsh-whale-codex-quota.yml
git commit -m "Add yrsxy/dsh-whale-codex-quota"
git push -u origin add-dsh-whale-codex-quota
```

**只加这一个文件**；两个 README 由脚本从 `data/plugins/*.yml` 生成，别手工编辑。

提交前本地自查（跑的就是 CI 那套条目校验）：

```sh
git clone --depth 1 https://github.com/awesome-dsh-plugin/awesome-dsh-plugin.git /tmp/market
cd /tmp/market && npm i --no-save js-yaml marked semver
cp /Users/yangrenshun/Desktop/code/diy/dsh-whale-codex-quota/market/yrsxy__dsh-whale-codex-quota.yml data/plugins/
node --input-type=module -e '
import { readEntries, validateEntries } from "./scripts/lib/entries.mjs";
const e = readEntries().filter((x) => String(x.file || "").includes("yrsxy__dsh-whale-codex-quota"));
console.log(validateEntries(e).join("\n") || "no problems");
'
```

`check-submission.mjs`（查 `dsh.bundle`、仓库年龄、是否归档）需要 `GITHUB_TOKEN`，在 PR 的 CI 里跑，本地可以跳过。

评审会查：`dsh.bundle` 声明、包根有对应 patch、仓库有真实代码（本包 27 kB 源码 + 14 个测试）、仓库创建满 24 小时、README 与实际功能一致。所以**今天建仓库 → 明天提 PR**。

## 4. 后续版本

```sh
npm version patch   # 0.0.1 → 0.0.2
git push --follow-tags
npm publish --access public
```

列表条目不用改，版本由索引从 npm 抓。

## 5. 两个已知限制（写清楚，别让评审踩）

- **依赖 `dsh-whale-widget`**：本包把气泡挂在它的 DOM 上（`.dshwv-root > .dshwv-body > .dshwv-pop`）。鲸鱼改结构时这里要跟着改，`meta.description` 里已写明是配合鲸鱼用的。
- **市场条目里不写 npm 包名**：索引从 `url` 自己解析 npm 包。条目只有 `url` / `name` / `category` / `description` 四个必填键，另有两个可选键 `icon`（GitHub 图床上的**位图**，png/jpg/jpeg/webp，不收 SVG）与 `tarball`（GitHub Release 上的 `.tgz`）。我们用了 `icon`，指向 `assets/icon-180.png`（180×180 PNG，由 `icon.svg` 用 Blink 渲染，不是另画的另一套图形）。

## 6. Windows 验证

```powershell
npm i -g @deepseek-ai/dsh
dsh plugin --profile desktop add dsh-whale-codex-quota
dsh web
```

看三处：小气泡是否贴在原气泡右上角、按下鲸鱼时是否一起压扁、两行文字是否出界（字体从冬青黑体换成微软雅黑，宽度会差几像素；`fitRows()` 会按实测自动缩，日志 `~/.dsh/dsh-whale-codex-quota.log` 里有 `fit:0.93` 就说明触发了）。

## 6. 市场截图（`screenshots.json`，随仓库自动生效）

市场 2026 年后的约定：截图存在**自己仓库**里，`package.json` 旁边放一个 `screenshots.json`，市场每次构建从 `<repo>/HEAD/screenshots.json` 读，1–8 张，相对路径不能以 `/` 开头、不能含 `..`。

```json
["assets/screenshots/context.png", "assets/screenshots/bubble.png", "assets/screenshots/desktop.png"]
```

改图只要推自己的仓库，**不用再提 PR**；哪天重命名文件，社区构建会把失效的那张丢掉（不报错），所以换图时记得同步改这个文件。

## 7. 路由安全披露（市场会自己加、自己摘）

市场合入后会在条目的 `description` 末尾追加一句安全披露，条件是它扫到你的 `webServer.register` 路由没走宿主准入闸，例如「其 HTTP 路由未做 DSH 权限校验…」。摘掉的办法是二选一，然后给市场提一个只改那一句的 PR：

1. 路由里调用 `ctx.connection.requestRejection(req)`（或 `connection.admit`）——本插件 0.0.4 起四条路由都走这条闸，方法缺失或抛异常一律按拒绝处理（fail-closed）；额度路由再叠一张每档启动生成的能力票。
2. 或者把 `engines.dsh` 下限钉到市场要求的版本。

实测（DSH 0.2.2-rc.5）：未认证 `GET /dsh-whale-codex-quota/v1/config.json` 由 404 变 401，而桌面壳转发的页面请求照常拿到 200。
