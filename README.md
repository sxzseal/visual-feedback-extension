<div align="center">

# Visual Feedback

### 标记页面元素，贴上参考图，一键复制给 AI 编码助手

> 纯标注工具，零 AI 集成，零上传，零构建。你标注，你复制，你粘贴。

[功能预览](#功能预览) · [快速开始](#快速开始) · [使用方式](#使用方式) · [项目结构](#项目结构) · [架构](#架构) · [配合-ai-编码助手](#配合-ai-编码助手) · [隐私](#隐私) · [设计哲学](#设计哲学)

![License](https://img.shields.io/badge/License-MIT-blue.svg)
![Chrome](https://img.shields.io/badge/Chrome-MV3-brightgreen.svg)
![Version](https://img.shields.io/badge/version-1.1.0-orange.svg)
![Deps](https://img.shields.io/badge/dependencies-0-lightgrey.svg)

</div>

---

## 为什么用 Visual Feedback

- **所见即所标。** 悬停高亮 box model，点击即注解，视觉反馈精确到 margin/padding/border。
- **图文双通道。** 文字描述加设计稿参考图（选择、粘贴、拖拽），一次说清楚。
- **一键喂 AI。** Markdown / JSON 双格式导出，选择器、当前样式、位置尺寸全都在里面。
- **零依赖零构建。** 纯 Vanilla JS 加 Manifest V3，clone 完就能加载。
- **本地优先。** 所有注解与图片存 `chrome.storage.local`，不联网、不上传、不追踪。

---

## 功能预览

<table>
  <tr>
    <td align="center" width="33%">
      <img src="docs/screenshots/sidepanel.png" alt="侧边栏面板" width="100%" />
      <br /><sub><b>侧边栏面板</b><br />开关标注、查看计数、一键导出 Markdown / JSON</sub>
    </td>
    <td align="center" width="33%">
      <img src="docs/screenshots/hover.png" alt="悬停高亮" width="100%" />
      <br /><sub><b>悬停即所见</b><br />box model 高亮，实时显示选择器与尺寸</sub>
    </td>
    <td align="center" width="33%">
      <img src="docs/screenshots/annotation.png" alt="添加标注" width="100%" />
      <br /><sub><b>图文双通道</b><br />文字描述加参考图，支持拖拽、粘贴、点击上传</sub>
    </td>
  </tr>
</table>

---

## 快速开始

```bash
git clone https://gitee.com/mr-seal/visual-feedback-extension.git
```

加载扩展：

1. 打开 Chrome，地址栏访问 `chrome://extensions/`
2. 开启右上角开发者模式
3. 点击「加载已解压的扩展程序」，选择本项目文件夹
4. 打开任意网页，点击工具栏图标，开关打开即可标注

无需 `npm install`，无需 `build`，直接跑。

---

## 使用方式

标注流程：

```
1. 点击插件图标 → 打开开关
2. 悬停元素      → box model 高亮
3. 点击目标元素  → 弹出注解窗口
4. 描述加贴图    → 保存
5. 元素出现标记 → 继续标注下一个
6. 复制为 Markdown → 粘贴到 Claude Code / Cursor / Copilot
```

快捷键：

| 快捷键 | 功能 |
|--------|------|
| `Ctrl/Cmd + Shift + D` | 切换标注模式 |
| `Ctrl/Cmd + Shift + A` | 标注当前悬停元素 |
| `Ctrl/Cmd + V` | 粘贴图片到注解 |
| `Esc` | 关闭注解弹窗 |

导出格式示例：

```markdown
# Visual Feedback Annotations
Page: http://localhost:3000/

## Annotation 1
- **Element:** `div.hero > h1.title`
- **Tag:** h1 | **Classes:** title
- **Current styles:** font-size: 24px, color: rgb(51, 51, 51)
- **Size:** 800×48px at (100, 200)
- **Feedback:** 字体改大到 48px，加粗，颜色改深蓝
- **Reference images:** 1 attached
```

---

## 项目结构

| 路径 | 作用 |
|------|------|
| [manifest.json](manifest.json) | Chrome Extension Manifest V3 配置 |
| [popup/](popup/) | 工具栏点击弹出的开关面板 |
| [content/overlay.js](content/overlay.js) | 悬停检视、点击注解、图片上传核心逻辑 |
| [content/overlay.css](content/overlay.css) | 覆盖层样式（暗色主题） |
| [content/page-bridge.js](content/page-bridge.js) | 页面上下文桥接（React 组件栈解析等） |
| [sidepanel/](sidepanel/) | 侧边栏，注解列表管理与预览 |
| [background/service-worker.js](background/service-worker.js) | 消息传递、存储、右键菜单、快捷键 |
| [utils/export.js](utils/export.js) | Markdown / JSON 导出格式化 |
| [icons/](icons/) | 扩展图标资源 |

---

## 架构

三个执行上下文 + 一个中转层。整个数据流单向、无环、可离线:

```
┌─────────────── 页面上下文 (Web Page) ──────────────┐
│                                                    │
│  page-bridge.js  ── 抓 React Fiber / 组件栈 / 源码定位
│         │                                          │
│         │  postMessage (window)                    │
│         ▼                                          │
│  content/overlay.js  ── 悬停高亮 · 点击注解 · 图片粘贴
│         │                                          │
└─────────┼──────────────────────────────────────────┘
          │  chrome.runtime.sendMessage
          ▼
┌─────────────── Service Worker (背景) ──────────────┐
│                                                    │
│  background/service-worker.js                      │
│    · 消息路由 (content ↔ sidepanel/popup)          │
│    · chrome.storage.local 读写                     │
│    · 右键菜单 · 快捷键 · tab 生命周期              │
│                                                    │
└─────────┬──────────────────────────────────────────┘
          │  chrome.runtime.sendMessage
          ▼
┌─────────────── UI 上下文 (Extension Pages) ────────┐
│                                                    │
│  popup/panel.*         sidepanel/panel.*           │
│    快速开关              注解列表 · 预览 · 导出    │
│         │                     │                    │
│         └───── utils/export.js (纯函数,双方共享) ──┘
│                        │                           │
│                        ▼                           │
│         Markdown / JSON  →  剪贴板 / 下载文件      │
└────────────────────────────────────────────────────┘
```

关键设计:

- **UI 无状态,数据在 background。** `popup`/`sidepanel` 每次打开都从 service worker 拉一次,不做本地缓存,避免多面板同步问题。
- **`page-bridge.js` 进页面上下文,`overlay.js` 留在 content 上下文。** 前者能访问页面变量(读 React Fiber),后者能访问 `chrome.*` API,通过 `window.postMessage` 单向传递。
- **`utils/export.js` 是纯函数。** 通过 `<script>` 标签同时被 popup 和 sidepanel 载入,不做 module import,零构建。
- **存储按 tab URL 分组。** `chrome.storage.local` 的 key 是页面 URL,切 tab 自动切数据集。

---

## 配合 AI 编码助手

Visual Feedback 不集成 AI，只做一件事：把「想改哪、改成什么样」翻译成结构化文本。

工作流：

1. 浏览器里标注，写描述、贴参考图
2. 侧边栏点击「复制为 Markdown」
3. 粘贴到 Claude Code / Cursor / Copilot 或任何 LLM 对话框
4. 一句 prompt：「按这些标注改代码」

标注在浏览器里做，AI 在编辑器里用，各司其职。

### AI 处理协议(默认开)

底部工具栏有两个开关:

| 开关 | 作用 |
|------|------|
| **包含参考图** | 参考图以 base64 内联进 Markdown / JSON。关掉则只留元数据(尺寸、格式),节省 token。 |
| **AI 处理协议** | 在导出内容顶部注入一段 5 条的处理指引。想要纯净输出时关掉。 |

「AI 处理协议」注入的内容示例:

```markdown
> **AI 处理协议**(读完再动手):
> 1. 有 `Shared source file` 就先整个打开通读,不要按标注一条条搜。
> 2. 图必看:`📷 Reference images` 是设计意图,`📸 Before snapshot` 是当前状态,两者对不上的地方就是要改的。
> 3. `⚠️ Console errors` 优先级高于样式反馈 —— 先诊断是不是逻辑错误,再考虑改样式。
> 4. Tailwind class 修改前先 grep 使用范围,确认不是来自共享组件,否则会污染其它页面。
> 5. 按 #1 → #N 顺序处理,每条改完在最后给一份 checklist:`- [x] #N: 改了 file:line — 描述`。
```

这段协议解决了 AI 拿到标注后常见的 5 类掉链子:不看图、忽略 console 错误、无脑改 Tailwind、跳过共享文件、不给汇总 checklist。JSON 导出对应字段是顶层 `_aiProtocol` 数组。

---

## 隐私

- **不联网。** 扩展不发起任何外部请求。
- **不上传。** 注解、截图、参考图全部留在本机。
- **本地存储。** 数据存于 `chrome.storage.local`，卸载即清空。
- **图片内联。** 参考图以 base64 编码保存，不写磁盘、不进云盘。

---

## 设计哲学

1. **纯工具，不做魔法。** 不猜你想改什么、不自动生成 diff、不调云端 API。
2. **贴近工作流，不改造工作流。** 你已经在用 Chrome 加 AI 编码助手，插件只补上缺失的那一环。
3. **零构建可读可改。** Vanilla JS 单文件为主，改一行刷一下就生效，方便二次开发。
4. **本地优先。** 数据主权归用户，浏览器就是数据库。

---

## 技术栈

- Chrome Extension Manifest V3
- Vanilla JavaScript，无框架，无打包器
- `chrome.storage.local` 本地持久化
- 零 npm 依赖

---

## License

MIT
