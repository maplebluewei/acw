# AxisCrossWeave 竞赛演示 · 设计规范

## 定位

- 受众：技术创新比赛评委｜场合：10 分钟路演
- 行业风格：科技互联网 · 深色科技风（与 ACW 面板品牌一致）
- 主线：时代背景 → 四道墙 → 统一适配层 → 四大能力 → 工程/场景/竞品 → 价值愿景 → 结语

## 画布与安全区

- 1280×720，padding 60（安全区 x 60–1220 / y 60–660）
- 页眉 60–84｜标题 108–165｜正文 189–646｜页脚 670–700

## 配色（深色科技）

- 底色 bg: `#080B16`；卡片底 `#111730` / `#141B38`
- 正文 on_deep: `#E8EDF7`；辅助 muted: `#8A94AC`
- 主色 accent: `#4F8DFF`（蓝）；辅色 accent2: `#8B7CFF`（紫）
- 强调 accent3: `#2DD4BF`（青）；结论/关键数字用蓝紫青
- 分隔线 line: `#232C4A`；渐变仅 accent → accent2
- 主色占比：Hero 页 15–20%，其余 ≤5%

## 字体

- 中文：Source Han Sans SC（思源黑体）｜西文/数字：Arial
- 封面主标 88–104｜章节大字 60｜页面主标 34–40｜卡片小标 22–26｜正文 18–20｜脚注 14

## 视觉母题

- 页面顶部 3px 蓝→紫→青渐变细条（全篇固定）
- 页脚左下角 8×8 蓝色方块 + "AxisCrossWeave" 字样 + 页码右对齐
- 卡片统一 1px `#232C4A` 描边、圆角 8、无阴影

## 配图清单（均为项目真实素材）

| 文件                        | 用途                      | 页    |
| :-------------------------- | :------------------------ | :---- |
| logo/acw.svg                | 封面 Logo（反色处理）     | 1     |
| *-pixel.svg                 | 七宿主官方像素图标        | 1/2/6 |
| why-dark.svg                | 人做路由器 → 智能体编排   | 2     |
| design-dark.svg             | 七宿主围绕 ACW 适配层总览 | 4     |
| async-sequence.svg          | 异步委派时序（发出即走）  | 5     |
| peer-mesh.svg               | 七宿主全对称互联拓扑      | 6     |
| cuj-acw-swarm-directive.svg | 指令链 fork/join          | 7     |
| acw-panel.png               | 独立控制台                | 8     |
| sidebar-extension.png       | 宿主侧边栏                | 8     |
| architecture-dark.svg       | 五层零依赖技术架构        | 9     |
| cuj-*.svg / gif             | 四场景 CUJ                | 10    |
| swarm-network.svg           | N×(N−1) 协作网络          | 12    |

插图和 PPT 同为深色科技风：底色 `#080B16`、卡片 `#111730`、描边 `#232C4A`，
主色蓝 `#4F8DFF` / 紫 `#8B7CFF` / 青 `#2DD4BF`。重绘与新增图均为内嵌中文的 SVG，
`upsert-dsl --strict-resources` 校验可正常解析。

## 页面角色与版式

1 封面 hero/满底大字报｜2 背景 supporting/左图右文｜3 痛点 supporting/四象限｜4 方案 supporting/架构图+入口条｜5 协议 hero/表格+原语链｜6 互联 supporting/图标矩阵｜7 acw-swarm 蜂群 hero/原语表+动图｜8 可视化 supporting/双图｜9 架构 supporting/分层｜10 场景 supporting/四宫格｜11 竞品 supporting/对比表｜12 价值一 peak/金句+四点｜13 价值二 supporting/五点｜14 结语 hero/宣言
