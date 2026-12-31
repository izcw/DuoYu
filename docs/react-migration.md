# DuoYu Extensions 0.3.0 的 React 迁移

## 变更范围

扩展以 `736dbb0` 的 0.2.0 为对照。新标签页和工具栏弹窗使用 React 19、TypeScript 与 WXT。扩展后台仍是 Manifest V3 Service Worker。沿用原公钥、浏览器权限、IndexedDB 与 v1 JSON 格式。没有将账号令牌或同步队列加入导出文件。

| 原有入口         | 迁移后主要位置                                            | 重点验证                                                                   |
| ---------------- | --------------------------------------------------------- | -------------------------------------------------------------------------- |
| 首页、时间、搜索 | `entrypoints/newtab`、`features/clock`、`features/search` | 输入法、过期建议、搜索跳转、键盘与引擎持久化                               |
| 桌面与收藏       | `features/desktop`、`features/library`                    | 自由与自动布局、菜单、图标、组件、文件夹、排序、分页、Dock、撤销和跨页转移 |
| 快捷方式与壁纸   | `features/shortcuts`、`features/wallpaper`                | 轮盘、长按、排序、离线壁纸、上传、商店和缓存                               |
| 工作区           | `features/workspace`                                      | 保存浏览器标签页、分组、跨窗口、拖放、批量操作与筛选                       |
| 便签             | `features/memo`                                           | Markdown、编辑器生命周期、归档、附件与跨资料同步                           |
| 账户与备份       | `features/auth`、`features/sync`                          | 登录、访客、续期、账号隔离、冲突、云端恢复、文件导入导出                   |
| 工具栏和后台     | `entrypoints/popup`、`entrypoints/background.ts`          | 弹窗、浏览器消息、权限、固定 ID 和回调                                     |

表中目录均相对 `src/`。原版 60 个 Vue 单文件组件在相同的相对路径都有 TSX 实现，扩展 `src/` 内没有 Vue 文件。保留了原本未接入主入口的历史展示组件。当前桌面使用 `LibraryGrid` 与局部 CSS 玻璃背景。旧的 `DesktopGrid` 和 `LiquidGlassLayer` 不参与主界面渲染。两个独立项目的管理端仍使用各自的框架。

## 复用约定

- `src/shared/components/base` 的 `BaseDialog` 统一处理遮罩、焦点限制与恢复、嵌套窗口、抽屉和 Escape。`EditorDialog`、`MenuEditorDialog` 和 `ConfirmDialog` 复用布局及提交保护。业务层负责具体校验和数据提交。
- `ActionButton`、`AsyncAction` 统一按钮颜色与异步反馈，`DialogLayout` 使用纵向标签，登录提示使用上游对话框。设置、备份、编辑器、冲突处理与删除确认均从业务入口验证。
- `useDragSession` 在手势结束、Esc、失焦、页面隐藏、指针取消或组件卸载时释放监听器。若在禁用控件上松手时浏览器只发送 `pointerup`，等当前事件处理完后取消未完成的排序。`dragFrame` 将连续移动合并到动画帧。网格、轮盘和浏览器标签页继续分别处理碰撞、吸附和跨窗口数据。`useVisibleSelection` 清除筛选后隐藏的选择。工作区按变动集合批量写入。
- React 负责渲染和卸载。持续存在的 GridStack、键盘及浏览器回调通过 `src/shared/react.ts` 和 Signals 读取最新数据。大功能按需加载，普通新标签页无需编译按钮材质。

## Liquid Glass

