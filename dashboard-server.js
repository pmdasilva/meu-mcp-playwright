import http from "node:http";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  cancelExecution,
  getAvailableTests,
  queryExecution,
  queryExecutions,
  queryResult,
  startExecution
} from "./core/service.js";
import {
  evidencePath,
  loadTest,
  saveTestConfig
} from "./core/repository.js";
import { redact } from "./core/security.js";
import { validateTestConfig } from "./core/validator.js";
import {
  deletePromptTemplate,
  listPromptTemplates,
  savePromptTemplate
} from "./core/prompt-templates.js";
import {
  generateTestDraft,
  getBuilderProviderStatus
} from "./core/test-builder.js";
import { analyzeExecutionFailure } from "./core/failure-analysis.js";
import { inspectSelector } from "./core/selector-assistant.js";
import { saveTestDocument } from "./core/test-documents.js";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const DASHBOARD = path.join(ROOT, "dashboard", "index.html");
const ASSETS = new Map([
  ["/style.css", ["style.css", "text/css; charset=utf-8"]],
  ["/app.js", ["app.js", "text/javascript; charset=utf-8"]]
]);
const PORT = Number(process.env.DASHBOARD_PORT || 3000);

function sendJson(res, status, value) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store"
  });
  res.end(JSON.stringify(redact(value)));
}

async function readJson(req, maxBytes = 10000) {
  let body = "";
  for await (const chunk of req) {
    body += chunk;
    if (Buffer.byteLength(body) > maxBytes) {
      throw Object.assign(new Error("Requisição muito grande"), { statusCode: 413 });
    }
  }
  if (!body) return {};
  try {
    return JSON.parse(body);
  } catch {
    throw Object.assign(new Error("JSON inválido"), { statusCode: 400 });
  }
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, character => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    "\"": "&quot;",
    "'": "&#39;"
  })[character]);
}

function formatIssues(error) {
  return Array.isArray(error.issues)
    ? error.issues.map(issue => ({
      path: issue.path.join("."),
      message: issue.message
    }))
    : undefined;
}

