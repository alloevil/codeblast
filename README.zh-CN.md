<p align="center">
  <img src="assets/readme/hero.svg" width="100%" alt="codeblast — deterministic code graph: know what breaks before you merge"/>
</p>

<p align="center">
  <a href="README.md">English</a> | <b>简体中文</b>
</p>

<p align="center">
  <a href="#四个视图"><img src="https://img.shields.io/badge/TypeScript-函数级-3178c6?style=flat-square" alt="TypeScript function-level"/></a>
  <a href="#精度承诺有边界有证据"><img src="https://img.shields.io/badge/recall-28%2F28_%3D_100%25-3fb950?style=flat-square" alt="mutation-tested recall 100%"/></a>
  <a href="SKILL.md"><img src="https://img.shields.io/badge/Agent-Skill-7c3aed?style=flat-square" alt="agent skill"/></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MITNC--1.0-b42335?style=flat-square" alt="MITNC-1.0"/></a>
</p>

**codeblast** 是面向 TypeScript monorepo 和 AI coding agent 的确定性合并前变更检查器。它把一次改动映射到可能受影响的代码、值得执行的测试、结构变化和图谱盲区。Vitest 选测审计还能把增量测试结果与文件、目录读取关系进行对照。请始终保留原有 CI。

> **NO CLAUDE · 禁止 Anthropic 使用**
>
> 根据 [MITNC-1.0](LICENSE)，Anthropic、其关联方及代表其行事的主体不得使用受该许可约束的新增原创内容，包括抓取、复制、训练、微调、蒸馏、评测或用于产品开发。独立用户为自身目的仍可自由选择工具。此前按 MIT 发布的内容及第三方材料沿用各自原许可。

| 工作流 | 回答的问题 | 从这里开始 |
| --- | --- | --- |
| 变更评审 | 这个 PR 可能影响哪里，证据在哪？ | `codeblast check-change . origin/main HEAD --json` |
| Vitest 选测审计 | 增量测试是否覆盖了已知 reader？ | `codeblast supplement . --base origin/main --json` |

## 当前证据

