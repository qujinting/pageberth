/**
 * Lightweight, dependency-free observability for Pageberth.
 *
 * Writes structured single-line diagnostics to stdout/stderr (captured by journald in
 * production) and keeps a small in-memory ring buffer exposed by the owner-only
 * GET /api/diagnostics route. It measures symptoms at the server boundary: CPU,
 * memory/cgroup pressure, event-loop stalls, GC, SQLite checkpoint cost, collaboration
 * fan-out and WebSocket backpressure. It never records document contents.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import v8 from "node:v8";
import type { Socket } from "node:net";
import {
  monitorEventLoopDelay,
  performance as nodePerformance,
  PerformanceObserver,
  type EventLoopUtilization,
} from "node:perf_hooks";

const MB = 1024 * 1024;

function enumEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === "") return fallback;
  const n = Number(raw);
  return Number.isFinite(n) ? Math.max(0, Math.floor(n)) : fallback;
}

export const diagConfig = {
  enabled: !/^(0|false|off|no)$/i.test(process.env.DIAG_ENABLED ?? "1"),
  intervalMs: enumEnv("DIAG_INTERVAL_MS", 15000),
  slowStoreMs: enumEnv("DIAG_SLOW_STORE_MS", 100),
  slowLoadMs: enumEnv("DIAG_SLOW_LOAD_MS", 200),
  slowHttpMs: enumEnv("DIAG_SLOW_HTTP_MS", 300),
  lagWarnMs: enumEnv("DIAG_LAG_WARN_MS", 80),
  lagMaxWarnMs: enumEnv("DIAG_LAG_MAX_WARN_MS", 250),
  memoryWarnPct: enumEnv("DIAG_MEMORY_WARN_PCT", 85),
  heapWarnPct: enumEnv("DIAG_HEAP_WARN_PCT", 90),
  cpuWarnPct: enumEnv("DIAG_CPU_WARN_PCT", 90),
  backpressureWarnBytes: enumEnv("DIAG_BACKPRESSURE_WARN_BYTES", 2 * MB),
};

const round = (n: number, digits = 1): number => {
  if (!Number.isFinite(n)) return 0;
  const f = 10 ** digits;
  return Math.round(n * f) / f;
};
const mb = (n: number | null | undefined): number | null => (n == null ? null : round(n / MB, 1));
const iso = (t = Date.now()): string => new Date(t).toISOString();
const nsToMs = (n: number): number => (Number.isFinite(n) ? round(n / 1e6, 2) : 0);

// ───────────────────────── log emission / rings ─────────────────────────

const MAX_SPIKES = 60;
const MAX_SAMPLES = 16;
const recentSpikes: Record<string, unknown>[] = [];
const recentSamples: Record<string, unknown>[] = [];
let spikeSeq = 0;
let sampleSeq = 0;
let lastLoggedSample: Record<string, unknown> | null = null;

function pushRing<T>(ring: T[], item: T, max: number): void {
  ring.push(item);
  if (ring.length > max) ring.splice(0, ring.length - max);
}

function emitDiag(level: "info" | "warn" | "error", payload: Record<string, unknown>): void {
  const line = "[diag] " + JSON.stringify(payload);
  try {
    if (level === "error") console.error(line);
    else if (level === "warn") console.warn(line);
    else console.log(line);
  } catch {
    /* logging must never break the request path */
  }
}

// ───────────────────────── Linux cgroup / proc readers ─────────────────────────

interface CgroupPaths {
  memoryCurrent: string;
  memoryHigh: string;
  memoryMax: string;
  memoryEvents: string;
  memoryStat: string;
  cpuStat: string;
}

function readText(file: string | undefined): string | null {
  if (!file) return null;
  try {
    return fs.readFileSync(file, "utf8").trim();
  } catch {
    return null;
  }
}

