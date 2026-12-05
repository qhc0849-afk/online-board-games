// mqtt-room.js —— MQTT 房间频道：包装 mqtt.js（window.mqtt，见 public/mqtt.min.js）。
//
// 2026-12-05 MQTT 混合迁移：实时对局不再走 Cloudflare Worker 的 WebSocket，
// 改走 EMQX 公共 MQTT 节点（默认国内节点 broker-cn.emqx.io，腾讯云上海；
// 连不上时按序 fallback 到全球节点 broker.emqx.io，AWS 俄勒冈）。
// 同一房间的两个客户端按同一顺序尝试，通常落在同一个节点上；
// 万一两端节点不一致（一方国内节点通、另一方不通），表现就是“对方没反应”，
// 靠房主选举 / presence 超时与重连兜底，见 app.js。
//
// 消息一律 JSON，带 `_from`（发送方 clientId），接收方忽略自己发的消息
// （与参考站 wuziqi.imqhc.top 的做法一致：它用 `_sender` 字段过滤自己的回显）。
// QoS 0（最多一次，不重发、不去重）：丢一条 move 广播时，下一条广播的 state
// 是全量棋盘、会自动校准；房主每 30 秒还会主动广播一次全量 state 兜底。
// 聊天/认输/重开等消息同理——丢了就靠 state 同步与用户重发，不做 QoS 1
// （QoS 1 的重发会产生重复广播，前端 history 会重复记一手）。

/** 默认实时节点：国内（腾讯云上海） */
export const MQTT_BROKER_CN = 'wss://broker-cn.emqx.io:8084/mqtt';
/** 备用实时节点：全球（AWS 俄勒冈） */
export const MQTT_BROKER_GLOBAL = 'wss://broker.emqx.io:8084/mqtt';
/** 首次连接单个节点的超时（毫秒）：超时则切下一个节点 */
export const MQTT_CONNECT_TIMEOUT_MS = 8000;
/** MQTT keepalive（秒）：broker 靠它发现死连接；比它更快的掉线发现靠 presence 心跳（5 秒） */
export const MQTT_KEEPALIVE_S = 30;
/** 断线后 mqtt.js 自动重连的间隔（毫秒） */
export const MQTT_RECONNECT_PERIOD_MS = 2000;

function randomClientId() {
  return 'obg_' + Math.random().toString(16).slice(2, 10);
}

/**
 * 房间频道。
 * @param {object} opts
 * @param {string} opts.broker 首选节点 URL（来自 join/create 响应；默认国内节点）
 * @param {string} opts.topic MQTT 主题（`obg/room/<secret>`，来自 join/create 响应）
 * @param {string} [opts.clientId] 本端 clientId（不传则随机；两标签页各不同）
 * @param {object} [opts.mqttLib] mqtt.js 库（默认 globalThis.mqtt；测试时可注入 fake）
 * @param {number} [opts.connectTimeoutMs] 单个节点连接超时（默认 MQTT_CONNECT_TIMEOUT_MS；测试时可调小）
 * @param {object} [opts.wsOptions] 透传给底层 WebSocket 的选项（Node 测试时用来配代理；浏览器忽略）
 * @param {(msg: object) => void} opts.onMessage 收到他人消息（已解析 JSON、已过滤自己）
 * @param {() => void} [opts.onConnect] 连上（首次 + 每次重连都会触发）
 * @param {() => void} [opts.onDisconnect] 连接断开（mqtt.js 会自动重连）
 * @param {(err: Error) => void} [opts.onError] 连接失败（全部节点都连不上时触发）
 */
export class RoomChannel {
  constructor(opts) {
    this.broker = opts.broker || MQTT_BROKER_CN;
    this.topic = opts.topic;
    this.clientId = opts.clientId || randomClientId();
    this.mqttLib = opts.mqttLib || (typeof globalThis !== 'undefined' ? globalThis.mqtt : undefined);
    this.connectTimeoutMs = opts.connectTimeoutMs || MQTT_CONNECT_TIMEOUT_MS;
    this.wsOptions = opts.wsOptions || undefined;
    this.onMessage = opts.onMessage;
    this.onConnect = opts.onConnect || (() => {});
    this.onDisconnect = opts.onDisconnect || (() => {});
    this.onError = opts.onError || (() => {});
    this.client = null;
    /** 实际连上的节点 URL（presence 上报用） */
    this.connectedBroker = null;
    this._ended = false;
    this._connectTimer = null;
  }

