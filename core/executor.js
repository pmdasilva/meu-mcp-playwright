import { chromium } from "playwright";
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { executeAction } from "./actions.js";
import { assertAllowedUrl, redact, snapshotTestConfig } from "./security.js";
import { validateTestConfig } from "./validator.js";
import { persistirExecucao } from "./logger.js";
import { iniciarTrace } from "./tracer.js";
import { salvarScreenshot } from "./reporter.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const EVIDENCE_ROOT = path.join(ROOT, "evidencias", "execucoes");

function safeUrl(value) {
  try {
    const url = new URL(value);
    return redact(`${url.origin}${url.pathname}`);
  } catch {
    return "[invalid-url]";
  }
}

export async function executeTest(inputConfig, {
  executionId = randomUUID(),
  onUpdate,
  signal: parentSignal
} = {}) {
  const config = validateTestConfig(inputConfig);
  const evidenceDir = path.join(EVIDENCE_ROOT, executionId);
  await fs.mkdir(evidenceDir, { recursive: true });

  const execution = {
    executionId,
    testId: config.id,
    testVersion: config.version,
    testSnapshot: snapshotTestConfig(config),
    testName: config.name,
    site: safeUrl(config.site),
    status: "running",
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
    evidence: {
      screenshot: null,
      trace: null,
      screenshots: []
    }
  };

  let browser;
  let context;
  let page;
  let stopTrace;
  let tracing = false;
  let failureDetected = false;
  let activeStarted = performance.now();
  let terminationReason = null;
  const abortController = new AbortController();
  const signal = abortController.signal;
  const cancelFromParent = () => {
    terminationReason = "cancelled";
    abortController.abort();
  };
  parentSignal?.addEventListener("abort", cancelFromParent, { once: true });
  const durationTimer = setTimeout(() => {
    terminationReason = "timeout";
    abortController.abort();
  }, config.maxDuration);
  const closeOnAbort = () => {
    if (browser) {
      browser.close().catch(error => {
        execution.warnings.push({
          type: "browser_close_failed",
          message: redact(error.message)
        });
      });
    }
  };
  signal?.addEventListener("abort", closeOnAbort, { once: true });

  try {
    await persistirExecucao(execution, onUpdate);
    if (signal.aborted) throw new Error("Execução interrompida");
    browser = await chromium.launch({
      headless: config.browser.headless,
      slowMo: config.browser.slowMo
    });
    if (signal.aborted) throw new Error("Execução interrompida");

    context = await browser.newContext({
      viewport: config.browser.viewport,
      serviceWorkers: "block"
    });
    if (signal.aborted) throw new Error("Execução interrompida");

    await context.route("**/*", async route => {
      const requestUrl = route.request().url();
      if (requestUrl.startsWith("data:") || requestUrl.startsWith("blob:")) {
        await route.continue();
        return;
      }

      try {
        await assertAllowedUrl(requestUrl, config.allowedDomains);
        await route.continue();
      } catch (error) {
        execution.warnings.push({
          type: "blocked_request",
          url: safeUrl(requestUrl),
          message: redact(error.message)
        });
        await route.abort("blockedbyclient");
        await persistirExecucao(execution, onUpdate);
      }
    });
    await context.routeWebSocket("**/*", async socket => {
      const requestUrl = socket.url();
      try {
        const target = new URL(requestUrl);
        if (target.protocol !== "wss:") {
          throw new Error("Conexões WebSocket exigem WSS");
        }
        target.protocol = "https:";
        await assertAllowedUrl(target.href, config.allowedDomains);
        execution.network.push({
          type: "websocket",
          url: safeUrl(requestUrl),
          timestamp: new Date().toISOString()
        });
        socket.connectToServer();
      } catch (error) {
        execution.warnings.push({
          type: "blocked_websocket",
          url: safeUrl(requestUrl),
          message: redact(error.message)
        });
        await socket.close({ code: 1008, reason: "Blocked by test domain policy" });
        await persistirExecucao(execution, onUpdate);
      }
    });

    if (config.evidence.trace) {
      stopTrace = await iniciarTrace(context);
      tracing = true;
    }

    page = await context.newPage();
    page.on("console", message => {
      execution.console.push({
        type: message.type(),
        text: redact(message.text()).slice(0, 2000),
        timestamp: new Date().toISOString()
      });
    });
    page.on("pageerror", error => {
      execution.console.push({
        type: "pageerror",
        text: redact(error.message).slice(0, 2000),
        timestamp: new Date().toISOString()
      });
    });
    page.on("request", request => {
      execution.network.push({
        type: "request",
        method: request.method(),
        url: safeUrl(request.url()),
        timestamp: new Date().toISOString()
      });
      if (execution.network.length > 500) execution.network.shift();
    });
    page.on("response", response => {
      execution.network.push({
        type: "response",
        status: response.status(),
        url: safeUrl(response.url()),
        timestamp: new Date().toISOString()
      });
      if (execution.network.length > 500) execution.network.shift();
    });
    page.on("requestfailed", request => {
      execution.network.push({
        type: "requestfailed",
        url: safeUrl(request.url()),
        error: redact(request.failure()?.errorText ?? "request failed"),
        timestamp: new Date().toISOString()
      });
      if (execution.network.length > 500) execution.network.shift();
    });

    for (const [index, action] of config.actions.entries()) {
      if (signal?.aborted) throw new Error("Execução interrompida");
      const stage = execution.stages[index];
      stage.status = "running";
      stage.startedAt = new Date().toISOString();
      execution.currentStageId = stage.id;
      activeStarted = performance.now();
      await persistirExecucao(execution, onUpdate);

      try {
        const result = await executeAction({
          action,
          page,
          config,
          evidenceDir
        });
        stage.result = redact(result);
        if (action.type === "extract") {
          execution.extracted[action.field] = stage.result[action.field];
        }
        if (action.type === "screenshot") {
          execution.evidence.screenshots.push(result.evidence);
        }
        stage.status = "success";
      } catch (error) {
        const interrupted = terminationReason === "cancelled";
        const message = terminationReason === "timeout"
          ? `Tempo máximo de execução excedido (${config.maxDuration} ms)`
          : interrupted
            ? "Execução interrompida"
            : redact(error.message);
        stage.status = interrupted ? "cancelled" : "failed";
        stage.error = message;
        failureDetected = true;
        execution.errors.push({
          stageId: stage.id,
          message,
          timestamp: new Date().toISOString()
        });
      } finally {
        stage.duration = Math.round(performance.now() - activeStarted);
        execution.currentStageId = null;
        await persistirExecucao(execution, onUpdate);
      }

      if (stage.status === "failed") break;
    }

  } catch (error) {
    failureDetected = true;
    const message = terminationReason === "timeout"
      ? `Tempo máximo de execução excedido (${config.maxDuration} ms)`
      : terminationReason === "cancelled"
        ? "Execução interrompida"
        : redact(error.message);
    execution.errors.push({
      stageId: execution.currentStageId,
      message,
      timestamp: new Date().toISOString()
    });
    const currentStage = execution.stages.find(
      stage => stage.id === execution.currentStageId
    );
    if (currentStage && currentStage.status === "running") {
      currentStage.status = terminationReason === "cancelled"
        ? "cancelled"
        : "failed";
      currentStage.error = message;
      currentStage.duration = Math.round(performance.now() - activeStarted);
    }
  } finally {
    try {
      if (page && config.evidence.screenshot) {
        const filename = "final.png";
        try {
          await salvarScreenshot(
            page,
            path.join(evidenceDir, filename),
            config.evidence.maskedSelectors
          );
          execution.evidence.screenshot = filename;
          execution.evidence.screenshots.push(filename);
        } catch (error) {
          execution.warnings.push({
            type: "screenshot_failed",
            message: redact(error.message)
          });
        }
      }
    } finally {
      try {
        if (tracing && context) {
          try {
            const filename = "trace.zip";
            await stopTrace(path.join(evidenceDir, filename));
            execution.evidence.trace = filename;
          } catch (error) {
            execution.warnings.push({
              type: "trace_failed",
              message: redact(error.message)
            });
          }
        }
      } finally {
        try {
          if (context) {
            try {
              await context.close();
            } catch (error) {
              execution.warnings.push({
                type: "context_close_failed",
                message: redact(error.message)
              });
            }
          }
        } finally {
          try {
            if (browser) {
              try {
                await browser.close();
              } catch (error) {
                execution.warnings.push({
                  type: "browser_close_failed",
                  message: redact(error.message)
                });
              }
            }
          } finally {
            execution.finishedAt = new Date().toISOString();
            execution.duration = Math.round(
              new Date(execution.finishedAt).getTime() -
              new Date(execution.startedAt).getTime()
            );
            execution.status = signal?.aborted
              && terminationReason === "cancelled"
              ? "cancelled"
              : failureDetected
                ? "failed"
                : "success";
            execution.currentStageId = null;
            signal?.removeEventListener("abort", closeOnAbort);
            parentSignal?.removeEventListener("abort", cancelFromParent);
            clearTimeout(durationTimer);
            await persistirExecucao(execution, onUpdate);
          }
        }
      }
    }
  }

  return execution;
}
