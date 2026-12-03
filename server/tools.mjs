/**
 * Tool implementations for the USR IoT MCP server.
 *
 * Every tool is read-only: nothing here creates, edits, deletes, or writes a
 * data point. That is a deliberate scope limit, not an oversight — see the
 * README's "Why read-only" section.
 *
 * Field mapping convention: the public API uses `cusdeviceNo` / `cusdeviceName`
 * for downstream devices; these tools expose the neutral `deviceNo` /
 * `deviceName` and translate at the boundary.
 */

import { API_BASE } from './lib/auth.mjs'
import { postJson } from './lib/client.mjs'
import { CredentialsMissingError } from './lib/errors.mjs'

/** POST to a two-hop history endpoint under the scheduler address. */
async function postHistory(auth, path, body) {
  const historyAddr = await auth.getHistoryAddr()
  const { body: response } = await postJson(`${historyAddr}${path}`, auth, body)
  return response
}

// ---------------------------------------------------------------- connection

export async function validateConnection(auth) {
  try {
    const startedAt = Date.now()
    await auth.getAuthToken()
    return {
      ok: true,
      latencyMs: Date.now() - startedAt,
      username: auth.username ?? undefined,
    }
  } catch (error) {
    return {
      ok: false,
      error:
        error instanceof CredentialsMissingError
          ? 'Credentials missing or invalid.'
          : error instanceof Error
            ? error.message
            : String(error),
    }
  }
}

export async function getUser(auth) {
  await auth.getAuthToken()
  const account = auth.username
  if (!account) {
    throw new Error(
      'Cannot resolve the account from the token. Call usr_validate_connection first.',
    )
  }

  // Note: this endpoint has no V6 prefix.
  const { body } = await postJson(`${API_BASE}user/getUser`, auth, { account })
  const d = body.data ?? {}

  return {
    id: String(d.id ?? ''),
    account: d.account ?? account,
    company: d.company,
    email: d.email,
    tel: d.tel,
    address: d.address,
    vipLevel: d.vipLevel ?? 0,
    usrUserLevel: d.usrUserLevel ?? 1,
    usrUserType: d.usrUserType ?? 101,
    locked: d.locked ?? 0,
    loginCount: d.login_count ?? 0,
    lastLoginTime: d.last_login_time,
    lastLoginIp: d.last_login_ip,
    projectIds: d.projectIds ?? [],
  }
}

// ------------------------------------------------------------------- devices

export async function listDevices(auth, input) {
  const pageNo = input.pageNo ?? 1
  const pageSize = Math.min(input.pageSize ?? 100, 500)

  const { body } = await postJson(API_BASE + 'V6/cusdevice/getCusdevices', auth, {
    pageNo,
    pageSize,
  })

  const raw = body.data?.cusdeviceResponseDTO ?? []
  const devices = raw.map((d) => ({
    deviceNo: d.cusdeviceNo ?? d.deviceNo ?? '',
    deviceName: d.cusdeviceName ?? d.deviceName ?? '',
    online: d.cusdeviceStatus === 1 || d.deviceStatus === 1,
    deviceStatus: d.cusdeviceStatus ?? d.deviceStatus ?? -1,
    productName: d.productName,
    lastOnlineTime: d.lastOnLineTime,
  }))

  return { devices, total: body.data?.total ?? devices.length }
}

export async function getDeviceDetail(auth, input) {
  const { body } = await postJson(API_BASE + 'V6/cusdevice/getCusdeviceInfo', auth, {
    cusdeviceNo: input.deviceNo,
  })

  const d = body.data ?? {}
  const status = d.cusdeviceStatus ?? {}
  const slaves = (d.cusdeviceSlaveRelDTO ?? []).map((s) => ({
    slaveId: s.slaveId,
    slaveName: s.slaveName,
    slaveAddr: s.slaveAddr,
    slaveIp: s.slaveIp,
    slavePort: s.slavePort,
    comIdx: s.comIdx,
  }))

  return {
    deviceNo: d.cusdeviceNo ?? d.deviceNo ?? input.deviceNo,
    deviceName: d.cusdeviceName ?? d.deviceName ?? '',
    gatewayDeviceNo: d.deviceNo,
    gatewayName: d.deviceName,
    projectId: d.projectId ?? 0,
    projectName: d.projectName,
    templateId: d.templateId,
    templateName: d.templateName,
    onlineOffline: status.onlineOffline ?? 0,
    scadaAlarm: status.scadaAlarm ?? 0,
    configStatus: status.cusdeviceConfigStatus ?? 0,
    address: d.address,
    position: d.position,
    positionType: d.positionType,
    slaves: slaves.length > 0 ? slaves : undefined,
  }
}

