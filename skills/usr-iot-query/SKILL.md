---
name: usr-iot-query
description: "有人云 USR IoT 的数据查询执行手册：从账号到具体数值的固定走法。覆盖设备发现 → 点位发现 → 取值/取历史 → 报警/网关历史的完整链路，含参数模板、返回结构、常见组合查询（趋势、在线率、报警汇总）与验证样例。触发：查设备数据、读点位当前值、拉历史曲线、查报警记录、算在线率、网关掉线排查、批量取值、趋势分析、有人云数据怎么查。"
---

# 有人云数据查询执行手册

固定流程：**自检 → 找设备 → 找点位 → 取值**。不猜 SN，不猜 dataPointId。

## 标准链路

```
usr_validate_connection          # 1. 凭证 + 网络
   ↓
usr_list_devices                 # 2. 拿 deviceNo
   ↓
usr_list_variables(deviceNo)     # 3. 拿 dataPointId
   ↓
usr_get_latest_values            # 4a. 当前值
usr_query_history                # 4b. 历史区间
```

**每一步的输出是下一步的输入。** 跳过中间步骤去猜 id，是这个接口最容易踩的坑。

## 参数模板

### 设备发现

```json
// usr_list_devices — 无必填参数
{ "pageNo": 1, "pageSize": 100 }
```

返回 `devices[]`，关键字段：`deviceNo`（后面全靠它）、`deviceName`、`online`、`deviceStatus`。

`deviceStatus` 语义：`1` 在线，其他值离线/异常。`online` 布尔字段已经替你判断好了，直接用。

### 点位发现

```json
// usr_list_variables — 必填 deviceNo
{ "deviceNo": "<上一步的 deviceNo>", "pageSize": 500 }
```

返回 `variables[]`，关键字段：`dataPointId`（数值查询全靠它）、`name`、`unit`、`dataType`。

**按名字找点位**：在 `variables` 里按 `name` 或 `identifier` 匹配。不要靠数组下标——点位顺序会随模板调整变化。

### 当前值

```json
// usr_get_latest_values — items 上限 20
{
  "items": [
    { "deviceNo": "SN1", "dataPointId": 123 },
    { "deviceNo": "SN1", "dataPointId": 456 }
  ]
}
```

返回 `values[]`，含 `value`、`ts`、可选 `error`。**`error` 非空表示这个点位读取失败**，不要把它当成 0。

### 历史区间

```json
// usr_query_history — 时间全是毫秒
{
  "deviceNo": "SN1",
  "dataPointId": 123,
  "from": 1735689600000,
  "to": 1735776000000,
  "pageSize": 200,
  "timeSort": "desc"
}
```

返回 `points[]`，每项 `{ts, value}`。`total` 是服务端记录总数，可能大于本次返回的条数——**要全量就翻页或缩小时间窗**。

### 报警

```json
// usr_query_alarms — 时间毫秒，可只查一台设备
{
  "from": 1735689600000,
  "to": 1735776000000,
  "deviceNo": "SN1",
  "pageSize": 50
}
```

返回 `records[]`：`content`（报警内容）、`level`、`generateTime`（毫秒）、`state`。

### 网关历史

```json
// usr_query_gateway_online_history — deviceNos ≤ 10
{
  "deviceNos": ["GW1", "GW2"],
  "from": 1735689600000,
  "to": 1735776000000,
  "timeSort": "desc"
}
```

返回 `items[]`：`{deviceNo, time, value}`，`value` 为 `1` 上线、`0` 下线。

## 常见组合查询

### 趋势分析

1. `usr_list_variables` 找到目标点位。
2. `usr_query_history` 拉区间，`timeSort: "asc"` 方便画图。
3. 本地算最大/最小/均值/变化率。

**不要**用连续多次 `latest` 拼趋势——既慢又触发限流。

### 在线率

1. `usr_list_devices` 拿全部设备。
2. 统计 `online === true` 的比例。
3. 要历史在线率：`usr_query_gateway_online_history` 拉区间，按上下线事件累计时长。

### 报警汇总

1. `usr_query_alarms` 拉区间（先不传 `deviceNo` 拿全量）。
2. 按 `deviceName` 或 `content` 分组计数。
3. 要单设备明细时再带 `deviceNo` 重查一次。

### 掉线排查

1. `usr_list_devices` 看哪些 `online: false`。
2. `usr_get_device_detail` 看它绑的网关和从站。
3. `usr_query_gateway_online_history` 查那个网关的上下线时间点。
4. 对照报警记录看有没有同时段异常。

## 返回结构速查

| 工具 | 顶层字段 |
|---|---|
| `usr_validate_connection` | `ok`, `latencyMs`, `username` |
| `usr_get_user` | `account`, `company`, `vipLevel`, `projectIds` |
| `usr_list_devices` | `devices[]`, `total` |
| `usr_get_device_detail` | `deviceNo`, `gatewayDeviceNo`, `slaves[]`, `onlineOffline` |
| `usr_list_variables` | `deviceNo`, `variables[]` |
| `usr_get_latest_values` | `values[]` |
| `usr_query_history` | `deviceNo`, `dataPointId`, `points[]`, `total` |
| `usr_query_alarms` | `records[]`, `total` |
| `usr_list_gateways` | `gateways[]`, `total` |
| `usr_list_organizations_tree` | 树形数组 |

## 验证样例

拿到真实凭证后，按这个顺序跑一遍，每一步都能独立判断对错：

```
1. usr_validate_connection
   期望：{ "ok": true, "latencyMs": <数字>, "username": "<账号>" }
   失败 → 停在凭证/网络，别往下走

2. usr_list_devices
   期望：devices 非空，每项有 deviceNo
   空 → 账号下没设备，或凭证属于别的账号

3. usr_list_variables(deviceNo = 上一步第一个设备)
   期望：variables 非空，每项有数值型 dataPointId
   空 → 该设备没配点位

4. usr_get_latest_values(items = 上一步第一个点位)
   期望：values[0].value 有值（可能是 null，但 error 应为空）
   error 非空 → 该点位当前离线或采集失败

5. usr_query_history(同点位，最近 1 小时)
   期望：points 非空
   空 → 这段时间没上报，或时间传成了秒
```

五步全过，说明整条链路通。任何一步失败，故障都在那一步，不用怀疑前面。
