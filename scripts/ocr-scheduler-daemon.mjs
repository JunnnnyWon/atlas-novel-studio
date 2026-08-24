import { pathToFileURL } from "node:url";
import {
  buildOcrWorkerRunnerConfig,
  runOcrWorkerCycle
} from "./ocr-worker-runner.mjs";

const DEFAULT_INTERVAL_MS = 5 * 60 * 1000;

function value(env, key) {
  return typeof env[key] === "string" && env[key].trim() ? env[key].trim() : undefined;
}

function argValue(args, key) {
  const prefix = `--${key}=`;
  const explicit = args.find((arg) => arg.startsWith(prefix));
  return explicit ? explicit.slice(prefix.length).trim() : undefined;
}

function positiveInteger(raw, fallback) {
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

function optionalPositiveInteger(raw) {
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : undefined;
}

function sleepMs(ms) {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function redactText(raw) {
  return String(raw ?? "")
    .replace(/raw manuscript text/gi, "[redacted-text]")
    .replace(/(bearer\s+)?[a-z0-9_-]*secret[a-z0-9_-]*/gi, "[redacted-secret]");
}

function tickStatus(ticks) {
  return ticks.some((tick) => tick.status === "error") ? "attention" : "stopped";
}

export function buildOcrSchedulerDaemonConfig(options = {}) {
  const env = options.env ?? process.env;
  const args = options.args ?? process.argv.slice(2);
  const maxTicks = optionalPositiveInteger(argValue(args, "max-ticks") ?? value(env, "ATLAS_OCR_SCHEDULER_MAX_TICKS"));
  return {
    workerConfig: buildOcrWorkerRunnerConfig({ env, args }),
    intervalMs: positiveInteger(
      argValue(args, "interval-ms") ?? value(env, "ATLAS_OCR_SCHEDULER_INTERVAL_MS"),
      DEFAULT_INTERVAL_MS
    ),
    maxTicks,
    json: args.includes("--json")
  };
}

export async function runOcrSchedulerDaemon(options = {}) {
  const config = {
    ...buildOcrSchedulerDaemonConfig(options),
    ...options
  };
  const now = config.now ?? (() => new Date());
  const runCycle = config.runCycle ?? ((workerConfig) => runOcrWorkerCycle(workerConfig));
  const sleep = config.sleep ?? sleepMs;
  const ticks = [];
  const maxTicks = config.maxTicks ?? Number.POSITIVE_INFINITY;

  for (let sequence = 1; sequence <= maxTicks; sequence += 1) {
    try {
      const cycle = await runCycle(config.workerConfig);
      ticks.push({
        sequence,
        startedAt: now().toISOString(),
        status: cycle.status,
        workerRuns: cycle.workerRuns,
        runnable: cycle.finalOps?.scheduler?.runnable,
        availableSlots: cycle.finalOps?.scheduler?.availableSlots
      });
    } catch (error) {
      ticks.push({
        sequence,
        startedAt: now().toISOString(),
        status: "error",
        workerRuns: 0,
        error: redactText(error instanceof Error ? error.message : "OCR scheduler tick failed")
      });
    }

    if (sequence < maxTicks) {
      await sleep(config.intervalMs);
    }
  }

  return {
    schemaVersion: "atlas.ocr_scheduler_daemon.v1",
    status: tickStatus(ticks),
    intervalMs: config.intervalMs,
    maxTicks: Number.isFinite(maxTicks) ? maxTicks : undefined,
    tickCount: ticks.length,
    ticks
  };
}

export function formatOcrSchedulerDaemonReport(report) {
  return [
    `Atlas OCR scheduler daemon: ${report.status}`,
    `Interval ms: ${report.intervalMs}`,
    `Ticks: ${report.tickCount}`,
    ...report.ticks.map((tick) => {
      const detail = tick.status === "error" ? ` error=${tick.error}` : ` workerRuns=${tick.workerRuns}`;
      return `Tick ${tick.sequence}: ${tick.status}${detail}`;
    })
  ].join("\n");
}

async function main() {
  const config = buildOcrSchedulerDaemonConfig();
  const report = await runOcrSchedulerDaemon(config);
  if (config.json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(formatOcrSchedulerDaemonReport(report));
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(redactText(error instanceof Error ? error.message : "OCR scheduler daemon failed"));
    process.exitCode = 1;
  });
}
