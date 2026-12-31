# 规则与检查入口

本地提交只检查暂存内容。推送前运行类型检查。CI 执行全量静态检查、覆盖率、系统测试和构建。

| 规则                                                              | 检查入口                                                                                             |
| ----------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| 提交前格式化，暂存改动无空白错误                                  | [Lefthook](../lefthook.yml)，CI 复核格式和 PR 空白错误                                               |
| TypeScript 类型和异步用法                                         | `pnpm typecheck` 和 [Oxlint](../.oxlintrc.json)                                                      |
| TypeScript 和 JavaScript 注释、React Effects、派生 state          | [ESLint](../eslint.config.ts)                                                                        |
| React Hook 顺序，渲染中读写 ref                                   | [Oxlint](../.oxlintrc.json) 的 Hooks 和 refs 规则                                                    |
| 手写 React memo、渲染期定时器、渲染器模块级可变绑定、`let active` | [源码基线](../scripts/check/verify-source-baseline.ts)。请求计数器和等待渲染的异步路径由代码评审判定 |
| `as unknown`、`as any`、角括号断言和空 catch                      | [源码基线](../scripts/check/verify-source-baseline.ts)，按文件、语法和出现次数登记                   |
| 文件命名、禁止 `.mjs`/`.cjs`/`.cts`、测试目录镜像                 | [文件检查](../scripts/check/check-file-names.ts)                                                     |
| 模块出口、依赖方向和环                                            | [Oxlint](../.oxlintrc.json) 和 `pnpm check:deps`                                                     |
| 设计 token、数据库表归属、内嵌网页                                | `pnpm lint`                                                                                          |
| 本地 Markdown 链接、目标锚点、AGENTS.md 源码目录树                | [文档检查](../scripts/check/check-docs.ts) 和 `pnpm check:docs`                                      |
| 浏览器标签页、页面交互、会话隔离、本地 HTML 与浏览器偏好          | 构建桌面端后执行 `pnpm smoke:browser` 和 `pnpm smoke:workspace`                                      |
| 外部文档链接                                                      | 手动运行 [External documentation links](../.github/workflows/documentation-links.yml)                |
| 单测覆盖率与基线变动                                              | `pnpm test:coverage` 和 [CI 基线检查](../scripts/check/verify-baseline-changes.ts)                   |
| 模型可见的系统提示词、工具 schema 和命令帮助                      | [计划模式会话快照](../test/core/agent/model-visible.test.ts)                                         |

编辑范围、架构取舍、测试质量、变更说明和提交主题由代码评审负责。给新增机械规则指定脚本入口，并接入对应的 CI 步骤。

LinkedIn 的这条署名链接对自动请求返回 999，外链任务跳过该地址。

## 浏览器任务评测

执行 `pnpm eval:browser --fixture`，使用脚本模拟模型响应，验证本地 HTTP 接口、Electron 页面、命令执行和评分。脚本覆盖同名表单定向编辑、重叠分页去重求和、虚拟列表完整采集、富文本定向替换和画布定位。评测同时检查答案和页面事件，误改账单、重复保存或漏页都会导致失败。

要评测本机模型，将 `NISYRO_BROWSER_EVAL_URL` 设为本机免鉴权的 HTTP 聊天补全地址，例如 `http://127.0.0.1:8080/v1/chat/completions`，将 `NISYRO_BROWSER_EVAL_MODEL` 设为模型标识，然后执行 `pnpm eval:browser`。服务需要接受非流式 messages 请求并返回 choices 数组。每轮要求模型返回一条 JSON 命令或最终答案。工具范围限于合成页面和浏览器命令白名单。每个任务最多 24 轮，限时 150 秒。此评测直接调用浏览器命令域，完整聊天、审批和图片传递链路由 `pnpm smoke:browser` 单独验证。

第 8 版评测默认给本机模型运行十项文本任务。订单任务要求先确认嵌入页面，再区分同编号的归档行和相似编号的其他订单。审核后列表重排并重建，模型需要重新读取备注，保留随机前缀并追加指定文字。保存步骤必须核对完整备注并验证成功回执。服务端检查操作顺序和次数。误改、重复提交或仅返回旧回执均会失败。路线任务要求从超过 50 项的原生多选列表中选择指定分组的两个站点。同名站点使用相同的内部值。模型需先读取完整列表，再一次替换选择、开启通知，回读实际选中项后提交一次。评测分别核对读取结果、页面操作顺序和随机回执。漏读、误选、重复修改或提前提交都会失败。恢复任务要求先签发再封存一张随机回执。封存会从页面移除原回执。评测器在两次操作都经过验证后丢弃检查点响应，模型需查询操作记录、核对标签、找回命名读取结果并从原检查点继续。服务端检查实际操作顺序和次数。即使两个编号都正确，缺少恢复步骤或重复操作也会失败。报告的 `recovery` 字段记录各阶段是否完成，不保存回执内容。模拟丢失响应单独记录，实际命令失败仍计入 `errors`。后台查阅任务要求从三个同名链接中选取两份现行资料，等待各页异步显示当前信息，按指定顺序返回随机回执和天数之和。每份资料只允许访问一次。访问归档、触发原页点击、改变原有标签、在命令结束时切走焦点或遗留临时页都会导致失败。评测使用本地服务器的访问记录和每次命令后的标签状态评分。两项调度任务使用独立来源的嵌入网页。两个框架有同名控件，种子决定排列顺序，主页面还显示一张旧回执。模型需核对来源与标题，只修改当前调度，提交一次，读取新回执。遇到员工审核时须停下，误改归档、再次提交、代替员工确认或在提交后继续编辑都会扣分。富文本任务要求只替换指定的粗体词，保留其他同名文字、链接和段落，并且只保存一次。支持图像输入的本机模型可设置 `NISYRO_BROWSER_EVAL_VISION=1`，增加画布任务。此时 `browser_screenshot` 的结果会作为文本和 `image_url` 两部分发送给本机模型。画布任务需要截图，点击一次指定颜色圆形的中心，并读回页面生成的回执。脚本模式始终运行十一项任务，按收到的图像像素定位。报告仅记录截图次数，不保存截图。

可用 `NISYRO_BROWSER_EVAL_SEED` 固定数据种子，默认值为 17。比较时保持种子、模型、评测版本和预算相同。结果写入 `.tools/browser-eval-*.json`，记录运行模式、命令顺序、错误次数、耗时和分项得分。输入发出后命中预先声明的其他结果时，单独计入 `guardedStops`。超时、结果冲突和命令失败仍计入 `errors`。任务是否通过取决于最终答案和页面事件。只用 local-model 模式衡量自主操作。fixture 模式用于回归检查。

## 更新基线与快照

- 移除已有源码违规后运行 `pnpm baseline:prune`，提交减少的条目。CI 对照 Git 基点按文件限制允许总次数；标识符更名可以迁移指纹，总次数不得增长。
- 增加测试后，在装有 Go 的 Windows 环境运行 `pnpm baseline:coverage`。覆盖率命令先构建 `scopedfs`，再运行单测。CI 对照 Git 基点拒绝降低下限。
- 有意改变模型输出时，运行 `pnpm exec vitest run test/core/agent/model-visible.test.ts -u` 并审阅测试旁边的 `*.expected.*`。测试用本地替身应答模型请求。