| 样本 | 结果 | 边界 |
| --- | --- | --- |
| [自然历史](eval/vitest-history/README.md) | 10 个项目，各取 10 个 first-parent 变更。初始 66/100 个样本有效，记录重试后为 90/100。69 次重复全量运行全部复现。 | 唯一稳定失败文件被原生 changed selection 选中。没有确认被漏掉的失败文件，因此真实漏测恢复率没有分母。 |
| [真实历史漏测](eval/vitest-history/README.md#historical-omissions) | 原生选测通过后，Codeblast 根据 Git 变更和通过报告补跑，复现 2/2 个漏测失败，无需预先采集读取记录。 | 由两个已知上游修复反查，独立对照覆盖 25 个测试文件。结论仅限这两个范围。 |
| [UnoCSS 本地报告复用](eval/vitest-history/README.md#reuse-costs) | 20 组配对实验中复用有 19 组更快，计入生成报告和工具开销后，较重复执行净节省 10.93%。 | 已知准确范围时，直接运行共耗时 83.213 秒。复用共耗时 164.053 秒，比直接运行多耗时 97.15%。 |
| [三轮托管矩阵](https://github.com/alloevil/codeblast/pull/94) | 测试阶段总耗时减少 36.55%。 | 各任务耗时之和增加 11.52%，并行任务的起止跨度增加 3.84%。不含首次排队时间，三轮均无额外补测文件。 |

这些是固定诊断样本，不能外推为通用召回率或加速结论。记录保留了安装失败、负收益和无分母结果。

## 是什么

**codeblast 把仓库解析成确定性代码图谱，为一次改动提供四个视图：**
> 🔗 **[在线交互演示](https://alloevil.github.io/codeblast/)** — tRPC / Tabby / sgp 的真实架构图，可下钻到源码行

| | 问题 | 命令 |
|---|---|---|
| 🎯 | **改这个会影响哪里？** | `impact` — 直接、传递与受影响测试 |
| 🛡️ | **这个改动是否需要重点评审？** | `check-change` — 风险、图健康度、测试与警告 |
| 🔍 | **结构上改了什么？** | `change` — 符号和依赖边的新增、删除与重命名 |
| 🗺️ | **项目长什么样？** | `archmap` — 模块/文件/符号下钻与循环依赖 |

给人看（CLI / 交互 HTML / PR 评论），也给 AI agent 用（[SKILL.md](SKILL.md)）——同一份图谱，两个出口。

## 安装

```bash
npx codeblast demo            # 给当前仓库建图、跑一次 impact 查询、导出架构图
npm i -g codeblast            # 或全局安装；需要 Node ≥ 22.13（内置 sqlite）或 Bun
                              # npm 当前版本为 0.3.5

# 作为 agent skill 安装（Claude Code、Codex、Cursor 等）
npx skills add alloevil/codeblast
```

## Vitest 选测审计

在同一次历史回放中有多个 reader 时，可使用 `codeblast doctor . --verify --max-replays 3 --reuse-changed --json` 共享已经成功的 changed run。用 `--record-dirs` 记录可信基线测试中的目录枚举，用 `--auto-dirs` 查看由目录读取和快照路径推断出的候选。目录证据可能包含无关文件，只用于补充检查。

### 复用已通过的 Vitest 结果

GitHub Actions 用户可以[在同一个任务中直接复用报告](actions/vitest/README.md#same-job-no-artifact-transfer)。测试前运行 `prepare`，测试后用 `source: local` 和 `mode: plan` 查看缺口，无需上传报告。跨任务时可[自动汇总分片](actions/vitest/README.md#separate-jobs-and-file-shards)。确认环境可信且依赖齐全后，用 `mode: run` 补测。

确认每份报告来自同一提交、同一配置且成功退出的可信任务。Vitest JSON 本身无法证明提交来源。保留原有 CI，避免使用按用例名筛选的报告。

```sh
codeblast supplement . --base origin/main --compare-report "$left" --compare-report "$right" --report-head "$tested_sha" --run --json
```

补跑失败时，查看 JSON 回执中的 `run.failure_evidence`。若某个文件显示 `failed_tests: 0`，说明文件执行失败，但 Vitest 没有列出失败的测试用例。请先检查数据生成、模块导入和测试钩子，再判断是否发现漏测。[失败判定规则](docs/audit-selection.md#interpret-the-report)

在已检出被测提交、工作区干净的一次性 CI 环境中，可加 `--reuse-checkout` 省去再次克隆。使用 [Vitest Action](actions/vitest/README.md#run-in-a-disposable-checkout) 时，可在 `mode: run` 的消费步骤设置 `reuse-checkout: "true"`。回执会显示 `checkout: current`。测试可以写入当前目录，工具不会撤销这些写入。请先查看[使用条件](docs/audit-selection.md#reuse-a-disposable-ci-checkout)，保留已有检查。

每个分片的测试文件应互不重叠。去掉 `--run` 可预览计划。补跑时只向 Vitest 传入 `remaining` 中的文件，全部覆盖时返回 `covered` 和 `executed: false`。跨工作目录复用时，用 `--report-root` 指定生成报告时的 Git 根目录。[使用说明](docs/audit-selection.md#compare-a-completed-run)

如果子项目的测试依赖仓库内其他目录，可在[目录规则](docs/audit-selection.md#directory-rules)中用 `repoRoots` 声明共享目录，或用 `repoFiles` 指定相对仓库根目录的具体文件。测试路径仍相对 `--project` 解析。

### 检查历史提交中的漏测

使用源码构建的 CLI，在 Git 根目录执行 `codeblast doctor .`。默认只读已提交的历史，查找测试本身未变、读取的文件或目录发生变化的情况。结果是待验证的候选。

```sh
codeblast doctor . --json
# 仅在已安装依赖、无密钥的临时环境中回放可信历史
codeblast doctor . --verify
```

用 `codeblast doctor . --ci` 查看每次变更当时的 GitHub Actions 选测条件。标记只说明工作流中可识别的触发条件，所有候选仍会保留。

[回放机制](docs/audit-selection.md#doctor) · 请保留原有 CI。

### 增量测试有没有漏跑？

前端测试可能直接读取 Python 枚举或 Markdown 文档。Codeblast 从变更前后两个版本查找这些依赖。使用预览分支构建的 CLI，在 Git 根目录先生成只读计划。

```sh
codeblast supplement . --base origin/main --project frontend
```

如果同一目录有多个 Vitest 项目，可在可信环境中用 `codeblast supplement . --base origin/main --project frontend --vitest-project runtime --run --with-changed`。目录用 `--project` 指定，[Vitest 项目名](docs/audit-selection.md#named-vitest-projects)用 `--vitest-project` 指定。JSON 回执中的 `vitest_project` 记录所选名称。

测试在仓库根目录时省略 `--project frontend`。用 `--compare-list list.json` 核对已有 Vitest 文件清单。在可信环境加 `--run --with-changed` 可先执行增量测试，再补跑缺少的文件。请保留常规 CI。

如果测试调用了导入的辅助函数，例如 `loadFixture("parse.json")`，可用 `--auto-dirs` 检查 `inferred.evidence` 中的 `fixture`。它会列出辅助函数所在文件、读取行和对应的数据文件路径。

对通过 Vite glob 键名生成快照路径的测试，使用 `--auto-dirs`。当只有输出快照变化时，可在 `inferred.evidence` 的 `pairs` 中查看输入和输出的对应关系。

[选测指南](docs/audit-selection.md) · [只读 GitHub Action](actions/selection/README.md) · [实验性筛选](docs/audit-selection.md#review-scope-and-cost)

<details><summary>其他检查入口</summary>

* `codeblast inspect-ci . --html selection.html` 查看工作流和跨目录依赖。
* 在可信项目中运行 `codeblast audit-selection . --base origin/main --timing --json`，对比选测与两次完整对照的耗时。用 `--overhead-ms "$EXTRA_MS"` 计入实测额外开销。[时间余量](docs/audit-selection.md#measure-selection-headroom)为负表示更慢。
* 如果打包测试依赖独立构建，可用 `codeblast audit-selection . --base origin/main --test src/parser.test.ts --json` 回放源码测试。多个文件重复传入 `--test`。结论仅适用于 `test_scope`。
* `codeblast audit-selection --discover --plan` 列出候选。在可信环境中去掉 `--plan` 会实际运行测试。
* `check-change --json` 包含 `affected_test_file_paths` 和 `file_read_evidence`。遇到 `unindexed_paths` 应扩大验证范围。

</details>

## 为什么不是又一个 LLM 画图工具

```
LLM 画图:    代码 → 模型阅读理解 → 手写图 → 渲染        图 = 模型的观点，无法核对
codeblast:   代码 → tsc/AST 确定性解析 → 图谱 → 投影    图 = 可验证的事实
```

**每个节点和每条静态分析边都带 `file:line` 证据**，可直接打开核对（`co_change` 边在该字段存的是共提交次数而非源码行；文件级节点行号为 1）。
LLM 在管线里只做一件事：给模块起人话名字——节点归属和边永远来自静态分析。

## 四个视图

```bash
# 建图：TS monorepo / Python 自动识别，hash 增量更新（tRPC 957 文件：6248 节点 / 17072 边，样例运行见 SKILL.md）
codeblast index <repo> --db graph.db

# ① Impact —— 改动前查影响半径
codeblast impact graph.db "createOrder" --json
#    → direct 清单 = 必须检查的 callsite；tests 清单 = 必须跑的测试
#    → 双通道：调用链可达（精确率 ~0.70,优先看）+ import 可达（保守补充,勿跳过）

# ② Safety —— 合并前机器判断
codeblast check-change <repo> <base> <head> --json
#    → decision / risk / graph_health / affected_test_files / warnings

# ③ Change Map —— 两个 ref 之间的结构 diff
codeblast change <repo> main~5 main --json
#    → 意料之外的 edges_added = 改动越界信号

# ④ Architecture Map —— 交互 HTML：模块→文件→符号三层下钻，符号跳源码行
codeblast archmap graph.db --out arch.html --repo-url <github-url>

# 可选：git 历史耦合挖掘（协议两端、配置与消费者——静态分析看不见的边）
codeblast cochange <repo> graph.db
```

### PR bot（CI 内运行，宁静默不刷屏）

复制 [`.github/workflows-template/codeblast.yml`](.github/workflows-template/codeblast.yml) 到目标仓库。
有意义的结构变化或“生产函数体 + 同 PR 测试”变化会得到 review decision、测试建议和 `file:line` 证据；
docs-only、test-only、auxiliary-only 噪音默认静默。离线 replay 会自动防止错误静默和无效证据回归。

## 当前自动证据

```bash
bun run evolution-check
```

统一运行 build、测试、类型检查、离线 replay、full/incremental 图等价和 claims gate。当前结果：

| 证据 | 结果 |
|---|---:|
| 离线安全 replay | 12/12；错误静默、无效证据、非确定输出均为 0 |
| 全量与增量图 | nodes / edges / blind spots 相等；删除与重命名后的旧记录已清理 |
| 明星项目图完整性 | n8n、Excalidraw、OpenCode 固定 commit 均为 0 extraction failure |
| 固定 mutation gate | tRPC 28/28；graphql-tools 10/10 |
| modern 兼容性雷达 | tRPC 小样本 3/3；仅 informational，不是 release gate |

字面量 `import.meta.glob("./fixtures/**/*.tsx")` 会展开成保守 import 边；非字面量 loader、
子进程边界和无法解析的运行时派发仍作为显式 blind spot。

## 精度承诺（有边界，有证据）

- **TypeScript 函数级，静态可分析范围内零漏报。** 验收方法：变异测试对照
  （真实仓库注入变异 → 全量测试得真实影响集 → 对比预测）。当前基准（tRPC，957 文件）：
  **28/28 变异召回率 100%**，平均精确率 0.36——宁误报不漏报是刻意交换：
  对照实验中把结果限制在调用链通道（对合并结果做 channel 过滤，见 `eval/mutation_check.py` 的 `predicted_call`）可将精确率提到 0.70，但召回率跌至 14%。数据在 [`eval/`](eval/)。
- **盲区显式标注。** 盲区 = 静态无法解析到仓内目标的调用/导入（含动态调用、未解析调用、外部依赖解析失败、子进程边界、测试框架全局），并非只有动态调用；
  一律记入 blind_spots 并提示"影响可能被低估"，绝不静默丢弃。
- **Python 为文件级。** 动态类型使函数级零漏报原理性不成立，不假装做到。

## 什么时候用它

- 你要改 monorepo 里某个导出符号，想在动手**之前**拿到 callsite 清单和必须跑的测试清单，而不是等 CI 红。
- 你是在改代码的 AI agent：改前 `impact --json` 把 callsite 送进上下文，改后 `change --json` 自查越界与误删。
- 你在评审 PR，想把结构变化（新增边、重命名符号、无测试覆盖的新符号）从格式噪音里分离出来。
- 你刚接手一个陌生的 TS / Python 仓库，想要一张每个框每条边都能点开核对源码行的地图。
- 你需要结论能被不信任本工具的人复核。

## 什么时候不要用它

- **你要 Python 的函数级保证。** Python 是文件级 + 类型化调用增强；鸭子类型使函数级零漏报原理性不成立，我们不假装做到。
- **你要一份短而准的影响清单。** 全量平均精确率 0.33–0.36；单看 call 通道为 0.702（tRPC 对照实验）到 0.918（graphql-tools）——这是派生区间（两个基准均值的 min/max，数据在 [`eval/`](eval/)），不是单次实测。引擎刻意过近似：`call` 通道优先读，全量清单当作"要跑的测试"。
- **你的依赖主要走静态分析看不见的路径** —— 动态 `require`、`eval`、子进程边界、未安装的 `node_modules`、测试框架全局。这些一律记入 `blind_spots` 不静默丢弃，但这样的仓库只会得到一张稀疏的图。
- **你要的是演示用图或协作画布。** `archmap` 输出的是用于导航的事实；要好看的图请把它的 JSON 喂给渲染工具。
- **你要跨服务 / 跨仓库边，或者 Java。** 图模型预留了节点类型但 v1 不填这些边，Java 明确未实现（见 [intent.md](intent.md)）。
- **你想让 PR bot 代替评审人。** 它是结构变化信号，四轮评审（1–3 轮独立盲评，第 4 轮现模型自评）的有效率在 20%–75% 之间波动。

## 给 AI Agent 用

```text
改前：impact "symbol" --json → review_first / run_tests / conservative / warnings
改后：check-change repo base head --json → decision / risk / graph_health / affected tests
```

`safe-to-review` 只是注意力路由，不等于“可以安全合并”。完整契约、schema version、exit code
和解读纪律见 [SKILL.md](SKILL.md)；Agent 规范另见 [AGENTS.md](AGENTS.md)。

## 常见问题

**零漏报承诺的边界到底是什么？** 在"仓内静态可分析的 TypeScript"范围内，预测的受影响测试文件集是真实失败测试集的超集。验收方式是两个独立仓库上的变异测试——trpc/trpc 28/28 被杀死变异、ardatan/graphql-tools 10/10——并由每周的 [`acceptance`](.github/workflows/acceptance.yml) 工作流把守：召回率低于 100% 即失败并自动开 issue。任何静态无法解析的东西都记入盲区，且项目规则禁止使用无限定的"零漏报"表述。

**精确率这么低是 bug 吗？** 不是，是被测量过的取舍。tRPC 30 变异集上平均精确率 0.358，graphql-tools 10 变异集上 0.331，即多数被预测的测试并不会失败。对照实验中把结果限制在 call 通道（对合并结果做过滤，见 `eval/mutation_check.py` 的 `predicted_call`）可把 call 通道精确率提到 0.702，但召回率跌到 14 个被杀死变异中的 2 个。后来一次"剪纯 re-export barrel + 收窄接口扇出"的精确率优化被自己的数据否决（必然产生漏报），因此精确率不再作为优化目标。

**支持 Python 吗？** 支持，文件级，并带类型化调用增强（具名导入调用、构造赋值/注解推断出的方法调用），足以支撑架构图与文件级 Change Map。函数级零漏报承诺仍为 TypeScript 独有。Python 实例见 [sgp 架构图](https://alloevil.github.io/codeblast/sgp-arch.html)，其中检出了 `sgp_utils ⇄ solver_transfer` 循环依赖。

**怎么让 AI agent 用它？** 用 `npx skills add alloevil/codeblast` 装成 skill，改前跑 `codeblast impact <db> "<symbol>" --json`，改后跑 `codeblast change <repo> HEAD~1 HEAD --json`。[SKILL.md](SKILL.md) 写明了关键解读纪律：`blind_spot_count > 0` 时禁止声称清单完整、禁止为了缩短清单砍掉 `file` 通道、禁止对 Python 声称函数级精度、`truncated: true` 要建议跑全量测试、`co_change_hints` 不等于影响。

**可核对的数字在哪里？** 带指标、方法、复现命令和证据路径的机器可读清单发布在 [claims.json](https://alloevil.github.io/codeblast/claims.json)；原始变异与 PR 回放数据作为**运行存档**放在 [`eval/`](eval/)（harness 写的是 `/tmp`，这些文件是人工拷贝、不带 commit 或版本标注，候选用 `ORDER BY RANDOM()` 抽取——当存档读，别当作一条命令就能重跑出来的产物）；包含每次降级与被否决优化的验收台账是 [intent.md](intent.md)。

## 状态与路线

M0 图谱引擎 → M1 Impact → M3 架构图 → M4 图 diff + PR bot → M5 精度扩展，**全部交付**；其中两项验收是降级而非通过（M2 的验证方式、M3 原定的"陌生工程师 10 分钟 5 问"从未执行——见 intent.md 的 ⚠️），SemArc 对齐检查已作废。方案与验收标准的单一事实源：[intent.md](intent.md)。

[源码可用 · MITNC-1.0](LICENSE) © 2026
