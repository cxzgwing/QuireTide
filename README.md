# <img src="assets/quiretide.svg" width="36" alt=""> 页澜 · QuireTide · 一页落笔，思绪成澜

一款适用于 Windows 和 Android 的离线 Markdown 编辑器。文档以纯文本保存在本地。

**作者**　cxzgwing　·　[构建指南](docs/Build.zh-CN.md)　·　[主题开发手册](docs/Theme-Guide.zh-CN.md)　·　[MIT 许可](LICENSE)　·　[第三方声明](THIRD_PARTY_NOTICES.txt)

## 开发初衷

想做一款轻量化、高性能、极简风的 Markdown 编辑器，让写作者专注于文字本身。即使同时打开多篇长文，输入和切换文档也能保持流畅。

## 取名含义
中文名 页澜
- 页 —— 代表书页、文档与文字，是承载知识与思想的载体。
- 澜 —— 代表波澜、水波，寓意思绪流动、灵感涌现，以及文字所蕴含的力量。
「页澜」寓意每一页文字都能激起思想的波澜，让灵感在笔下自然流淌。

英文名 QuireTide
- Quire —— 一叠书写纸、书帖，呼应「页」。
- Tide —— 潮汐、潮流，呼应「澜」。
中英文名称相互呼应，传递简约、宁静、流畅的写作体验，也契合页澜轻量化、高性能、极简风格的设计初衷。

## 程序界面

### Windows

![页澜 v1.0.0 Windows 主界面](docs/windows-main.png)

在「即时」模式下，一边记录花期，一边勾选下次出发前的任务。左侧大纲可以跳到指定章节，右击顶部标签可以另存为或关闭其他文档。

![页澜 v1.0.0 Windows 即时编辑界面，显示三篇文档、章节大纲、花期表格和任务列表](docs/windows-writing.png)

切换到「阅读」模式，查看排版后的数学公式和流程图。下图使用内置的「夜航」主题。

![页澜 v1.0.0 Windows 深色阅读界面，显示日均温公式和观测数据处理流程图](docs/windows-math.png)

### Android

左图是即时编辑，右图是阅读模式。

<p align="center">
  <img src="docs/android-writing.jpg" width="39%" alt="安卓即时编辑界面，显示海边观测手记、任务列表和潮位表">
  <img src="docs/android-reading.jpg" width="39%" alt="安卓深色阅读界面，显示潮位公式和测量流程图">
</p>


## 功能说明

| 功能 | 使用方式 |
| --- | --- |
| 即时、源码与阅读 | 光标移入时编辑 Markdown 标记，移开后查看排版。切到源码模式可直接编辑原文。 |
| 多文档编辑 | 每篇文档独立保留光标、滚动位置和撤销记录。Windows 支持拖入多篇文档，按 `Ctrl + Tab` 可切换标签。 |
| 长文写作 | 通过标题大纲定位章节，查看字数，查找和替换文字。开启专注模式可以隐藏侧栏和工具栏。 |
| Markdown 排版 | 支持表格、任务列表、引用、链接、语法高亮代码块，以及 PNG、JPEG、SVG 等本地图片。 |
| 文档跳转 | 在阅读模式点击相对链接打开另一篇文档，或通过 `#章节名` 跳转。Windows 在即时和源码模式下可用 `Ctrl + 单击` 打开链接。 |
| 公式与流程图 | 支持行内公式、独立公式和 Mermaid 流程图。打开[公式与流程图示例](examples/formulas-and-flow.md)即可试写。 |
| 外观设置 | 分别调整正文与代码的字体、字号，设置行高和背景图片。可导入、切换和导出主题，也可以参考[主题开发手册](docs/Theme-Guide.zh-CN.md)设计自己的主题。 |
| 保存与分享 | 保存 Markdown 原文，导出 HTML，或使用系统打印服务另存为 PDF。安卓端还可以通过「文件」菜单分享文档副本。 |

在 Android 上打开本项目的 `README.md` 时，点「文件 → 选择文档和图片目录」，选中同时包含 `README.md`、`docs` 和 `assets` 的项目文件夹，即可查看截图并打开本地文档链接。

## 缓存说明
虽然页澜是免安装的单文件 EXE，但用户数据保存在 Windows 的 AppData 目录中，所有版本都会读取同一份配置。
```
C:\Users\username\AppData\Local\FolioInk\
├── profile\       # 用户配置及缓存
├── recent.txt     # 最近打开的文档记录
└── runtime\       # 运行时组件
```
**注：username为自己电脑账户的用户名。**

## 博客地址
https://blog.csdn.net/qq_36533690/article/details/173151393