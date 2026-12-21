const executionWrites = new Map();

export async function persistirExecucao(execucao, onUpdate) {
  if (!onUpdate) return;

  const snapshot = structuredClone(execucao);
  const previous = executionWrites.get(execucao.executionId) ?? Promise.resolve();
  const current = previous.catch(() => {}).then(() => onUpdate(snapshot));
  executionWrites.set(execucao.executionId, current);

  try {
    await current;
  } finally {
    if (executionWrites.get(execucao.executionId) === current) {
      executionWrites.delete(execucao.executionId);
    }
  }
}
