# Codex Task Router 0.5.2（简体中文）

适用于 Windows 和 Linux 的独立 VS Code 扩展，使用正式 OpenAI Codex CLI 执行任务并在本地自动选模。本项目非 OpenAI 或 Microsoft 官方产品。

[English](README.md) · [下载发布版本](https://github.com/Autobot-ZHJ/codex-task-router/releases)

## 下载及安装

从 [0.5.2 下载目录](https://github.com/Autobot-ZHJ/codex-task-router/tree/main/downloads/v0.5.2) 获取 VSIX 和 SHA-256 校验文件。两个语言版本共用扩展 ID，任选一个安装即可。

1. 安装 VS Code、Python 3、[官方 Codex CLI](https://github.com/openai/codex)，如需 Git 功能请安装 Git。
2. 使用自己的账号登录 Codex，确认 CLI 正常并有可用模型权限，不共享账号或密钥。
3. VS Code 命令面板运行「Extensions: Install from VSIX...」，选择 VSIX 并重载窗口。
4. Windows 下设置 `codexTaskRouter.pythonPath` 为本机 Python 可执行文件（默认 python）；`codexTaskRouter.codexPath` 为原生 Windows codex.exe 的绝对路径（不是 cmd 脚本）。未设置时默认查找用户目录内 AgentCliRender 安装路径，普通安装请显式配置。
5. 打开可信测试文件夹，点击「Codex 路由」或运行「Codex Router: 打开自动选模面板」。输入指令、预览选模、先使用只读模式执行。Ctrl+Enter 快速执行。

## Linux 安装

安装 Git、Python 3 和官方 Codex CLI，以普通用户运行 `codex login`。在桌面版 VS Code 中安装一个语言版本的 VSIX。两个版本均已在 WSL 2 的 Ubuntu 26.04.1 下通过激活、面板及日志测试。尚未验证 Linux CLI 登录和真实模型调用。

默认使用 `python3`。若未自动发现 Codex，请在用户设置中将 `codexTaskRouter.codexPath` 设为 `command -v codex` 返回的可执行文件绝对路径。Codex 和可选的 RTK、Node 依次从 `~/.local/bin`、`/usr/local/bin` 和 `/usr/bin` 查找。可选 Context Mode 使用 `~/.local/share/ContextMode/node_modules/context-mode/server.mjs`。绝对路径区分大小写，含空格或标点时请加引号，建议先用只读模式。

## 功能
- 本地规则自动选模与手动选模；推理强度独立控制（轻度、中、高、极高）。
- 独立多聊天、历史持久化、阅读页、Markdown、代码高亮及自动滚动。
- 真实订阅额度、重置时间、Token 统计、低额度保护。
- 原生上下文占用进度条、手动压缩及自动压缩提示，完整聊天记录保留。
- 默认只读；Git、非 Git、跨目录读写模式需明确批准。允许 Git 未提交改动，不自动 stash/reset/clean/暂存/提交/推送。
- RTK + 受限 Context Mode Token 节省插件默认勾选，独立于权限选项。

## 可选节省工具

从 [RTK](https://github.com/rtk-ai/rtk) 和 [Context Mode](https://github.com/mksglu/context-mode) 官方仓库安装。当前版本检测 `%LOCALAPPDATA%\Programs\RTK\rtk.exe`、`%LOCALAPPDATA%\Programs\AgentCliRender\node.exe`、`%LOCALAPPDATA%\Programs\ContextMode\node_modules\context-mode\server.mjs`；不随扩展附带，未检测到仍可正常运行。受限 Context Mode 仅索引已授权文本、查询独立聊天缓存，不开放任意执行或文件路径/URL 索引。关闭选项仅停用路由器集成；全局 Codex 配置独立。

## 注意事项

务必保持 Codex 原生沙箱；跨目录写入仅限明确识别并授权的目录，不是全盘权限；路径含空格请加引号。已有 Codex 配置/MCP 在写入模式明确选择后才能加载，第三方 MCP 可能有独立权限或外部副作用。重要文件先备份，修改后审查差异并运行测试。模型推理仍由 OpenAI 服务进行；本地分类不额外调用模型。额度和上下文数据依赖 Codex 原生接口，不可用时显示未知。Token 节省比例随任务变化。测试环境 Windows、Codex CLI 0.179.0；模型及 CLI 版本兼容性可能变化，请先在测试工程验证。

## 反馈

欢迎通过 GitHub Issues 提交问题（扩展版本、系统、CLI 版本、去除敏感信息的日志）。不要提交密钥、私人工程或完整聊天记录。

## 源码维护
参见 [开发及发布流程](CONTRIBUTING.md)。
