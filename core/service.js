import { randomUUID } from "node:crypto";
import dotenv from "dotenv";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { redact, snapshotTestConfig } from "./security.js";
import {
  acquireExecutionSlot,
  releaseExecutionSlot
} from "./locks.js";
import { executeTest } from "./executor.js";
import {
  getExecution,
  listExecutions,
  listTests,
  loadTest,
  pruneExecutions,
  saveExecution
} from "./repository.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
dotenv.config({ path: path.join(ROOT, ".env") });

const activeExecutions = new Map();
const configuredLimit = Number.parseInt(
  process.env.MAX_CONCURRENT_EXECUTIONS || "2",
  10
);
export const maxConcurrentExecutions = Number.isFinite(configuredLimit)
  ? Math.min(Math.max(configuredLimit, 1), 10)
  : 2;
const retentionDays = Number.parseInt(
  process.env.EVIDENCE_RETENTION_DAYS || "30",
  10
);
const maxRuns = Number.parseInt(
  process.env.EVIDENCE_MAX_RUNS || "100",
  10
);

export async function getAvailableTests() {
  return listTests();
}

export async function startExecution(testId) {
  if (activeExecutions.size >= maxConcurrentExecutions) {
    throw Object.assign(
      new Error("Limite de execuções simultâneas atingido"),
      { statusCode: 429 }
    );
  }

  const executionId = randomUUID();
  const controller = new AbortController();
  activeExecutions.set(executionId, { controller, promise: null });
  let slotPath;
  try {
    slotPath = await acquireExecutionSlot(executionId, maxConcurrentExecutions);
  } catch (error) {
    activeExecutions.delete(executionId);
    throw error;
  }

  let config;
  try {
    config = await loadTest(testId);
  } catch (error) {
    activeExecutions.delete(executionId);
    await releaseExecutionSlot(slotPath, executionId);
    throw error;
  }

  const initial = {
    executionId,
    testId: config.id,
    testVersion: config.version,
    testSnapshot: snapshotTestConfig(config),
    testName: config.name,
    site: (() => {
      const site = new URL(config.site);
      return `${site.origin}${site.pathname}`;
    })(),
    status: "queued",
    currentStageId: null,
    startedAt: new Date().toISOString(),
    finishedAt: null,
    duration: null,
    stages: config.actions.map(action => ({
      id: action.id,
      description: redact(action.description ?? action.type),
      type: action.type,
      status: "pending",
      startedAt: null,
      duration: null,
      result: null,
      error: null
    })),
    extracted: {},
    errors: [],
    warnings: [],
    network: [],
    console: [],
    evidence: { screenshot: null, trace: null, screenshots: [] }
  };

  try {
    await saveExecution(initial);
  } catch (error) {
    activeExecutions.delete(executionId);
    await releaseExecutionSlot(slotPath, executionId);
    throw error;
  }
  const promise = Promise.resolve().then(() =>
    executeTest(config, {
      executionId,
      onUpdate: saveExecution,
      signal: controller.signal
    })
  ).then(async execution => {
    try {
      await pruneExecutions({
        maxRuns: Number.isFinite(maxRuns) ? Math.min(Math.max(maxRuns, 1), 1000) : 100,
        retentionDays: Number.isFinite(retentionDays)
          ? Math.min(Math.max(retentionDays, 1), 3650)
          : 30,
        protectedIds: Array.from(activeExecutions.keys())
      });
    } catch (error) {
      execution.warnings.push({
        type: "retention_cleanup_failed",
        message: error.message
      });
      await saveExecution(execution);
    }
    return execution;
  }).catch(async error => {
    let partial = initial;
    try {
      partial = await getExecution(executionId);
    } catch (readError) {
      if (readError.code !== "ENOENT") throw readError;
    }
    const failed = {
      ...partial,
      status: "failed",
      finishedAt: new Date().toISOString(),
      duration: Date.now() - new Date(initial.startedAt).getTime(),
      currentStageId: null,
      errors: [
        ...partial.errors,
        { message: redact(error.message), timestamp: new Date().toISOString() }
      ]
    };
    await saveExecution(failed);
    return failed;
  }).finally(async () => {
    activeExecutions.delete(executionId);
    try {
      await releaseExecutionSlot(slotPath, executionId);
    } catch (error) {
      console.error(`Falha ao liberar slot da execução ${executionId}: ${error.message}`);
    }
  });

  activeExecutions.set(executionId, { controller, promise, slotPath });
  return { executionId, status: "queued" };
}

export function cancelExecution(executionId) {
  const active = activeExecutions.get(executionId);
  if (!active?.controller) {
    throw Object.assign(new Error("Execução não está ativa"), { statusCode: 409 });
  }
  active.controller.abort();
  return { executionId, status: "cancelling" };
}

export async function queryExecution(executionId) {
  return getExecution(executionId);
}

export async function queryExecutions(filters = {}) {
  return listExecutions(filters);
}

export async function queryResult(executionId) {
  const execution = await getExecution(executionId);
  if (execution.status === "queued" || execution.status === "running") {
    throw Object.assign(new Error("A execução ainda não foi concluída"), {
      statusCode: 409
    });
  }
  return execution;
}
