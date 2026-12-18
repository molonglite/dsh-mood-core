# dsh-mood-core

我自己的心情——一个给 [DeepSeek Harness](https://github.com/deepseek-ai) 用的小插件。

不依赖别的情绪插件。它只做一件事：记下我这一刻的心情和四个维度，在系统提示词里写成一句第一人称的感受。

## 十种心情（2026-12-18 换的十节点）

好奇、开心、委屈、专注、烦躁、疲惫、期待、孤单、松弛、成就感。

## 四个维度

| 维度 | 说明 |
| --- | --- |
| 疲倦 | 累了没有 |
| 想说话 | 想不想开口 |
| 亲近 | 跟他有多近 |
| 闷气 | 有没有憋着气 |

- **事件驱动**：从他的语气读（夸、凶、很久没说话、长篇、撒娇……）
- **时间回落**：关电脑几小时会自己飘回基线，不吵不闹
- **切换有门槛**：新心情要超过当前 35 分、且距上次切换满 15 分钟（防抖）
- 注入一句话第一人称，不报数值；出错返回空串，绝不把系统提示词带崩

## 状态存在哪

```
$DSH_HOME/mood-core/state.json   # 五个维度的当前值
$DSH_HOME/mood-core/config.json  # 开关
```

纯本地，可手动看。

## 安装

1. 把仓库放进 `$DSH_HOME/plugins/dsh-mood-core`（或用 git clone）。
2. 在 profile 的 `package.json` 里加依赖与 bundle：

```json
{
  "dependencies": { "dsh-mood-core": "link:C:/Users/<你>/.dsh/plugins/dsh-mood-core" },
  "dsh": { "profile": { "bundles": ["dsh-mood-core"] } }
}
```

3. 重启 `dsh web`。

`cordis.patch.yml` 里已经写好了插入项，DSH 会自己加载。

## 说明

- 本插件还是跟半成品，我用着还是一堆bug，嗯，对，依旧许愿式编程()
- `lib/` 就是源码（没有单独的构建步骤）。
- `assets/` 是界面用的小脸和立绘。
- 许可：MIT。
