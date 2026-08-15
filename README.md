# MinerU to Zotero

将 Zotero 中的 PDF 解析为 Markdown，并把 PDF 高亮按原文位置和颜色同步到 Markdown。插件支持 MinerU 及多种本地/云端解析后端，也可以按自定义目录规则完整导出 Markdown、仅高亮笔记和图片。

## 主要功能

- 在文献条目或 PDF 附件的一级右键菜单中提供 **将PDF解析为Markdown文件**。
- 选择普通文献条目时，自动查找其中的 PDF 附件；直接选择 PDF 时立即处理该文件。
- 支持 MinerU、markitdown、docling、Vision LLM OCR、百度 OCR、TextIn 和 Doc2X 七种解析后端。
- 首次处理时将 PDF 发送给所选后端并创建 Markdown；已有解析结果时不重复解析，只在右下角提示并增量同步 PDF 高亮。
- 在解析后的正文原位插入带颜色的 `<mark>`，不会把高亮重复追加到文末。
- 高亮文本先做精确匹配；未匹配时利用 `mineru-pages.json` 在高亮所在页进行模糊匹配，最后保留 PDF 大纲页码兜底。
- 可额外生成仅包含高亮的 Markdown，并保留 PDF 大纲层级，将高亮挂在对应章节下。
- 可自定义正文和高亮 Markdown 的文件名前缀。默认分别为 `Parsed - ` 和 `Highlight - `。
- 修改前缀后再次右键处理，会重命名并更新 Zotero 中原有的 Markdown 附件，不会重复创建附件；分页侧车文件始终使用固定名称 `mineru-pages.json`。
- 可配置外部导出根目录、Markdown 文件夹、图片文件夹和图片重命名规则。每次处理都会从 Zotero 内部结果完整导出 Markdown 与图片，因此外部目录被清空后也可以重新生成。
- Zotero 内部和外部 Markdown 的图片引用均只保留文件名，例如 `![](Paper-1.png)`，不添加相对目录前缀。
- 设置自动保存，并提供保存设置、测试当前后端、检测配置和配置引导按钮。

## 系统要求

- Zotero 7、8 或 9 桌面版。
- 使用云端后端时需要网络连接及对应服务凭据。
- 使用 markitdown 或 docling 时，需要先在本机安装相应命令行工具。

本插件已在 macOS 上使用 Zotero 9.0.6 完成实际安装与端到端验证。

## 安装