export async function listVariables(auth, input) {
  const pageNo = input.pageNo ?? 1
  const pageSize = Math.min(input.pageSize ?? 500, 500)

  const { body } = await postJson(
    API_BASE + 'V6/cusdevice/getDataPointInfoForCusdeviceNo',
    auth,
    { cusdeviceNo: input.deviceNo, pageNo, pageSize },
  )

  const raw = body.data?.cusdeviceDataPointList ?? []
  const variables = raw.map((v) => ({
    name: v.name ?? '',
    identifier: v.identifier,
    dataPointId: v.dataPointId,
    dataType: v.dataType,
    unit: v.unit,
    group: v.group,
  }))

  return { deviceNo: input.deviceNo, variables }
}

// ------------------------------------------------------------------ gateways

export async function listGateways(auth, input) {
  const pageNo = input.pageNo ?? 1
  const pageSize = Math.min(input.pageSize ?? 10, 500)

  const body = { pageNo, pageSize }
  if (input.projectId !== undefined) body.projectId = String(input.projectId)
  if (input.searchParam) body.searchParam = input.searchParam
  if (input.deviceStatus !== undefined) body.deviceStatus = String(input.deviceStatus)

  const { body: response } = await postJson(API_BASE + 'V6/thirdDevice/getDevices', auth, body)

  // The live API returns data.list with `name`/`createDt`; the documented
  // field names (deviceInfos / deviceName / deviceCreateTime) are stale.
  const raw = response.data?.list ?? response.data?.deviceInfos ?? []
  const gateways = raw.map((g) => ({
    deviceNo: g.deviceNo ?? '',
    deviceName: g.name ?? g.deviceName ?? '',
    projectId: Number(g.projectId ?? 0),
    projectName: g.projectName,
    address: g.address ?? g.deviceAddress,
    onlineOffline: g.deviceStatus?.onlineOffline ?? 0,
    relCusDeviceNum: g.relCusDeviceNum,
    createTime: g.createDt ?? g.deviceCreateTime,
    deviceTags: g.deviceTags,
  }))

  return { gateways, total: response.data?.total ?? gateways.length }
}

export async function getGatewayDetail(auth, input) {
  const { body } = await postJson(API_BASE + 'V6/thirdDevice/getDevice', auth, {
    deviceNo: input.deviceNo,
  })

  const d = body.data ?? {}
  const status = d.deviceStatus ?? {}

  return {
    deviceNo: d.deviceNo ?? input.deviceNo,
    deviceName: d.deviceName ?? '',
    projectId: Number(d.projectId ?? 0),
    projectName: d.projectName,
    productModel: d.productModel,
    productModelName: d.productModelName,
    serialPortLimit: d.serialPortLimit,
    deviceMac: d.deviceMac,
    deviceImei: d.deviceImei,
    deviceAddress: d.deviceAddress,
    devicePosition: d.devicePosition,
    positionType: d.devicePositionType,
    onlineOffline: status.onlineOffline ?? 0,
    monitorAlarm: status.monitorAlarm ?? 0,
    onlineTime: status.onlineTime,
    deviceEnableStatus: d.deviceEnableStatus ?? 1,
    createTime: d.deviceCreateTime,
    updateTime: d.deviceUpdateTime,
  }
}

// ------------------------------------------------------------- organizations

export async function listOrganizationsTree(auth) {
  const { body } = await postJson(
    API_BASE + 'V6/organization/queryOrganizationList',
    auth,
    { isTree: 1 },
  )

  const mapNode = (n) => ({
    id: n.id,
    projectName: n.projectName ?? '',
    level: n.level ?? 0,
    parentId: n.parentId,
    ownerUid: n.ownerUid,
    createTime: n.createTime,
    childrenCount: n.childrenCount,
    children: n.children?.length ? n.children.map(mapNode) : undefined,
  })

  return (body.data ?? []).map(mapNode)
}

export async function getOrganizationDetail(auth, input) {
  const { body } = await postJson(
    API_BASE + 'V6/organization/queryOrganizationDetail',
    auth,
    { id: input.id },
  )

  const d = body.data ?? {}
  return {
    id: d.id ?? input.id,
    projectName: d.projectName ?? '',
    level: d.level ?? 0,
    parentId: d.parentId,
    parentIds: d.parentIds,
    ownerUid: d.ownerUid,
    createTime: d.createTime,
    remarks: d.remarks,
  }
}

