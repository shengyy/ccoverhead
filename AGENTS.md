# ccOverhead

在仓库根目录运行完整门禁。类型声明由已登录的 Claude Code 会话加载 `claude --plugin-dir ./plugin` 后生成；CI 的 validate 和 test 不生成声明。

```sh
sh scripts/check-markdown.sh &&
claude plugin validate . &&
claude plugin validate plugin &&
claude plugin test plugin &&
bunx --package typescript tsc -p plugin &&
bun scripts/site/build.ts &&
git diff --check
```

- 插件只展示宿主经 `$` 上报的数字和元数据。禁止文件、进程、网络、模型请求、遥测；缺少的额度不从缓存、凭据或私有接口补。保留宿主的决定和后续渲染内容。绘制只读，事件更新 `$.state`；仅最近额度可写入 `$.store`。
- 修改横条时用 terminal 和 desktop 的宿主测试覆盖，面板还覆盖 VS Code 和 mobile。新增宿主怪癖在对应代码旁注明实测版本，区分真机会话和 test kit。公开示例和截图只用虚构数据；外观变更跑 `bun scripts/screenshot/render.ts` 和 `bun scripts/screenshot/design.ts`（Chrome、ImageMagick）。
- 主题分支开 draft PR，本机门禁通过后转 ready；包含最新 main 且 `gate` 通过后 squash 合并。修改保护规则先征得用户同意。
- 用户决定发版，Agent 执行。Claude Code 按版本缓存，只在 `plugin/.claude-plugin/plugin.json` 升 SemVer。合并后依次跑 `claude plugin marketplace update ccoverhead`、`claude plugin update ccoverhead@ccoverhead`、`claude plugin list`，核对已启用的新版本。
- 用 `gh release create vX.Y.Z --target <合入的提交> --title "ccOverhead X.Y.Z" --notes-file <说明文件>` 发布，通过 `gh api repos/shengyy/ccoverhead/releases/latest --jq .tag_name` 核对。Directory 单独审核 main 的 plugin/；在 [developer portal](https://claude.ai/directory/manage) 的已有提交里选 Check for new commits，处理 Review 后请求 Publish update，以 Live now 的版本和提交确认上线。
