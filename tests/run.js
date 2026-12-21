import { getExecution, loadTest } from "../core/repository.js";
import { startExecution } from "../core/service.js";

const testId = process.argv[2];

if (!testId) {
  console.error("Uso: node tests/run.js <testId>");
  process.exitCode = 2;
} else {
  try {
    await loadTest(testId);
    const { executionId } = await startExecution(testId);
    let execution;

    do {
      await new Promise(resolve => setTimeout(resolve, 500));
      execution = await getExecution(executionId);
    } while (execution.status === "queued" || execution.status === "running");

    console.log(JSON.stringify(execution, null, 2));
    if (execution.status === "failed") process.exitCode = 1;
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