// -------------------------------------------------------------------- values

export async function queryHistory(auth, input) {
  const pageSize = Math.min(input.pageSize ?? 200, 1000)
  const timeSort = input.timeSort ?? 'desc'

  const body = await postHistory(auth, '/history/cusdevice/dataPoint', {
    start: input.from,
    end: input.to,
    timeSort,
    pageNo: 1,
    pageSize,
    dataPoints: [{ cusdeviceNo: input.deviceNo, dataPointId: input.dataPointId }],
  })

  const dataList = body.data?.list ?? []
  const match =
    dataList.find((d) => Number(d.dataPointId) === input.dataPointId) ?? dataList[0]
  const points = (match?.list ?? []).map((p) => ({ ts: p.time, value: p.value }))

  return {
    deviceNo: input.deviceNo,
    dataPointId: input.dataPointId,
    points,
    total: match?.total ?? 0,
  }
}

export async function getLatestValues(auth, input) {
  if (!Array.isArray(input.items) || input.items.length === 0) {
    throw new Error('items must contain at least one {deviceNo, dataPointId} entry')
  }
  if (input.items.length > 20) {
    throw new Error(`items is limited to 20 per call, got ${input.items.length}`)
  }

  const body = await postHistory(auth, '/history/cusdevice/lastDataPoint', {
    dataPoints: input.items.map((it) => ({
      cusdeviceNo: it.deviceNo,
      dataPointId: it.dataPointId,
    })),
  })

  const raw = body.data?.list ?? []
  const values = raw.map((p) => ({
    deviceNo: p.cusdeviceNo ?? '',
    dataPointId: Number(p.dataPointId),
    value: p.value,
    ts: p.time ?? null,
    error: p.error,
  }))

  return { values }
}

export async function queryAlarms(auth, input) {
  // The alarm endpoint takes seconds; the public schema takes milliseconds.
  const fromSec = Math.floor(input.from / 1000)
  const toSec = Math.floor(input.to / 1000)

  const { body } = await postJson(API_BASE + 'V6/alarm/data/getAlarmHistory', auth, {
    alarmType: input.alarmType ?? 0,
    pageNo: 1,
    pageSize: Math.min(input.pageSize ?? 50, 500),
    timeStart: fromSec,
    timeEnd: toSec,
  })

  const raw = body.data?.list ?? []
  const records = raw.map((a) => ({
    deviceNo: a.cusdeviceNo,
    deviceName: a.cusdeviceName,
    content: a.content,
    level: a.alarmLevel ?? a.level,
    state: a.alarmState,
    status: a.status,
    generateTime: a.generateTime ? a.generateTime * 1000 : undefined,
  }))

  return { records, total: body.data?.total ?? records.length }
}

// ------------------------------------------------------- gateway history hops

export async function queryGatewayOnlineHistory(auth, input) {
  if (input.deviceNos.length > 10) {
    throw new Error(`deviceNos is limited to 10 per call, got ${input.deviceNos.length}`)
  }

  const body = await postHistory(auth, '/history/onlineOffline', {
    deviceNos: input.deviceNos,
    start: Math.floor(input.from / 1000),
    end: Math.floor(input.to / 1000),
    pageNo: input.pageNo ?? 1,
    pageSize: input.pageSize ?? 100,
    timeSort: input.timeSort ?? 'desc',
  })

  const items = (body.list ?? []).map((r) => ({
    deviceNo: r.deviceNo ?? '',
    time: r.time,
    value: r.value,
  }))

  return { items, total: body.total ?? items.length }
}

export async function queryGatewayPositionHistory(auth, input) {
  if (input.deviceNos.length > 10) {
    throw new Error(`deviceNos is limited to 10 per call, got ${input.deviceNos.length}`)
  }

  const body = await postHistory(auth, '/history/position', {
    deviceNos: input.deviceNos,
    start: Math.floor(input.from / 1000),
    end: Math.floor(input.to / 1000),
    pageNo: input.pageNo ?? 1,
    pageSize: input.pageSize ?? 100,
  })

  const items = (body.list ?? []).map((r) => ({
    deviceNo: r.deviceNo ?? '',
    time: r.time,
    lng: r.lng ?? r.longitude,
    lat: r.lat ?? r.latitude,
    lngWgs: r.lng_wgs,
    latWgs: r.lat_wgs,
    lngBd: r.lng_bd,
    latBd: r.lat_bd,
  }))

  return { items, total: body.total ?? items.length }
}