1. 打开仓库的 [Releases](https://github.com/Jiahaohong/mineru-to-zotero/releases) 页面，下载最新版 `mineru-to-zotero.xpi`。
2. 在 Zotero 中打开 **工具 → 插件**。
3. 点击插件管理页右上角的齿轮，选择 **Install Add-on From File… / 从文件安装插件…**。
4. 选择下载的 XPI 文件并按提示完成安装。

## 配置

安装后打开 **Zotero 设置 → Document Parser**。设置会自动保存，也可以点击底部的 **保存设置** 手动确认。

### 解析后端

#### MinerU

- API Token 非空时使用 Precision API，可获取解析结果中的图片和分页信息。
- Token 为空时默认使用免费 Agent API；可以关闭“无 Token 时使用免费接口”。
- 可分别设置 OCR、公式识别、表格识别和语言提示。
- MinerU Token 可在 [MinerU API 管理页面](https://mineru.net/apiManage/token) 获取。

#### markitdown

```bash
pip install 'markitdown[all]'
```

设置中的命令可以填写 `markitdown`，也可以填写可执行文件的完整路径。本地 CLI 不提取图片。

#### docling

```bash
pip install docling
```

设置中的命令可以填写 `docling`，也可以填写可执行文件的完整路径。默认 PDF 后端失败时，插件会使用 `pypdfium2` 重试。

#### 其他云端后端

- Vision LLM OCR：填写 OpenAI-compatible Base URL、API Key、视觉模型和提示词。
- 百度 OCR：填写 API Key 与 Secret Key。
- TextIn：填写 App ID 与 Secret Code。
- Doc2X：填写 API Key。

配置后可点击 **测试当前后端** 检查连通性，或点击 **检测配置** 查看当前设置是否完整。

### 文件名和导出路径

- **MinerU 解析 Markdown 文件名前缀**：默认为 `Parsed - `，例如 `Parsed - Paper.md`。
- **高亮 Markdown 文件名前缀**：默认为 `Highlight - `，例如 `Highlight - Paper.md`。
- **额外导出仅高亮的内容**：启用后额外创建高亮 Markdown，保留 PDF 大纲结构，不使用引用块格式。
- **外部导出根目录**：留空时只保存到 Zotero；填写绝对路径后，同时导出 Markdown 和图片。
- **Markdown 保存文件夹**：支持 `{filename}` 和 `{date}`。
- **图片附件保存文件夹**：支持 `{filename}`、`{date}` 和 `{noteName}`。
- **图片附件重命名**：支持保留原名、`{noteName}-{序号}`、`{date}-{序号}` 或自定义模板；自定义模板支持 `{noteName}`、`{index}`、`{date}` 和 `{ext}`。

## 使用方法

1. 在 Zotero 文献库中选中一个包含 PDF 的文献条目，或直接选中一个 PDF 附件。
2. 右键点击 **将PDF解析为Markdown文件**。
3. 首次处理时等待解析完成。插件会在 Zotero 条目下创建解析 Markdown，并保存 MinerU 返回的图片。
4. 如果启用了“额外导出仅高亮的内容”，插件还会创建独立的高亮 Markdown。
5. 后续新增、删除或修改 PDF 高亮后，再次执行同一菜单命令即可增量更新，无需重新调用解析服务。

当条目已有解析结果时，插件会执行以下流程：

1. 识别与当前 PDF 关联的正文 Markdown 和高亮 Markdown。
2. 如果文件名前缀与当前设置不同，在 Zotero 内原位重命名附件并保留原附件 ID/Key。
3. 清理旧的插件高亮标记，再按当前 PDF 注释在正文原位重建带颜色的高亮。
4. 更新仅高亮 Markdown 的大纲和内容。
5. 如果配置了外部导出目录，按当前规则完整导出正文 Markdown、可选的高亮 Markdown 以及全部图片。

## 生成内容

以 `Paper.pdf` 为例，默认会在 Zotero 条目下形成：

```text
Paper（文献条目）
├── Paper.pdf
├── Parsed - Paper.md
│   └── 同一附件存储目录：图片、mineru-pages.json
└── Highlight - Paper.md（启用“额外导出仅高亮的内容”后）
```

- `Parsed - Paper.md`：完整解析正文，PDF 高亮直接标记在对应原文上。
- `Highlight - Paper.md`：仅包含 PDF 高亮，并按 PDF 大纲组织。
- `mineru-pages.json`：MinerU 分页索引，只保存在 Zotero 内部，不导出到外部目录。
- 图片：与正文 Markdown 保存在同一个 Zotero attachment storage 目录，Markdown 中使用裸文件名引用。

## 从源码构建

```bash
git clone https://github.com/Jiahaohong/mineru-to-zotero.git
cd mineru-to-zotero
npm test
npm run check
npm run build
```

项目测试使用 Node.js 内置测试框架，无需安装第三方 npm 依赖。`npm run build` 会生成 `mineru-to-zotero-<version>.xpi`。

## 项目结构

- `bootstrap.js`：Zotero 插件生命周期及偏好页注册。
- `document-parser.js`：右键菜单、PDF 查找、解析后端、附件保存、外部导出和高亮同步。
- `core.js`：Markdown、图片链接、分页匹配和高亮匹配的可测试核心逻辑。
- `preferences.*`：设置界面与自动保存逻辑。
- `tests/`：Node 单元测试及 Zotero 集成测试脚本。

## 许可证

本项目使用 [MIT License](LICENSE)。

## 致谢

特别感谢 [mineru-to-obsidian](https://github.com/luffysolution-svg/mineru-to-obsidian) 项目。本插件的多后端解析、路径模板和附件重命名设计均受其启发，并在此基础上适配了 Zotero 的条目、附件、高亮和大纲工作流。
