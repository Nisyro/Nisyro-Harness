# 发布指南

本文面向维护者。版本号以 [`package.json`](../package.json) 为准。首版 `1.0.0` 发布 Windows x64 安装包，Apple Silicon macOS 预览版仅提供源码。首版不配置应用内自动更新，也不迁移旧数据。

## 准备发布提交

- 用 [开发指南](DEVELOPMENT.md) 中的工具链，在干净的工作区运行 `pnpm install --frozen-lockfile`、`pnpm check` 和 `pnpm smoke`。
- 从用户角度整理 [更新记录](../CHANGELOG.md) 的「未发布」条目。确定发布内容与日期后，将首版条目放入 `## 1.0.0 - YYYY-MM-DD`。保留「未发布」标题用于后续变更。按[首版示例](releases/1.0.0.md) 编写 `docs/releases/<版本号>.md`，以中文和英文列出用户可见的变化、下载入口、平台要求和校验方式。请使用指向本次标签的完整链接。工作流将该文件用于 GitHub Release，并在未签名的预览版说明前加上中英文提示。
- 核对 [使用条款](terms.md)、[隐私条款](privacy.md)、[许可证](../LICENSE) 和 [第三方声明](../THIRD_PARTY_NOTICES.md)。确认发布包所用素材的分发授权，并为需要提供源码的组件备好对应版本的源码。
- 确认 [GitHub 私密漏洞报告](https://github.com/Nisyro/Nisyro-Harness/security/advisories/new) 已启用。仅在发布签名的 macOS 预览包时，将 GitHub Actions 仓库变量 `RELEASE_MACOS` 设为 `true`，并核对 `macos-release` 环境中的 Developer ID 证书及 Apple 公证凭据；所需 secret 名见 [发布工作流](../.github/workflows/release.yml)。
- 合并发布提交到 `main`。在该提交的 `CI required` 检查通过后，由维护者创建并推送与包版本一致的标签（例如 `v1.0.0`）。

## 官网下载与 Windows 更新源

Windows 正式版由 electron-builder 生成 `latest.yml`，与安装包一起上传到 GitHub Release。[OpenList](https://openlist.frameneo.com/@s/nisyro) 自动映射最新正式版，不需要复制附件。发布后确认匿名访问能列出清单、Windows 安装包和同版本的 `Nisyro-X.Y.Z-mac-arm64.dmg`。在[官网下载区](https://nisyro.com/#download)分别验证两个平台的下载。客户端按文件获取临时签名，定位失败时回退至 GitHub 最新正式版。不要把临时链接写入配置。预发布不应成为最新正式版。

## 验收草稿与安装包

[发布工作流](../.github/workflows/release.yml) 使用标签对应的同一提交构建远程 helper、Windows 安装包和 Apple Silicon Mac 的 DMG 与 ZIP。两端都通过打包冒烟、校验和及源码提交核对后，工作流才会创建草稿。缺少版本说明或对应的更新记录也会阻止发布。公开草稿仍需维护者确认。

- 默认复用 [macOS 验证工作流](../.github/workflows/desktop-macos.yml) 构建预览包，无需 Apple 凭据。未使用 Developer ID 签名或 Apple 公证，macOS 可能阻止首次打开。
- 设置 `RELEASE_MACOS=true` 后只接受签名并公证的构建。签名、公证或验收失败会阻止生成草稿，不能改用未签名包继续发布。

- 下载草稿中的安装包和校验文件。确认 `source-commit-*` 里的提交就是标签指向的提交，并核对 `SHA256SUMS-*` 中列出的 SHA-256。校验值能检查下载文件是否一致，不能替代发布者签名。
- Windows：用干净的 Windows x64 环境安装 `.exe`。确认首次启动、退出和卸载，记录 SmartScreen 的实际提示。常规发布未配置 Authenticode 签名；单独的 SignPath 测试签名不适用于发布包。
- 发布 macOS 包时：用 Apple Silicon 实机从下载的 `.dmg` 安装并启动应用，也检查 `.zip` 解包后的应用。记录 Gatekeeper 首次启动结果。签名模式还须确认 Developer ID 签名和公证。不要用跳过系统检查的方法代替验收。
- 在各发布平台用测试数据完成引导、配置模型并发出一次请求。检查受限命令、文件预览、终端以及关闭和重新打开应用。使用授权的 Linux 测试主机验收 SSH 项目，不用真实用户数据。
- 检查全新安装不会读取 Dela 的数据。用已配置更新源的旧版检查新版本，验证用户确认下载、校验和退出安装流程。1.0.0 需手动升级。在验收记录中区分实际安装测试、打包冒烟与未测试的系统或服务。

## 公开发布

验收通过后，检查草稿正文、各发布平台的附件、校验值和源码链接，再由维护者手动发布。正式版可运行 `gh release edit v1.0.1 --draft=false --latest`（替换为实际标签），随后确认公开下载地址和附件散列。带预发布后缀的标签作为预发布，不设为最新正式版。

如果构建成功但草稿不完整，只删除草稿，不删除或移动标签，再重跑同一标签的工作流。改动源码后必须通过检查并使用新的发布提交。已经公开的版本不覆盖安装包，改动后升版再发。
