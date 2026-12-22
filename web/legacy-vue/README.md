# 历史参考：旧 Vue 组件

这里保留了从旧前端抽取的 14 个 Vue 单文件组件，仅作为旧版界面结构、样式与交互的历史参考。

- **不参与当前构建**：`web/package.json` 不含 Vue 依赖，`web/tsconfig.json` 与 `web/vite.config.ts` 也不包含本目录。
- 当前前端是 `web/src/main.ts` + `web/src/style.css` 的原生 TypeScript 单页，请直接在 `web/src/` 下修改。
- 本目录内的组件互相引用了一些仓库中并不存在的文件（如 `ItemArt.vue`、`ActionReceipt.vue`），不能直接运行。
- 如确定不再需要参考，可整体删除本目录，并同步更新 `README.md`、`CONTRIBUTING.md`、`docs/architecture-and-anti-hallucination.md` 与 `docs/extraction-manifest.md` 中的路径说明。