  /** 按 [首选, 备用] 顺序连接；任一节点连上并订阅成功即 resolve（返回连上的节点 URL）；
   *  全部失败则 reject。连接成功后 mqtt.js 负责自动重连（同一节点）。 */
  connect() {
    if (!this.mqttLib || typeof this.mqttLib.connect !== 'function') {
      return Promise.reject(new Error('mqtt.js 未加载'));
    }
    if (!this.topic) return Promise.reject(new Error('缺少房间主题'));
    const brokers = [this.broker];
    if (this.broker !== MQTT_BROKER_GLOBAL) brokers.push(MQTT_BROKER_GLOBAL);
    else if (this.broker !== MQTT_BROKER_CN) brokers.push(MQTT_BROKER_CN);
    this._ended = false;
    return this._tryBrokers(brokers, 0);
  }

  _tryBrokers(brokers, index) {
    if (index >= brokers.length) {
      return Promise.reject(new Error('实时节点连接失败，请检查网络后重试'));
    }
    const url = brokers[index];
    return new Promise((resolve, reject) => {
      let settled = false;
      const client = this.mqttLib.connect(url, {
        clientId: this.clientId,
        clean: true,
        connectTimeout: this.connectTimeoutMs,
        keepalive: MQTT_KEEPALIVE_S,
        reconnectPeriod: MQTT_RECONNECT_PERIOD_MS,
        ...(this.wsOptions ? { wsOptions: this.wsOptions } : {}),
      });
      this.client = client;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        try { client.end(true); } catch (e) { /* ignore */ }
        this._tryBrokers(brokers, index + 1).then(resolve, reject);
      }, this.connectTimeoutMs);
      this._connectTimer = timer;
      client.on('connect', () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        this.connectedBroker = url;
        try {
          client.subscribe(this.topic, (err) => {
            if (err) {
              try { client.end(true); } catch (e) { /* ignore */ }
              this._tryBrokers(brokers, index + 1).then(resolve, reject);
              return;
            }
            this._wireEvents(client);
            this.onConnect();
            resolve(url);
          });
        } catch (e) {
          try { client.end(true); } catch (e2) { /* ignore */ }
          this._tryBrokers(brokers, index + 1).then(resolve, reject);
        }
      });
      client.on('error', () => {
        // 首次连接失败时靠超时切下一个节点；已连接后的 error 由 close/offline 兜底。
        if (!settled && !client.connected) {
          // 不立即切：等超时统一处理，避免 error 风暴里反复建连接。
        }
      });
    });
  }

  /** 连接成功后接线：消息分发 + 断线通知。重连成功时 mqtt.js 会再次触发 'connect'，
   *  但 clean:true 下订阅会丢——每次 connect 都重新订阅一次。 */
  _wireEvents(client) {
    client.on('message', (topic, payload) => {
      if (topic !== this.topic) return;
      let msg;
      try {
        msg = JSON.parse(payload.toString());
      } catch (e) {
        return;
      }
      if (!msg || typeof msg !== 'object') return;
      if (msg._from === this.clientId) return; // 自己发的回显
      this.onMessage(msg);
    });
    client.on('reconnect', () => {
      // mqtt.js 正在自动重连同一节点；不断开 UI，只标记重连中（由 onDisconnect 的调用方处理）。
    });
    client.on('close', () => {
      if (this._ended) return;
      this.connectedBroker = null;
      this.onDisconnect();
    });
    client.on('offline', () => {
      if (this._ended) return;
      this.connectedBroker = null;
      this.onDisconnect();
    });
    // 重连成功时 mqtt.js 会再次触发 'connect'：重新订阅并通知上层同步状态。
    client.on('connect', () => {
      if (this._ended) return;
      try {
        client.subscribe(this.topic, () => {});
      } catch (e) { /* ignore */ }
      this.connectedBroker = this.connectedBroker || this.broker;
      this.onConnect();
    });
  }

  /** 是否已连上（可发消息） */
  isConnected() {
    return !!(this.client && this.client.connected);
  }

  /** 发一条消息到房间主题（QoS 0）。未连接时直接丢弃并返回 false（调用方 toast 提示）。 */
  publish(msg) {
    if (!this.isConnected()) return false;
    try {
      const payload = JSON.stringify({ ...msg, _from: this.clientId });
      this.client.publish(this.topic, payload, { qos: 0 });
      return true;
    } catch (e) {
      return false;
    }
  }

  /** 优雅断开（离开房间时调用；不再触发 onDisconnect）。 */
  end() {
    this._ended = true;
    if (this._connectTimer) {
      clearTimeout(this._connectTimer);
      this._connectTimer = null;
    }
    if (this.client) {
      try {
        this.client.end();
      } catch (e) { /* ignore */ }
      this.client = null;
    }
    this.connectedBroker = null;
  }
}
