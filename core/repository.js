import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { validateTestConfig, summarizeTest } from "./validator.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const TESTS_DIR = path.join(ROOT, "tests");
export const RUNS_DIR = path.join(ROOT, "evidencias", "execucoes");

export async function loadTest(testId) {
  if (!/^[a-z0-9][a-z0-9_-]{1,63}$/.test(testId)) {
    throw new Error("Identificador de teste inválido");
  }

  const filename = path.join(TESTS_DIR, `${testId}.json`);
  const stats = await fs.stat(filename);
  if (stats.size > 1024 * 1024) {
    throw new Error("O roteiro excede o limite de 1 MB");
  }
  const raw = await fs.readFile(filename, "utf8");
  const config = validateTestConfig(JSON.parse(raw));
  if (config.id !== testId) {
    throw new Error("O id do roteiro deve corresponder ao nome do arquivo");
  }
  return config;
}

export async function saveTestConfig(input, { expectedVersion } = {}) {
  const config = validateTestConfig(input);
  const filename = path.join(TESTS_DIR, `${config.id}.json`);
  let existing = null;
  try {
    existing = validateTestConfig(JSON.parse(await fs.readFile(filename, "utf8")));
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }

  if (existing && expectedVersion !== existing.version) {
    throw Object.assign(
      new Error("O roteiro foi alterado por outra operação; recarregue antes de salvar"),
      { statusCode: 409 }
    );
  }
  if (!existing && expectedVersion !== undefined) {
    throw Object.assign(new Error("O roteiro não existe mais"), { statusCode: 409 });
  }

  const now = new Date().toISOString();
  const saved = validateTestConfig({
    ...config,
    version: existing ? existing.version + 1 : 1,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now
  });
  const temporary = path.join(TESTS_DIR, `.${config.id}-${randomUUID()}.tmp`);
  try {
    await fs.writeFile(temporary, JSON.stringify(saved, null, 2), "utf8");
    await fs.rename(temporary, filename);
  } catch (error) {
    await fs.rm(temporary, { force: true });
    throw error;
  }
  return saved;
}

export async function listTests() {
  const entries = await fs.readdir(TESTS_DIR, { withFileTypes: true });
  const tests = [];

  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith(".json")) continue;
    const filename = path.join(TESTS_DIR, entry.name);
    const raw = JSON.parse(await fs.readFile(filename, "utf8"));
    if (raw.status === "planejado") continue;
    tests.push(summarizeTest(validateTestConfig(raw)));
  }

  return tests.sort((a, b) => a.name.localeCompare(b.name));
}

export async function saveExecution(execution) {
  const directory = path.join(RUNS_DIR, execution.executionId);
  await fs.mkdir(directory, { recursive: true });
  const filename = path.join(directory, "result.json");
  const temporary = path.join(directory, `result-${randomUUID()}.tmp`);
  try {
    await fs.writeFile(temporary, JSON.stringify(execution, null, 2), "utf8");
    await fs.rename(temporary, filename);
  } catch (error) {
    await fs.rm(temporary, { force: true });
    throw error;
  }
}

export async function getExecution(executionId) {
  if (!/^[0-9a-f-]{36}$/i.test(executionId)) {
    throw new Error("executionId inválido");
  }

  const filename = path.join(RUNS_DIR, executionId, "result.json");
  return JSON.parse(await fs.readFile(filename, "utf8"));
}

export async function listExecutions({ testId, status, limit = 50 } = {}) {
  await fs.mkdir(RUNS_DIR, { recursive: true });
  const entries = await fs.readdir(RUNS_DIR, { withFileTypes: true });
  const executions = [];

  for (const entry of entries) {
    if (!entry.isDirectory()) continue;

    try {
      const execution = await getExecution(entry.name);
      if (testId && execution.testId !== testId) continue;
      if (status && execution.status !== status) continue;
      executions.push(execution);
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
  }

  return executions
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt))
    .slice(0, Math.min(Math.max(limit, 1), 200));
}

export async function pruneExecutions({
  maxRuns = 100,
  retentionDays = 30,
  protectedIds = []
} = {}) {
  await fs.mkdir(RUNS_DIR, { recursive: true });
  const protectedSet = new Set(protectedIds);
  const entries = await fs.readdir(RUNS_DIR, { withFileTypes: true });
  const records = [];

  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    try {
      const execution = await getExecution(entry.name);
      records.push({
        id: entry.name,
        startedAt: new Date(execution.startedAt).getTime()
      });
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
  }

  records.sort((a, b) => b.startedAt - a.startedAt);
  const cutoff = Date.now() - retentionDays * 24 * 60 * 60 * 1000;

  for (const [index, record] of records.entries()) {
    if (protectedSet.has(record.id)) continue;
    if (index >= maxRuns || record.startedAt < cutoff) {
      await fs.rm(path.join(RUNS_DIR, record.id), {
        recursive: true,
        force: false
      });
    }
  }
}

export async function evidencePath(executionId, filename) {
  if (!/^[0-9a-f-]{36}$/i.test(executionId) ||
      !/^[A-Za-z0-9_.-]+\.(png|zip)$/i.test(filename)) {
    throw new Error("Caminho de evidência inválido");
  }

  const base = path.resolve(RUNS_DIR, executionId);
  const target = path.resolve(base, filename);
  if (path.dirname(target) !== base) {
    throw new Error("Caminho de evidência inválido");
  }
  return target;
}
