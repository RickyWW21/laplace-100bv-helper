# 100B VTubers Auto Helper

适用于 [100B VTubers ✽ LAPLACE](https://laplace.live/100bv) 的纯前端浏览器控制台自动化脚本，支持自动领取市场刷新卡包、一键开启全部宝箱与一键全开所有已拥有卡包。

## 功能特性

- **全自动挂机循环**：自动监测市场刷新（15 分钟货架、5 分钟基础包、每 10 级黄金真实主播包）→ 自动领取 → 切回主页自动开光宝箱 → 自动开完所有卡包并关闭升级弹窗。
- **一键全开卡包**：自动遍历卡包栏，通过无障碍点击分支直接拆包并自动推进翻牌，同时顺带开启升级获得的宝箱。
- **一键全开宝箱**：自动触发顶部「宝箱」按钮并等待动画队列结束。
- **立即领市场包**：一键领取当前货架全部未领卡包与可用的特殊卡包。
- **内置礼物码生成器**：在悬浮面板输入任意 B 站 UID 即可生成并一键复制对应的 `V1` 礼物码，同时支持控制台 API 生成与解码校验。
- **悬浮控制面板 + 控制台 API**：自带右下角悬浮面板，同时暴露 `window.__100bvHelper` 供命令行调用；同时兼容中文与英文界面。

## 使用方法

1. 在浏览器中打开 [https://laplace.live/100bv](https://laplace.live/100bv) 并完成页面加载。
2. 按 `F12`（或 `Ctrl+Shift+I`）打开开发者工具，切换到 **Console（控制台）**。
3. 复制 [100bv-auto-helper.js](./100bv-auto-helper.js) 的全部内容，粘贴到控制台并回车。
4. 页面右下角会出现 **「100B VTubers 助手」** 悬浮面板，点击按钮即可运行。

### 控制台 API

```js
__100bvHelper.start();                              // 开启全自动挂机
__100bvHelper.stop();                               // 停止当前任务
__100bvHelper.claimMarket();                        // 立即领取市场包
__100bvHelper.openChests();                         // 一键全开宝箱
__100bvHelper.openAllPacks();                       // 一键全开所有卡包（含途中获得的宝箱）
__100bvHelper.generateGiftCode('3493260125276695'); // 按 B 站 UID 生成 V1 礼物码
__100bvHelper.decodeGiftCode('V1.-5iqlTQTLRTg_8jv.cvz43r'); // 解码并校验 V1 礼物码
__100bvHelper.destroy();                            // 停止并移除悬浮面板
```

## 提速技巧与注意事项

- **大幅提速开包动画**：在操作系统设置或 Chrome DevTools（`Ctrl+Shift+P` → 搜索 `Emulate CSS prefers-reduced-motion: reduce`）中开启「减少动态效果」，撕包动画将缩短至 `80ms`，翻牌等待降至 `0ms`。
- **保持标签页前台可见**：游戏前端在 `document.hidden === true` 时会暂停开包计时器，挂机时请保持该标签页处于可见状态（可单独拖出一个小窗口置于屏幕角落）。
- **安全性说明**：本脚本仅通过模拟正常 DOM 点击操作运行，不直接改写 `localStorage` 存档，避免触发游戏 Zod 校验失败导致的存档重置风险。

## 真实主播礼物码数据表

仓库附带 [vtuber_gift_codes.xlsx](./vtuber_gift_codes.xlsx)，整理自最新卡池数据源（共 **9,653** 条真实主播，含隐藏 `SEC` 卡 `ハイルラプラス` / UID `3493260125276695`，已适配新版 9 档稀有度 `N / UC / R / SR / SSR / UR / SP / SSP / SEC`，`SEC` 置顶，其余按粉丝数降序排列），包含字段：
`UID`、`名称`、`礼物码`、`稀有度`、`评分`、`粉丝数`、`舰长数`、`视频数`、`社团/机构`、`直播间号`。

## License

[MIT](./LICENSE)