根据[官方安装说明](https://liquidglass.onemorethink.dev/docs/ai)，使用 shadcn CLI 引入 `GlassButton`、`GlassActionButton`、`GlassTabs` 与 `GlassDialog` 及其依赖。固定[上游版本 cb477fd](https://github.com/bilalgursen/liquid-glass/tree/cb477fd18af009ecbdf4ab21092f404336eb8b54/src/components/liquid-glass)。在本机 Intel 核显上，较新的上游版本在第一次打开后刷新时出现长时间阻塞，因此选择这个已验证的版本。

13 个上游文件保持 Git 原文，清单与 SHA-256 在 [liquid-glass.json](../scripts/fixtures/liquid-glass.json)，许可见 [LICENSE](../public/licenses/liquid-glass.txt)。发布包的 `licenses/` 同时收录页面与后台依赖许可。样式通过属性和外部类传入，Tailwind 只提供使用到的工具类。不要在上游目录直接格式化或改写文件。

WXT 只对上游的 `glass-layer` 和 `glass-lens` 依赖使用外部 React 包装，传入原组件提供的 `disabled` 属性。首次需要图形时，SharedWorker 在独立线程预热上游着色器，Web Locks 协调多个页面。成功状态仅在浏览器会话内保留。预热完成前、超时或缺少 WebGL 时仍可通过按钮和键盘操作。玻璃效果就绪耗时与页面可操作时间分别记录。

## 同步与升级

[云同步交付说明](cloud-sync-delivery.md)包含手动备份去重、恢复版本核查、分批导入、增量回退和服务端配套变动。[冲突预览说明](conflict-preview.md)描述按组处理的边界。

1. 更新前保存未完成编辑，处理冲突，确认同步成功，导出本机 JSON 并保留旧包。同步和文件备份分别核对。
2. 如果维护服务端，先在隔离环境验证同级 `DuoYu-Backend` 的 Go 业务服务与 Node 同步服务更新。沿用现有数据库结构。旧版扩展仍可发送空对象手动备份请求。仅更新客户端时，服务器侧修复尚未生效。
3. 在原有资料按相同 ID 升级，点击「重新加载」后打开新标签页核对。更早的不同 ID 版本可通过 JSON 或登录迁移，详见 [README](../README.md)。不要通过卸载及清理浏览器资料实现升级。
4. 若需回退程序，在同一资料和扩展 ID 下使用保留的旧包重新加载。回退前先导出当前状态，核对未同步内容。回退程序不会自动回退云端数据。恢复旧的云端快照会修改整个账号，应先确认备份时间和范围。

## 可复测的检查

在扩展根目录使用 Node.js 22+ 和 pnpm 10.18.0。按 `.env.example` 准备公开构建配置。使用测试账号和专用数据库。浏览器检查使用独立资料，以下命令以 PowerShell 为例。

```powershell
pnpm install --frozen-lockfile
pnpm check
pnpm build
pnpm test:review
pnpm test:react
pnpm test:glass:reload
pnpm test:sync:tabs
pnpm test:browser:compatibility
pnpm test:visual
pnpm test:performance
pnpm zip
```

安装版 Chrome、无 WebGL 和软件渲染可在单独的终端按顺序执行。模式只传给测试浏览器，扩展发布配置不包含这些标志。

```powershell
$env:TEST_BROWSER_CHANNEL = 'chrome'
pnpm test:review
Remove-Item Env:TEST_BROWSER_CHANNEL
$env:TEST_RENDERER = 'fallback'
pnpm test:review
$env:TEST_RENDERER = 'software'
pnpm test:review
Remove-Item Env:TEST_RENDERER
```

用同一份测试数据运行旧包和新包。以下的 `D:\test\duoyu-old` 代表已解压且含有 `manifest.json` 的旧版目录。测试程序为加载旧版与新版创建专门的临时资料，不修改原目录。

```powershell
$env:TEST_EXTENSION_PATH = 'D:\test\duoyu-old'
node scripts/visual-parity.mjs original
node scripts/newtab-performance.mjs original-speed msedge
$env:TEST_UPGRADE_FROM = $env:TEST_EXTENSION_PATH
$env:TEST_EXTENSION_PATH = '.output/chrome-mv3'
$env:TEST_EVIDENCE = 'upgrade'
node scripts/backup-roundtrip.mjs
node scripts/visual-parity.mjs react
node scripts/newtab-performance.mjs react-speed msedge
Remove-Item Env:TEST_UPGRADE_FROM, Env:TEST_EXTENSION_PATH, Env:TEST_EVIDENCE
```

上面的同 ID 升级测试适用于已有相同表和固定 ID 的 0.2.0。早期不同 ID 的游客迁移需要使用隔离联调入口及 `--legacy-unpacked`。服务端测试前置条件见 [README](../README.md)。

```powershell
pnpm test:cloud:integration
pnpm test:cloud:account-ui
pnpm test:restore
pnpm test:linux
node scripts/auth-isolated.mjs --large-restore --import-boundaries --import-layout --export-boundaries --page-icons --id-pages --id-security --admin-pages --admin-renewal --sync-load --multi-account-soak --sync-sustained --device-write-load
```

`work/review-regression-*/results.json` 是逐脚本退出状态。截图、页面检查和性能记录在 `work/visual-parity/`，隔离联调记录在 `work/auth-isolated-*/`。联调工作目录可能含临时账号或服务配置，不应打进扩展或对外分发。对外审查只选取测试截图及汇总统计。