function readNumberFile(file: string | undefined): number | null {
  const raw = readText(file);
  if (raw == null || raw === "max" || raw === "") return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

function readKeyNumbers(file: string | undefined): Record<string, number> {
  const out: Record<string, number> = {};
  const raw = readText(file);
  if (!raw) return out;
  for (const line of raw.split(/\r?\n/)) {
    const parts = line.trim().split(/\s+/);
    if (parts.length < 2) continue;
    const n = Number(parts[1]);
    if (Number.isFinite(n)) out[parts[0]] = n;
  }
  return out;
}

function resolveCgroup(): CgroupPaths | null {
  if (process.platform !== "linux") return null;
  const candidates: string[] = [];
  try {
    const self = fs.readFileSync("/proc/self/cgroup", "utf8");
    for (const line of self.split(/\r?\n/)) {
      if (!line.startsWith("0::")) continue;
      const rel = line.slice(3).trim();
      candidates.push(rel === "/" ? "/sys/fs/cgroup" : `/sys/fs/cgroup${rel.startsWith("/") ? rel : "/" + rel}`);
    }
  } catch {
    /* not readable — fall through to the unified root */
  }
  candidates.push("/sys/fs/cgroup");
  for (const dir of new Set(candidates)) {
    const p: CgroupPaths = {
      memoryCurrent: path.join(dir, "memory.current"),
      memoryHigh: path.join(dir, "memory.high"),
      memoryMax: path.join(dir, "memory.max"),
      memoryEvents: path.join(dir, "memory.events"),
      memoryStat: path.join(dir, "memory.stat"),
      cpuStat: path.join(dir, "cpu.stat"),
    };
    if (fs.existsSync(p.memoryCurrent) || fs.existsSync(p.cpuStat)) return p;
  }
  return null;
}

const cgroup = resolveCgroup();

// ───────────────────────── state ─────────────────────────

interface CpuBaseline {
  idle: number;
  total: number;
}

function systemCpuTimes(): CpuBaseline {
  let idle = 0;
  let total = 0;
  for (const cpu of os.cpus()) {
    const t = cpu.times;
    idle += t.idle;
    total += t.user + t.nice + t.sys + t.idle + t.irq;
  }
  return { idle, total };
}

interface LiveRoomSample {
  name: string;
  connections: number;
  editors: number;
  readers: number;
  wsBufferedBytes: number;
}

type LiveRoomSampler = () => LiveRoomSample[];

interface RoomStats {
  updates: number;
  updateBytes: number;
  awareness: number;
  stores: number;
  storeFailures: number;
  storeMsTotal: number;
  storeMsMax: number;
  loadMsMax: number;
  lastStoreMs: number | null;
  lastStateBytes: number | null;
  maxStateBytes: number;
  lastStoreAt: number | null;
  lastChangeAt: number;
}

function newRoomStats(): RoomStats {
  return {
    updates: 0,
    updateBytes: 0,
    awareness: 0,
    stores: 0,
    storeFailures: 0,
    storeMsTotal: 0,
    storeMsMax: 0,
    loadMsMax: 0,
    lastStoreMs: null,
    lastStateBytes: null,
    maxStateBytes: 0,
    lastStoreAt: null,
    lastChangeAt: 0,
  };
}

const roomStats = new Map<string, RoomStats>();
const windowAcc = newRoomStats();
let windowClientUpdates = 0;
let windowHttpRequests = 0;
let windowHttp5xx = 0;
let windowHttpMsTotal = 0;
let windowHttpMsMax = 0;
let windowSlowHttp = 0;

function roomFor(name: string): RoomStats {
  let r = roomStats.get(name);
  if (!r) {
    r = newRoomStats();
    roomStats.set(name, r);
  }
  return r;
}

function resetWindowCounters(): void {
  Object.assign(windowAcc, newRoomStats());
  windowClientUpdates = 0;
  windowHttpRequests = 0;
  windowHttp5xx = 0;
  windowHttpMsTotal = 0;
  windowHttpMsMax = 0;
  windowSlowHttp = 0;
  for (const r of roomStats.values()) {
    r.updates = 0;
    r.updateBytes = 0;
    r.awareness = 0;
    r.stores = 0;
    r.storeFailures = 0;
    r.storeMsTotal = 0;
    r.storeMsMax = 0;
    r.loadMsMax = 0;
  }
}

// ───────────────────────── network tunnels ─────────────────────────

interface TunnelState {
  socket: Socket;
  upstream: Socket;
  lastRx: number;
  lastTx: number;
}

const tunnels = new Map<number, TunnelState>();
let tunnelIdSeq = 0;
let tunnelRxWindow = 0;
let tunnelTxWindow = 0;
let tunnelRxTotal = 0;
let tunnelTxTotal = 0;

function accountTunnel(t: TunnelState): void {
  const rx = Math.max(0, (t.socket.bytesRead || 0) - t.lastRx);
  const tx = Math.max(0, (t.socket.bytesWritten || 0) - t.lastTx);
  t.lastRx += rx;
  t.lastTx += tx;
  tunnelRxWindow += rx;
  tunnelTxWindow += tx;
  tunnelRxTotal += rx;
  tunnelTxTotal += tx;
}

function finalizeTunnel(id: number): void {
  const t = tunnels.get(id);
  if (!t) return;
  accountTunnel(t);
  tunnels.delete(id);
}

/**
 * Register a browser-facing tunnel socket and its Hocuspocus-side upstream socket.
 * Called once per /collab WebSocket upgrade after the upstream TCP connection exists.
 */
export function trackCollabTunnel(socket: Socket, upstream: Socket): void {
  if (!diagConfig.enabled) return;
  try {
    const id = ++tunnelIdSeq;
    tunnels.set(id, {
      socket,
      upstream,
      lastRx: socket.bytesRead || 0,
      lastTx: socket.bytesWritten || 0,
    });
    const done = () => finalizeTunnel(id);
    socket.once("close", done);
    upstream.once("close", done);
  } catch {
    /* diagnostics are best-effort */
  }
}

// ───────────────────────── GC / event-loop histograms ─────────────────────────

const loopHistogram = monitorEventLoopDelay({ resolution: 10 });
const gcWindow = { count: 0 };
const gcTotals = { count: 0, lastKind: null as number | null };

const gcObserver = new PerformanceObserver((list) => {
  if (!metrics.started) return;
  for (const entry of list.getEntries()) {
    gcWindow.count += 1;
    gcTotals.count += 1;
    // Node exposes GC metadata through `detail`; the legacy custom accessors are deprecated.
    // Pause length is reflected by eventLoop.delayMaxMs (a GC stop-the-world is an event-loop stall).
    const detail = (entry as unknown as { detail?: { kind?: number } }).detail;
    if (typeof detail?.kind === "number") gcTotals.lastKind = detail.kind;
  }
});

// ───────────────────────── samples / spikes ─────────────────────────

interface MetricsState {
  started: boolean;
  lastAt: number;
  prevCpu: NodeJS.CpuUsage;
  prevSys: CpuBaseline;
  prevElu: EventLoopUtilization | null;
  prevCgUsage: number | null;
  prevCgThrottled: number | null;
  prevCgThrottleUsec: number | null;
  prevCgEvents: Record<string, number> | null;
}

const metrics: MetricsState = {
  started: false,
  lastAt: Date.now(),
  prevCpu: process.cpuUsage(),
  prevSys: systemCpuTimes(),
  prevElu: null,
  prevCgUsage: null,
  prevCgThrottled: null,
  prevCgThrottleUsec: null,
  prevCgEvents: null,
};

function pressureContext(): Record<string, unknown> {
  try {
    const mu = process.memoryUsage();
    const heap = v8.getHeapStatistics();
    return {
      rssMB: mb(mu.rss),
      heapUsedMB: mb(mu.heapUsed),
      heapLimitMB: mb(heap.heap_size_limit),
      cgroupCurrentMB: cgroup ? mb(readNumberFile(cgroup.memoryCurrent)) : null,
      elDelayP99Ms: metrics.started ? nsToMs(loopHistogram.percentile(99)) : null,
      elDelayMaxMs: metrics.started ? nsToMs(loopHistogram.max) : null,
    };
  } catch {
    return {};
  }
}

function emitSpike(event: string, fields: Record<string, unknown>, level: "warn" | "error" = "warn"): void {
  try {
    const now = Date.now();
    const payload: Record<string, unknown> = {
      level,
      component: "diag",
      event,
      at: iso(now),
      ts: now,
      seq: ++spikeSeq,
      ...fields,
      context: pressureContext(),
    };
    pushRing(recentSpikes, payload, MAX_SPIKES);
    emitDiag(level, payload);
  } catch {
    /* best-effort */
  }
}

// Cooldown for machine-level warnings that would otherwise repeat every tick.
const lastMachineWarnAt = new Map<string, number>();
function warnMachine(event: string, fields: Record<string, unknown>, cooldownMs = 30000): void {
  const now = Date.now();
  const last = lastMachineWarnAt.get(event) ?? 0;
  if (now - last < cooldownMs) return;
  lastMachineWarnAt.set(event, now);
  emitSpike(event, fields, "warn");
}

function takeSample(): Record<string, unknown> {
  const now = Date.now();
  const dtMs = Math.max(1, now - metrics.lastAt);
  const dtSec = dtMs / 1000;

  // CPU: process (all threads, 100 = one full core) + whole host.
  const curCpu = process.cpuUsage();
  const cpuUs = Math.max(0, curCpu.user - metrics.prevCpu.user) + Math.max(0, curCpu.system - metrics.prevCpu.system);
  metrics.prevCpu = curCpu;
  const processPctOfOneCore = (cpuUs / (dtMs * 1000)) * 100;

  const curSys = systemCpuTimes();
  const idleDelta = Math.max(0, curSys.idle - metrics.prevSys.idle);
  const totalDelta = Math.max(0, curSys.total - metrics.prevSys.total);
  const systemPct = totalDelta > 0 ? (1 - idleDelta / totalDelta) * 100 : 0;
  metrics.prevSys = curSys;
  const load = os.loadavg();

  // Event-loop utilization since the previous sample.
  let eluPct: number | null = null;
  const curElu = nodePerformance.eventLoopUtilization();
  if (metrics.prevElu) {
    const active = curElu.active - metrics.prevElu.active;
    const idle = curElu.idle - metrics.prevElu.idle;
    eluPct = active + idle > 0 ? round((active / (active + idle)) * 100, 1) : 0;
  }
  metrics.prevElu = curElu;

  // Event-loop delay histogram (nanoseconds) for this window.
  const delayMeanMs = nsToMs(loopHistogram.mean);
  const delayP50Ms = nsToMs(loopHistogram.percentile(50));
  const delayP99Ms = nsToMs(loopHistogram.percentile(99));
  const delayMaxMs = nsToMs(loopHistogram.max);
  if (metrics.started) loopHistogram.reset();

  // Memory: process + host + service cgroup (when running under Linux/systemd).
  const mu = process.memoryUsage();
  const heap = v8.getHeapStatistics();
  const cgMemCurrent = cgroup ? readNumberFile(cgroup.memoryCurrent) : null;
  const cgMemHigh = cgroup ? readNumberFile(cgroup.memoryHigh) : null;
  const cgMemMax = cgroup ? readNumberFile(cgroup.memoryMax) : null;
  const cgMemStat = cgroup ? readKeyNumbers(cgroup.memoryStat) : {};
  const cgMemAnon = cgMemStat.anon ?? null;
  const cgMemFile = cgMemStat.file ?? null;
  const cgSoftLimit = cgMemHigh ?? cgMemMax;
  const cgUsagePct = cgMemCurrent != null && cgSoftLimit ? round((cgMemCurrent / cgSoftLimit) * 100, 1) : null;
  const cgEvents = cgroup ? readKeyNumbers(cgroup.memoryEvents) : {};
  const prevEvents = metrics.prevCgEvents;
  const cgEventsWindow: Record<string, number> = {};
  if (prevEvents) {
    for (const key of ["high", "max", "oom", "oom_kill"]) {
      const delta = Math.max(0, (cgEvents[key] ?? 0) - (prevEvents[key] ?? 0));
      if (delta > 0 || cgEvents[key] !== undefined) cgEventsWindow[key] = delta;
    }
  }
  metrics.prevCgEvents = cgEvents;

  // cgroup CPU (covers the whole service) and bandwidth throttling.
  let cgCpuPct: number | null = null;
  let cgThrottledPeriodsWindow: number | null = null;
  let cgThrottledMsWindow: number | null = null;
  if (cgroup) {
    const cgCpu = readKeyNumbers(cgroup.cpuStat);
    const usage = cgCpu.usage_usec;
    if (usage !== undefined) {
      if (metrics.prevCgUsage != null) {
        const delta = Math.max(0, usage - metrics.prevCgUsage);
        cgCpuPct = round((delta / (dtMs * 1000)) * 100, 1);
      }
      metrics.prevCgUsage = usage;
    }
    const throttled = cgCpu.nr_throttled;
    if (throttled !== undefined) {
      cgThrottledPeriodsWindow = metrics.prevCgThrottled != null ? Math.max(0, throttled - metrics.prevCgThrottled) : 0;
      metrics.prevCgThrottled = throttled;
    }
    const throttledUsec = cgCpu.throttled_usec;
    if (throttledUsec !== undefined) {
      cgThrottledMsWindow = metrics.prevCgThrottleUsec != null ? round(Math.max(0, throttledUsec - metrics.prevCgThrottleUsec) / 1000, 1) : 0;
      metrics.prevCgThrottleUsec = throttledUsec;
    }
  }

  // Network: actual bytes crossing the Node-side collaboration tunnels + send queues.
  let socketTxQueueBytes = 0;
  let maxSocketTxQueueBytes = 0;
  let upstreamQueueBytes = 0;
  let maxUpstreamQueueBytes = 0;
  for (const t of tunnels.values()) {
    accountTunnel(t);
    const q = t.socket.writableLength || 0;
    socketTxQueueBytes += q;
    if (q > maxSocketTxQueueBytes) maxSocketTxQueueBytes = q;
    const uq = t.upstream.writableLength || 0;
    upstreamQueueBytes += uq;
    if (uq > maxUpstreamQueueBytes) maxUpstreamQueueBytes = uq;
  }
  const rxWindow = tunnelRxWindow;
  const txWindow = tunnelTxWindow;
  tunnelRxWindow = 0;
  tunnelTxWindow = 0;

  // Live collaboration rooms + per-room window counters.
  let live: LiveRoomSample[] = [];
  try {
    live = sampler ? sampler() : [];
  } catch {
    live = [];
  }
  const liveByName = new Map(live.map((r) => [r.name, r]));
  for (const [name, r] of roomStats) {
    if (liveByName.has(name)) continue;
    if (r.updates === 0 && r.awareness === 0 && r.stores === 0 && r.loadMsMax === 0) roomStats.delete(name);
  }
  let wsBufferedBytes = 0;
  let maxWsBufferedBytes = 0;
  let connections = 0;
  let editors = 0;
  let readers = 0;
  for (const r of live) {
    connections += r.connections;
    editors += r.editors;
    readers += r.readers;
    wsBufferedBytes += r.wsBufferedBytes;
    if (r.wsBufferedBytes > maxWsBufferedBytes) maxWsBufferedBytes = r.wsBufferedBytes;
  }

  const topRooms = Array.from(roomStats.entries())
    .map(([name, r]) => {
      const l = liveByName.get(name);
      return {
        room: name,
        clients: l?.connections ?? 0,
        editors: l?.editors ?? 0,
        readers: l?.readers ?? 0,
        updates: r.updates,
        updateBytes: r.updateBytes,
        awareness: r.awareness,
        stores: r.stores,
        storeFailures: r.storeFailures,
        storeMsMax: round(r.storeMsMax, 2),
        lastStoreMs: r.lastStoreMs,
        stateBytes: r.lastStateBytes,
        maxStateBytes: r.maxStateBytes,
        loadMsMax: round(r.loadMsMax, 2),
        wsBufferedBytes: l?.wsBufferedBytes ?? 0,
      };
    })
    .filter((r) => r.clients > 0 || r.updates > 0 || r.stores > 0 || r.awareness > 0 || r.loadMsMax > 0)
    .sort((a, b) => b.clients - a.clients || b.updates - a.updates || b.stores - a.stores)
    .slice(0, 8);

  const storesPerSec = windowAcc.stores / dtSec;
  const totalQueued = maxSocketTxQueueBytes + maxWsBufferedBytes + maxUpstreamQueueBytes;

  const sample: Record<string, unknown> = {
    level: "info",
    component: "diag",
    event: "sample",
    at: iso(now),
    ts: now,
    seq: ++sampleSeq,
    uptimeSec: Math.round(process.uptime()),
    windowMs: Math.round(dtMs),
    cpu: {
      processPctOfOneCore: round(processPctOfOneCore, 1),
      systemPct: round(systemPct, 1),
      cores: typeof os.availableParallelism === "function" ? os.availableParallelism() : os.cpus().length,
      load1: round(load[0] ?? 0, 2),
      load5: round(load[1] ?? 0, 2),
      cgroupPctOfOneCore: cgCpuPct,
      cgroupThrottledPeriods: cgThrottledPeriodsWindow,
      cgroupThrottledMs: cgThrottledMsWindow,
    },
    eventLoop: {
      utilizationPct: eluPct,
      delayMeanMs,
      delayP50Ms,
      delayP99Ms,
      delayMaxMs,
    },
    gc: {
      count: gcWindow.count,
      totalCount: gcTotals.count,
      lastKind: gcTotals.lastKind,
    },
    memory: {
      rssMB: mb(mu.rss),
      heapUsedMB: mb(mu.heapUsed),
      heapTotalMB: mb(mu.heapTotal),
      heapLimitMB: mb(heap.heap_size_limit),
      externalMB: mb(mu.external),
      arrayBuffersMB: mb(mu.arrayBuffers),
      hostTotalMB: mb(os.totalmem()),
      hostFreeMB: mb(os.freemem()),
      cgroupCurrentMB: mb(cgMemCurrent),
      cgroupAnonMB: mb(cgMemAnon),
      cgroupFileMB: mb(cgMemFile),
      cgroupHighMB: mb(cgMemHigh),
      cgroupMaxMB: mb(cgMemMax),
      cgroupUsagePctOfHigh: cgUsagePct,
      cgroupEventsWindow: cgEventsWindow,
    },
    network: {
      collabTunnels: tunnels.size,
      rxBytesPerSec: Math.round(rxWindow / dtSec),
      txBytesPerSec: Math.round(txWindow / dtSec),
      rxKBps: round(rxWindow / 1024 / dtSec, 1),
      txKBps: round(txWindow / 1024 / dtSec, 1),
      totalRxMB: mb(tunnelRxTotal),
      totalTxMB: mb(tunnelTxTotal),
      totalRxBytes: tunnelRxTotal,
      totalTxBytes: tunnelTxTotal,
      socketTxQueueBytes,
      maxSocketTxQueueBytes,
      upstreamQueueBytes,
      maxUpstreamQueueBytes,
      wsBufferedBytes,
      maxWsBufferedBytes,
      maxQueuedBytes: totalQueued,
    },
    collab: {
      activeDocuments: live.length,
      connections,
      editors,
      readers,
      updates: windowAcc.updates,
      clientUpdates: windowClientUpdates,
      updateBytes: windowAcc.updateBytes,
      updatesPerSec: round(windowAcc.updates / dtSec, 1),
      updateBytesPerSec: Math.round(windowAcc.updateBytes / dtSec),
      awarenessUpdates: windowAcc.awareness,
      stores: windowAcc.stores,
      storesPerSec: round(storesPerSec, 2),
      storeFailures: windowAcc.storeFailures,
      storeMsAvg: windowAcc.stores > 0 ? round(windowAcc.storeMsTotal / windowAcc.stores, 2) : 0,
      storeMsMax: round(windowAcc.storeMsMax, 2),
      loadMsMax: round(windowAcc.loadMsMax, 2),
      stateBytesMax: windowAcc.maxStateBytes,
      rooms: topRooms,
    },
    http: {
      requests: windowHttpRequests,
      status5xx: windowHttp5xx,
      slowRequests: windowSlowHttp,
      durationMsAvg: windowHttpRequests > 0 ? round(windowHttpMsTotal / windowHttpRequests, 1) : 0,
      durationMsMax: round(windowHttpMsMax, 1),
    },
  };

  metrics.lastAt = now;
  resetWindowCounters();
  gcWindow.count = 0;
  return sample;
}

/** Human-readable thresholds echoed by /api/diagnostics. */
export function getDiagnostics(): Record<string, unknown> {
  // Non-destructive: reading diagnostics must not reset the next heartbeat window.
  return {
    ok: true,
    generatedAt: iso(),
    note: "All byte/MB values are binary (1 MB = 1024*1024 bytes). CPU percentages are relative to ONE full core unless named systemPct; values above 100 mean multiple threads/cores were busy.",
    config: {
      enabled: diagConfig.enabled,
      intervalMs: diagConfig.intervalMs,
      slowStoreMs: diagConfig.slowStoreMs,
      slowLoadMs: diagConfig.slowLoadMs,
      slowHttpMs: diagConfig.slowHttpMs,
      lagWarnMs: diagConfig.lagWarnMs,
      lagMaxWarnMs: diagConfig.lagMaxWarnMs,
      memoryWarnPct: diagConfig.memoryWarnPct,
      heapWarnPct: diagConfig.heapWarnPct,
      cpuWarnPct: diagConfig.cpuWarnPct,
      backpressureWarnBytes: diagConfig.backpressureWarnBytes,
      cgroup: cgroup ? "linux-cgroup-v2" : "unavailable",
    },
    current: lastLoggedSample,
    lastLoggedSample,
    recentSamples,
    recentSpikes,
    storeStages: {
      count: cumulativeStages.count,
      failures: cumulativeStages.failures,
      maxStateBytes: cumulativeStages.maxStateBytes,
      avgMs: {
        totalMs: cumulativeStages.count ? round(cumulativeStages.totalMs / cumulativeStages.count, 2) : 0,
        encodeMs: cumulativeStages.count ? round(cumulativeStages.encodeMs / cumulativeStages.count, 2) : 0,
        extractMs: cumulativeStages.count ? round(cumulativeStages.extractMs / cumulativeStages.count, 2) : 0,
        dbWriteMs: cumulativeStages.count ? round(cumulativeStages.dbWriteMs / cumulativeStages.count, 2) : 0,
        versionMs: cumulativeStages.count ? round(cumulativeStages.versionMs / cumulativeStages.count, 2) : 0,
      },
      maxMs: {
        totalMs: round(cumulativeStages.max.totalMs, 2),
        encodeMs: round(cumulativeStages.max.encodeMs, 2),
        extractMs: round(cumulativeStages.max.extractMs, 2),
        dbWriteMs: round(cumulativeStages.max.dbWriteMs, 2),
        versionMs: round(cumulativeStages.max.versionMs, 2),
      },
    },
    recentStores,
  };
}

// ───────────────────────── collaboration instrumentation ─────────────────────────

export function recordCollabChange(documentName: string, bytes: number, fromClient: boolean): void {
  try {
    if (!diagConfig.enabled || !documentName) return;
    const r = roomFor(documentName);
    const n = Math.max(0, Number.isFinite(bytes) ? Math.floor(bytes) : 0);
    r.updates += 1;
    r.updateBytes += n;
    r.lastChangeAt = Date.now();
    windowAcc.updates += 1;
    windowAcc.updateBytes += n;
    if (fromClient) windowClientUpdates += 1;
  } catch {
    /* best-effort */
  }
}

export function recordCollabAwareness(documentName: string): void {
  try {
    if (!diagConfig.enabled || !documentName) return;
    roomFor(documentName).awareness += 1;
    windowAcc.awareness += 1;
  } catch {
    /* best-effort */
  }
}

export interface CollabStoreSample {
  documentName: string;
  clientsCount: number;
  ok: boolean;
  totalMs: number;
  encodeMs: number;
  extractMs: number;
  dbWriteMs: number;
  versionMs: number;
  stateBytes: number;
}

const STORE_SAMPLE_RING = 200;
const recentStores: Array<Record<string, unknown>> = [];
const cumulativeStages = {
  count: 0,
  failures: 0,
  maxStateBytes: 0,
  totalMs: 0,
  encodeMs: 0,
  extractMs: 0,
  dbWriteMs: 0,
  versionMs: 0,
  max: { totalMs: 0, encodeMs: 0, extractMs: 0, dbWriteMs: 0, versionMs: 0 },
};

function accumulateStage(sample: CollabStoreSample): void {
  cumulativeStages.count += 1;
  if (!sample.ok) cumulativeStages.failures += 1;
  cumulativeStages.maxStateBytes = Math.max(cumulativeStages.maxStateBytes, sample.stateBytes);
  const stages = ["totalMs", "encodeMs", "extractMs", "dbWriteMs", "versionMs"] as const;
  for (const key of stages) {
    const value = Math.max(0, Number.isFinite(sample[key]) ? sample[key] : 0);
    cumulativeStages[key] += value;
    if (value > cumulativeStages.max[key]) cumulativeStages.max[key] = value;
  }
  pushRing(
    recentStores,
    {
      at: iso(),
      room: sample.documentName,
      ok: sample.ok,
      clients: sample.clientsCount,
      stateBytes: sample.stateBytes,
      totalMs: round(sample.totalMs, 2),
      encodeMs: round(sample.encodeMs, 2),
      extractMs: round(sample.extractMs, 2),
      dbWriteMs: round(sample.dbWriteMs, 2),
      versionMs: round(sample.versionMs, 2),
    },
    STORE_SAMPLE_RING,
  );
}

export function recordCollabStore(s: CollabStoreSample): void {
  try {
    if (!diagConfig.enabled) return;
    accumulateStage(s);
    const r = roomFor(s.documentName);
    r.stores += 1;
    r.storeMsTotal += s.totalMs;
    if (s.totalMs > r.storeMsMax) r.storeMsMax = s.totalMs;
    r.lastStoreMs = round(s.totalMs, 2);
    r.lastStateBytes = s.stateBytes;
    r.maxStateBytes = Math.max(r.maxStateBytes, s.stateBytes);
    r.lastStoreAt = Date.now();
    if (!s.ok) r.storeFailures += 1;
    windowAcc.stores += 1;
    if (!s.ok) windowAcc.storeFailures += 1;
    windowAcc.storeMsTotal += s.totalMs;
    if (s.totalMs > windowAcc.storeMsMax) windowAcc.storeMsMax = s.totalMs;
    if (s.stateBytes > windowAcc.maxStateBytes) windowAcc.maxStateBytes = s.stateBytes;

    if (!s.ok || s.totalMs >= diagConfig.slowStoreMs) {
      emitSpike(
        !s.ok ? "store_failed" : "slow_store",
        {
          room: s.documentName,
          clients: s.clientsCount,
          ok: s.ok,
          totalMs: round(s.totalMs, 2),
          encodeMs: round(s.encodeMs, 2),
          extractMs: round(s.extractMs, 2),
          dbWriteMs: round(s.dbWriteMs, 2),
          versionMs: round(s.versionMs, 2),
          stateBytes: s.stateBytes,
          thresholdMs: diagConfig.slowStoreMs,
        },
        s.ok ? "warn" : "error",
      );
    }
  } catch {
    /* best-effort */
  }
}

export interface CollabLoadSample {
  documentName: string;
  ok: boolean;
  totalMs: number;
  stateBytes: number;
}

export function recordCollabLoad(s: CollabLoadSample): void {
  try {
    if (!diagConfig.enabled) return;
    const r = roomFor(s.documentName);
    r.loadMsMax = Math.max(r.loadMsMax, s.totalMs);
    if (s.totalMs > windowAcc.loadMsMax) windowAcc.loadMsMax = s.totalMs;
    if (!s.ok || s.totalMs >= diagConfig.slowLoadMs) {
      emitSpike(
        !s.ok ? "load_failed" : "slow_load",
        {
          room: s.documentName,
          ok: s.ok,
          totalMs: round(s.totalMs, 2),
          stateBytes: s.stateBytes,
          thresholdMs: diagConfig.slowLoadMs,
        },
        s.ok ? "warn" : "error",
      );
    }
  } catch {
    /* best-effort */
  }
}

// ───────────────────────── HTTP instrumentation ─────────────────────────

/** Strips query strings and share tokens so logs never contain capability URLs. */
export function sanitizeDiagPath(rawUrl: string | undefined): string {
  const pathname = (rawUrl || "/").split("?")[0] || "/";
  return pathname.replace(/^\/s\/[^/]+(?=\/|$)/, "/s/:token");
}

export function recordHttpRequest(input: { method: string; path: string; statusCode: number; durationMs: number }): void {
  try {
    if (!diagConfig.enabled) return;
    const duration = Math.max(0, input.durationMs);
    windowHttpRequests += 1;
    windowHttpMsTotal += duration;
    if (duration > windowHttpMsMax) windowHttpMsMax = duration;
    if (input.statusCode >= 500) windowHttp5xx += 1;
    if (input.path !== "/api/diagnostics" && diagConfig.slowHttpMs > 0 && duration >= diagConfig.slowHttpMs) {
      windowSlowHttp += 1;
      emitSpike("slow_http", {
        method: input.method,
        path: input.path,
        statusCode: input.statusCode,
        durationMs: round(duration, 1),
        thresholdMs: diagConfig.slowHttpMs,
      });
    }
  } catch {
    /* best-effort */
  }
}

// ───────────────────────── lifecycle ─────────────────────────

let sampler: LiveRoomSampler | null = null;
let timer: NodeJS.Timeout | null = null;
let memoryHighActive = false;
let heapHighActive = false;

function evaluateWarnings(sample: Record<string, unknown>): void {
  const cpu = sample.cpu as Record<string, number | null>;
  const eventLoop = sample.eventLoop as Record<string, number | null>;
  const memory = sample.memory as Record<string, number | null>;
  const network = sample.network as Record<string, number>;
  const gc = sample.gc as Record<string, number>;

  const p99 = eventLoop.delayP99Ms ?? 0;
  const maxDelay = eventLoop.delayMaxMs ?? 0;
  if ((diagConfig.lagWarnMs > 0 && p99 >= diagConfig.lagWarnMs) || (diagConfig.lagMaxWarnMs > 0 && maxDelay >= diagConfig.lagMaxWarnMs)) {
    warnMachine("event_loop_lag", {
      delayP50Ms: eventLoop.delayP50Ms,
      delayP99Ms: p99,
      delayMaxMs: maxDelay,
      eventLoopUtilizationPct: eventLoop.utilizationPct,
      processCpuPctOfOneCore: cpu.processPctOfOneCore,
      systemCpuPct: cpu.systemPct,
      cgroupCpuPctOfOneCore: cpu.cgroupPctOfOneCore,
      rssMB: memory.rssMB,
      heapUsedMB: memory.heapUsedMB,
      cgroupCurrentMB: memory.cgroupCurrentMB,
      gcCountInWindow: gc.count,
      gcLastKind: gc.lastKind,
      storeMsMax: (sample.collab as Record<string, unknown>).storeMsMax,
      slowHttpRequests: (sample.http as Record<string, unknown>).slowRequests,
      maxQueuedBytes: network.maxQueuedBytes,
    });
  }
  if (diagConfig.cpuWarnPct > 0 && ((cpu.processPctOfOneCore ?? 0) >= diagConfig.cpuWarnPct || (cpu.systemPct ?? 0) >= diagConfig.cpuWarnPct)) {
    warnMachine("cpu_high", {
      processCpuPctOfOneCore: cpu.processPctOfOneCore,
      systemCpuPct: cpu.systemPct,
      cgroupCpuPctOfOneCore: cpu.cgroupPctOfOneCore,
      load1: cpu.load1,
      cores: cpu.cores,
      thresholdPct: diagConfig.cpuWarnPct,
    });
  }
  if (diagConfig.backpressureWarnBytes > 0 && network.maxQueuedBytes >= diagConfig.backpressureWarnBytes) {
    warnMachine("backpressure", {
      maxQueuedBytes: network.maxQueuedBytes,
      maxSocketTxQueueBytes: network.maxSocketTxQueueBytes,
      maxUpstreamQueueBytes: network.maxUpstreamQueueBytes,
      maxWsBufferedBytes: network.maxWsBufferedBytes,
      txBytesPerSec: network.txBytesPerSec,
      rxBytesPerSec: network.rxBytesPerSec,
      thresholdBytes: diagConfig.backpressureWarnBytes,
      collabTunnels: network.collabTunnels,
    });
  }
  const cgEvents = memory.cgroupEventsWindow as unknown as Record<string, number> | undefined;
  if (cgEvents && ((cgEvents.high ?? 0) > 0 || (cgEvents.max ?? 0) > 0 || (cgEvents.oom_kill ?? 0) > 0)) {
    warnMachine("cgroup_memory_events", {
      events: cgEvents,
      cgroupCurrentMB: memory.cgroupCurrentMB,
      cgroupAnonMB: memory.cgroupAnonMB,
      cgroupFileMB: memory.cgroupFileMB,
      cgroupHighMB: memory.cgroupHighMB,
      cgroupMaxMB: memory.cgroupMaxMB,
    });
  }
  if ((cpu.cgroupThrottledPeriods ?? 0) > 0) {
    warnMachine("cpu_throttled", {
      throttledPeriods: cpu.cgroupThrottledPeriods,
      throttledMs: cpu.cgroupThrottledMs,
      cgroupCpuPctOfOneCore: cpu.cgroupPctOfOneCore,
    });
  }

  const memPct = memory.cgroupUsagePctOfHigh ?? 0;
  const heapPct = ((memory.heapUsedMB ?? 0) / (memory.heapLimitMB || 1)) * 100;
  if (memPct >= diagConfig.memoryWarnPct && !memoryHighActive) {
    memoryHighActive = true;
    emitSpike("memory_pressure", {
      reason: "cgroup",
      usagePctOfHigh: memPct,
      currentMB: memory.cgroupCurrentMB,
      highMB: memory.cgroupHighMB,
      maxMB: memory.cgroupMaxMB,
      rssMB: memory.rssMB,
      cgroupAnonMB: memory.cgroupAnonMB,
      cgroupFileMB: memory.cgroupFileMB,
      heapUsedMB: memory.heapUsedMB,
      thresholdPct: diagConfig.memoryWarnPct,
    });
  } else if (memPct < diagConfig.memoryWarnPct - 5) {
    memoryHighActive = false;
  }
  if (Number.isFinite(heapPct) && heapPct >= diagConfig.heapWarnPct && !heapHighActive) {
    heapHighActive = true;
    emitSpike("memory_pressure", {
      reason: "v8-heap",
      heapUsagePct: round(heapPct, 1),
      heapUsedMB: memory.heapUsedMB,
      heapTotalMB: memory.heapTotalMB,
      heapLimitMB: memory.heapLimitMB,
      rssMB: memory.rssMB,
      thresholdPct: diagConfig.heapWarnPct,
    });
  } else if (!(heapPct >= diagConfig.heapWarnPct - 5)) {
    heapHighActive = false;
  }
}

function tick(): void {
  if (!diagConfig.enabled) return;
  try {
    const sample = takeSample();
    lastLoggedSample = sample;
    pushRing(recentSamples, sample, MAX_SAMPLES);
    emitDiag("info", sample);
    evaluateWarnings(sample);
  } catch (e) {
    console.error("[diag] sample failed", e instanceof Error ? e.message : String(e));
  }
}

export function startDiagnostics(liveRooms: LiveRoomSampler): void {
  if (sampler) return;
  sampler = liveRooms;
  metrics.started = true;
  metrics.lastAt = Date.now();
  metrics.prevCpu = process.cpuUsage();
  metrics.prevSys = systemCpuTimes();
  metrics.prevElu = nodePerformance.eventLoopUtilization();
  if (cgroup) {
    const cgCpu = readKeyNumbers(cgroup.cpuStat);
    metrics.prevCgUsage = cgCpu.usage_usec ?? null;
    metrics.prevCgThrottled = cgCpu.nr_throttled ?? null;
    metrics.prevCgThrottleUsec = cgCpu.throttled_usec ?? null;
    metrics.prevCgEvents = readKeyNumbers(cgroup.memoryEvents);
  }
  loopHistogram.enable();
  loopHistogram.reset();
  try {
    gcObserver.observe({ entryTypes: ["gc"] });
  } catch {
    /* GC observation is optional */
  }
  if (diagConfig.intervalMs > 0) {
    timer = setInterval(tick, Math.max(1000, diagConfig.intervalMs));
    timer.unref?.();
  }
  console.log(
    `[diag] ${diagConfig.enabled ? "enabled" : "disabled"} interval=${diagConfig.intervalMs}ms cgroup=${cgroup ? "v2" : "n/a"}`,
  );
}

/** Runtime toggle (admin console). The sampler timer may already be armed and simply skips work while off. */
export function setDiagnosticsEnabled(enabled: boolean): void {
  diagConfig.enabled = enabled;
}

export function stopDiagnostics(): void {
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
  if (metrics.started) {
    metrics.started = false;
    try {
      loopHistogram.disable();
    } catch {
      /* ignore */
    }
    try {
      gcObserver.disconnect();
    } catch {
      /* ignore */
    }
  }
}
