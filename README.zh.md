# 有人云 USR IoT

用 DeepSeek Harness 智能体只读访问 [有人云](https://cloud.usr.cn)（USR IoT）账号。
本插件把有人云开放 API 封成 14 个只读智能体工具，并附带两套技能，保证每次读取都
省调用、不出错。

跨平台：服务端是零依赖的纯 Node ESM，Node 22+ 就能跑。无需 `npm install`，无需编译。

## 智能体能做什么

- 验证凭证、读取账号信息。
- 列设备及在线状态；看单个设备绑定的网关和 Modbus 从站。
- 列设备的点位定义，一次读取最多 20 个点位的当前值。
- 拉单个点位在指定时间段的历史曲线。
- 查报警历史。
- 列网关、看网关详情。
- 遍历组织树。
- 查网关上下线记录和 GPS 轨迹。

全部只读。原因见[为什么只读](#为什么只读)。

## 首次使用前

两件事，除了说明的以外都在 `cordis.patch.yml` 里改：

**1. 把 `args[0]` 指向你机器上的服务端。** 仓库里填的是作者的路径，你的不一样。
必须用绝对路径，因为 MCP 客户端是从 harness 的工作目录启动子进程的。

```yaml
        args:
          - 'D:\AgentWorkSpace\CodingAgent\DSH_Plugin\usr-iot\server\index.mjs'
```

**2. 配好你的凭证。** 每个有人云账号的 appKey/appSecret 都不一样，API 用法是同一套。
两条路：

```bash
# 路线 1（推荐）：gitignore 掉的独立文件
cp credentials.example.json credentials.json
# 编辑 appKey / appSecret
```

```yaml
# 路线 2：patch 的 env 块
        env:
          USR_APP_KEY: 'your-app-key'
          USR_APP_SECRET: 'your-app-secret'
```

路线 2 会把密钥写进被跟踪的文件——用了就别把改好的 patch 提交上去。

> appKey/appSecret 在有人云控制台 → 扩展功能 → 功能中心 → 二次开发 里申请。

**为什么不能用 shell 环境变量？** DSH 的 MCP 客户端会把子进程环境里匹配
`KEY|SECRET|TOKEN` 的变量清掉，所以 `export USR_APP_KEY` 传不到服务端。必须走上面
两条路之一。

`failOnStartupError` 故意设成 `false`：没有凭证、或账号没开二次开发权限的机器照样
能启动 harness，只是拿不到 USR 工具。

## 服务端

`server/` 是手写的零依赖 ESM：

| 文件 | 作用 |
|---|---|
| `index.mjs` | stdio 上的 MCP 协议（换行分隔的 JSON-RPC 2.0）与工具目录 |
| `tools.mjs` | 14 个工具实现，一个函数一个工具 |
| `lib/auth.mjs` | 取 token、解 JWT 拿账号名、发现历史调度地址 |
| `lib/client.mjs` | `fetch` 封装：超时、状态映射、类型化错误 |
| `lib/credentials.mjs` | 环境变量优先、文件兜底的凭证解析 |
| `lib/errors.mjs` | 错误类型 |

它只实现这个服务端需要的 MCP 部分——`initialize`、`tools/list`、`tools/call`、
`ping`——不宣告 resources 和 prompts。手写传输层正是"克隆即用"成立的原因：官方 SDK
对一条 stdio 连接来说依赖太重。

## 技能

两套技能按需加载：

| 技能 | 用来做什么 |
|---|---|
| `usr-iot-ops` | 操作纪律与红线：先验证再查询、禁止轮询实时值接口、限流上限、毫秒/秒边界、两套 `deviceNo` 命名空间，以及症状→原因对照表。 |
| `usr-iot-query` | 从"未知账号"走到"一个具体数值"的固定走法：设备发现 → 点位发现 → 取值/取历史，含参数模板、返回结构、五步验证样例。 |

## 工具面

14 个只读工具，约 3.5k prompt token——足够小，所以默认全量。想再省：

```yaml
    - id: usr-iot
      name: 'dsh-usr-iot-plugin'
      config:
        toolSurface:
          mode: allow
          allow: []          # 空 = 内置 8 工具骨架
```

骨架是"从未知账号走到一个数值"的最短链路：自检、账号、设备列表、设备详情、点位、
当前值、历史、报警。去掉的是网关和组织那几个长尾。

裁剪是静态掩码：裁掉的工具在改配置前不可达。

## 为什么只读

有人云 API 的写操作——建删设备、改点位、下发指令——能改变物理设备的状态。那需要
单独的设计、单独的确认纪律、单独的授权，而不是在监控插件上挂个复选框。本插件不实现，
技能里也明确写死，不让模型拿只读工具去试着够。

## 需要知道的限制

- **限流是硬墙。** `getAuthToken` 3 次/分钟（服务端缓存 90 分钟来压住），数据接口
  10 次/分钟。实时值接口官方原话"严禁频繁调用"——技能禁止轮询它。
- **对外毫秒，上游有时是秒。** 报警和网关历史接口上游要秒，服务端内部转换。传秒会
  直接查到 1970 年。
- **两套 `deviceNo` 命名空间。** 下挂设备和网关在上游是两个标识（`cusdeviceNo` vs
  `deviceNo`）；工具统一了字段名，但值不可互换。
- **覆盖是子集。** 封了 14 个常用只读接口，开放 API 还有更多。
- **一次安装一个账号。** 多账号要装多份，用不同的 `serverName`。

## 数据与隐私

有人云账号里通常有真实客户项目名、设备 SN、GPS 坐标和公司信息。技能里写明了脱敏
要求：正文不贴完整 SN、不整段贴 `usr_get_user` 输出、GPS 只在位置本身是问题时才给。

## 许可

MIT。`server/` 改写到 `AC-Energy-Monitor` 的 `usr-iot-plugin`（同样 MIT），从
TypeScript 转成零依赖 ESM，并补了手写的 MCP 协议层。详见 `NOTICE`。
