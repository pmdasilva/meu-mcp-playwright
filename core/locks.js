import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const LOCKS_DIR = path.join(ROOT, "evidencias", ".execution-locks");
const STALE_AFTER_MS = 15 * 60 * 1000;

function isProcessAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    if (error.code === "ESRCH") return false;
    return true;
  }
}

async function isStaleLock(filename) {
  try {
    const stats = await fs.stat(filename);
    if (Date.now() - stats.mtimeMs < STALE_AFTER_MS) return false;
    const lock = JSON.parse(await fs.readFile(filename, "utf8"));
    return !isProcessAlive(lock.pid);
  } catch (error) {
    if (error.code === "ENOENT") return true;
    if (error instanceof SyntaxError) {
      try {
        const stats = await fs.stat(filename);
        return Date.now() - stats.mtimeMs >= STALE_AFTER_MS;
      } catch (statError) {
        if (statError.code === "ENOENT") return true;
        throw statError;
      }
    }
    throw error;
  }
}

export async function acquireExecutionSlot(executionId, maxConcurrent) {
  await fs.mkdir(LOCKS_DIR, { recursive: true });

  for (let slot = 0; slot < maxConcurrent; slot += 1) {
    const filename = path.join(LOCKS_DIR, `slot-${slot}.json`);
    try {
      const handle = await fs.open(filename, "wx");
      try {
        await handle.writeFile(JSON.stringify({
          executionId,
          pid: process.pid,
          createdAt: new Date().toISOString()
        }));
      } finally {
        await handle.close();
      }
      return filename;
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
      if (await isStaleLock(filename)) {
        const staleName = `${filename}.${randomUUID()}.stale`;
        try {
          await fs.rename(filename, staleName);
          await fs.rm(staleName);
          slot -= 1;
        } catch (renameError) {
          if (renameError.code === "ENOENT") {
            slot -= 1;
          } else {
            throw renameError;
          }
        }
      }
    }
  }

  throw Object.assign(
    new Error("Limite de execuções simultâneas atingido"),
    { statusCode: 429 }
  );
}

export async function releaseExecutionSlot(filename, executionId) {
  const lock = JSON.parse(await fs.readFile(filename, "utf8"));
  if (lock.executionId !== executionId) {
    throw new Error("A execução não é proprietária do slot de concorrência");
  }
  await fs.unlink(filename);
}