export function createDashboardServer() {
  return http.createServer(async (req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");

    try {
      if (req.method === "GET" && url.pathname === "/") {
        const html = await fs.readFile(DASHBOARD);
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        return res.end(html);
      }

      if (req.method === "GET" && ASSETS.has(url.pathname)) {
        const [filename, contentType] = ASSETS.get(url.pathname);
        const content = await fs.readFile(path.join(ROOT, "dashboard", filename));
        res.writeHead(200, { "Content-Type": contentType });
        return res.end(content);
      }

      if (req.method === "GET" && url.pathname === "/api/tests") {
        return sendJson(res, 200, await getAvailableTests());
      }

      if (req.method === "GET" && url.pathname === "/api/builder/provider") {
        return sendJson(res, 200, getBuilderProviderStatus());
      }

      if (req.method === "GET" && url.pathname === "/api/builder/templates") {
        return sendJson(res, 200, await listPromptTemplates());
      }

      if (req.method === "POST" && url.pathname === "/api/builder/templates") {
        const template = await savePromptTemplate(await readJson(req, 12000));
        return sendJson(res, 201, template);
      }

      const deleteTemplateMatch = url.pathname.match(/^\/api\/builder\/templates\/([a-z0-9][a-z0-9_-]{1,63})$/);
      if (req.method === "DELETE" && deleteTemplateMatch) {
        return sendJson(res, 200, await deletePromptTemplate(deleteTemplateMatch[1]));
      }

      if (req.method === "POST" && url.pathname === "/api/builder/generate") {
        const result = await generateTestDraft(await readJson(req, 12000));
        return sendJson(res, 200, result);
      }

      if (req.method === "POST" && url.pathname === "/api/builder/validate") {
        const body = await readJson(req, 1024 * 1024);
        try {
          return sendJson(res, 200, {
            valid: true,
            config: validateTestConfig(body.config)
          });
        } catch (error) {
          return sendJson(res, 400, {
            valid: false,
            erro: error.message,
            issues: formatIssues(error)
          });
        }
      }

      if (req.method === "POST" && url.pathname === "/api/builder/selector") {
        const body = await readJson(req, 1024 * 1024);
        return sendJson(res, 200, await inspectSelector(body.config, body.selector));
      }

      if (req.method === "POST" && url.pathname === "/api/builder/tests") {
        const body = await readJson(req, 1024 * 1024);
        const saved = await saveTestConfig(body.config, {
          expectedVersion: body.expectedVersion
        });
        return sendJson(
          res,
          body.expectedVersion === undefined ? 201 : 200,
          saved
        );
      }

      const builderTestMatch = url.pathname.match(/^\/api\/builder\/tests\/([a-z0-9][a-z0-9_-]{1,63})$/);
      if (req.method === "GET" && builderTestMatch) {
        return sendJson(res, 200, await loadTest(builderTestMatch[1]));
      }

      const builderDocumentsMatch = url.pathname.match(/^\/api\/builder\/tests\/([a-z0-9][a-z0-9_-]{1,63})\/documents$/);
      if (req.method === "POST" && builderDocumentsMatch) {
        const body = await readJson(req, 14 * 1024 * 1024);
        const document = await saveTestDocument(
          builderDocumentsMatch[1],
          body.fileName,
          body.contentBase64
        );
        return sendJson(res, 201, document);
      }

      if (req.method === "POST" && url.pathname === "/api/builder/analyze") {
        const body = await readJson(req, 2000);
        if (typeof body.executionId !== "string" ||
            !/^[0-9a-f-]{36}$/i.test(body.executionId)) {
          return sendJson(res, 400, { erro: "executionId inválido" });
        }
        return sendJson(res, 200, await analyzeExecutionFailure(body.executionId));
      }

      if (req.method === "GET" && url.pathname === "/api/executions") {
        const limit = Number(url.searchParams.get("limit") || 50);
        const filters = {
          testId: url.searchParams.get("testId") || undefined,
          status: url.searchParams.get("status") || undefined,
          limit
        };
        if (!Number.isInteger(limit) || limit < 1 || limit > 200) {
          return sendJson(res, 400, { erro: "limit deve ser um inteiro entre 1 e 200" });
        }
        return sendJson(res, 200, await queryExecutions(filters));
      }

      if (req.method === "GET" && url.pathname === "/api/compare") {
        const leftId = url.searchParams.get("left");
        const rightId = url.searchParams.get("right");
        if (!leftId || !rightId) {
          return sendJson(res, 400, { erro: "Informe left e right" });
        }
        if (!/^[0-9a-f-]{36}$/i.test(leftId) ||
            !/^[0-9a-f-]{36}$/i.test(rightId)) {
          return sendJson(res, 400, { erro: "executionId inválido" });
        }
        const [left, right] = await Promise.all([
          queryResult(leftId),
          queryResult(rightId)
        ]);
        if (left.testId !== right.testId) {
          return sendJson(res, 400, { erro: "Só é possível comparar execuções do mesmo teste" });
        }
        const leftStages = new Map(left.stages.map(stage => [stage.id, stage]));
        const differences = right.stages.map(stage => {
          const previous = leftStages.get(stage.id);
          return {
            stageId: stage.id,
            previousStatus: previous?.status ?? "missing",
            currentStatus: stage.status,
            previousDuration: previous?.duration ?? null,
            currentDuration: stage.duration
          };
        }).filter(item =>
          item.previousStatus !== item.currentStatus ||
          item.previousDuration !== item.currentDuration
        );
        return sendJson(res, 200, {
          testId: left.testId,
          leftExecutionId: left.executionId,
          rightExecutionId: right.executionId,
          statusChanged: left.status !== right.status,
          durationDelta: right.duration - left.duration,
          differences
        });
      }

      const startMatch = url.pathname.match(/^\/api\/tests\/([a-z0-9][a-z0-9_-]{1,63})\/execute$/);
      if (req.method === "POST" && startMatch) {
        await readJson(req);
        const execution = await startExecution(startMatch[1]);
        return sendJson(res, 202, execution);
      }

      const reportMatch = url.pathname.match(/^\/api\/executions\/([0-9a-f-]{36})\/report\.(json|html)$/i);
      if (req.method === "GET" && reportMatch) {
        const execution = await queryResult(reportMatch[1]);
        if (reportMatch[2] === "json") {
          return sendJson(res, 200, execution);
        }
        const rows = execution.stages.map(stage =>
          `<tr><td>${escapeHtml(stage.id)}</td><td>${escapeHtml(stage.description)}</td><td>${escapeHtml(stage.status)}</td><td>${escapeHtml(stage.duration ?? "")}</td><td>${escapeHtml(stage.error ?? "")}</td></tr>`
        ).join("");
        const evidence = (execution.evidence?.screenshots ?? []).map(filename =>
          `<li><a href="/api/executions/${encodeURIComponent(execution.executionId)}/evidence/${encodeURIComponent(filename)}">${escapeHtml(filename)}</a></li>`
        ).join("");
        const trace = execution.evidence?.trace
          ? `<li><a href="/api/executions/${encodeURIComponent(execution.executionId)}/evidence/${encodeURIComponent(execution.evidence.trace)}">Playwright trace</a></li>`
          : "";
        const html = `<!doctype html><html lang="pt-BR"><meta charset="utf-8"><title>Relatório ${escapeHtml(execution.executionId)}</title><body><h1>${escapeHtml(execution.testName)}</h1><p>ID: ${escapeHtml(execution.executionId)} | Site: ${escapeHtml(execution.site)}</p><p>Status: ${escapeHtml(execution.status)} | Início: ${escapeHtml(execution.startedAt)} | Duração: ${escapeHtml(execution.duration)} ms</p><table><thead><tr><th>ID</th><th>Etapa</th><th>Status</th><th>Duração (ms)</th><th>Erro</th></tr></thead><tbody>${rows}</tbody></table><h2>Dados extraídos</h2><pre>${escapeHtml(JSON.stringify(execution.extracted, null, 2))}</pre><h2>Erros</h2><pre>${escapeHtml(JSON.stringify(execution.errors, null, 2))}</pre><h2>Evidências</h2><ul>${evidence}${trace}</ul></body></html>`;
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        return res.end(html);
      }

      const evidenceMatch = url.pathname.match(/^\/api\/executions\/([0-9a-f-]{36})\/evidence\/([^/]+)$/i);
      if (req.method === "GET" && evidenceMatch) {
        const filename = decodeURIComponent(evidenceMatch[2]);
        const filepath = await evidencePath(evidenceMatch[1], filename);
        const content = await fs.readFile(filepath);
        const contentType = filename.endsWith(".png") ? "image/png" : "application/zip";
        res.writeHead(200, {
          "Content-Type": contentType,
          "Content-Length": content.length,
          "Cache-Control": "private, max-age=60"
        });
        return res.end(content);
      }

      const runMatch = url.pathname.match(/^\/api\/executions\/([0-9a-f-]{36})$/i);
      if (req.method === "DELETE" && runMatch) {
        return sendJson(res, 202, cancelExecution(runMatch[1]));
      }

      if (req.method === "GET" && runMatch) {
        return sendJson(res, 200, await queryExecution(runMatch[1]));
      }

      return sendJson(res, 404, { erro: "Rota não encontrada" });
    } catch (error) {
      const status = error.statusCode ??
        (error.name === "ZodError" ? 400 : error.code === "ENOENT" ? 404 : 500);
      return sendJson(res, status, {
        erro: error.message,
        ...(formatIssues(error) ? { issues: formatIssues(error) } : {})
      });
    }
  });
}

const isMain = process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMain) {
  createDashboardServer().listen(PORT, "127.0.0.1", () => {
    console.log(`Dashboard disponível em http://127.0.0.1:${PORT}`);
  });
}
