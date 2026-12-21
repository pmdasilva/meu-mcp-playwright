import { McpServer } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import * as z from "zod/v4";
import {
  getAvailableTests,
  cancelExecution,
  queryExecution,
  queryExecutions,
  queryResult,
  startExecution
} from "./core/service.js";
import { saveTestConfig } from "./core/repository.js";
import { validateTestConfig } from "./core/validator.js";
import { generateTestDraft, getBuilderProviderStatus } from "./core/test-builder.js";
import { listPromptTemplates } from "./core/prompt-templates.js";
import { analyzeExecutionFailure } from "./core/failure-analysis.js";
import { inspectSelector } from "./core/selector-assistant.js";

const server = new McpServer({
  name: "playwright-mcp-framework",
  version: "1.0.0"
});

function textResult(value, isError = false) {
  return {
    isError,
    content: [{ type: "text", text: JSON.stringify(value, null, 2) }]
  };
}

function formatMcpError(error) {
  return {
    erro: error.message,
    ...(Array.isArray(error.issues) ? {
      issues: error.issues.map(issue => ({
        path: issue.path.join("."),
        message: issue.message
      }))
    } : {})
  };
}

server.registerTool(
  "gerar_roteiro_teste",
  {
    description: "Gera uma proposta revisável; nunca inicia uma execução.",
    inputSchema: z.object({
      testId: z.string().regex(/^[a-z0-9][a-z0-9_-]{1,63}$/).optional(),
      name: z.string().min(1).max(120),
      site: z.string().url(),
      objective: z.string().min(1).max(1000),
      prompt: z.string().min(1).max(6000),
      templateId: z.string().regex(/^[a-z0-9][a-z0-9_-]{1,63}$/).optional(),
      browser: z.enum(["chromium"]).default("chromium"),
      visualMode: z.boolean().default(false),
      timeout: z.number().int().min(1000).max(300000).default(30000),
      screenshot: z.boolean().default(true),
      trace: z.boolean().default(true)
    })
  },
  async input => {
    try {
      return textResult(await generateTestDraft(input));
    } catch (error) {
      return textResult(formatMcpError(error), true);
    }
  }
);

server.registerTool(
  "validar_roteiro_teste",
  {
    description: "Valida um roteiro JSON sem salvá-lo ou executá-lo.",
    inputSchema: z.object({
      config: z.record(z.string(), z.unknown())
    })
  },
  async ({ config }) => {
    try {
      return textResult({ valid: true, config: validateTestConfig(config) });
    } catch (error) {
      return textResult({ valid: false, ...formatMcpError(error) }, true);
    }
  }
);

server.registerTool(
  "salvar_roteiro_teste",
  {
    description: "Salva um roteiro válido. Use expectedVersion ao atualizar um existente.",
    inputSchema: z.object({
      config: z.record(z.string(), z.unknown()),
      expectedVersion: z.number().int().positive().optional()
    })
  },
  async ({ config, expectedVersion }) => {
    try {
      return textResult(await saveTestConfig(config, { expectedVersion }));
    } catch (error) {
      return textResult(formatMcpError(error), true);
    }
  }
);

server.registerTool(
  "listar_roteiros_teste",
  {
    description: "Lista roteiros JSON válidos disponíveis para revisão e execução.",
    inputSchema: z.object({})
  },
  async () => {
    try {
      return textResult(await getAvailableTests());
    } catch (error) {
      return textResult(formatMcpError(error), true);
    }
  }
);

server.registerTool(
  "listar_templates_prompt",
  {
    description: "Lista templates reutilizáveis de instruções; templates não executam ações.",
    inputSchema: z.object({})
  },
  async () => {
    try {
      return textResult(await listPromptTemplates());
    } catch (error) {
      return textResult(formatMcpError(error), true);
    }
  }
);

server.registerTool(
  "status_configuracao_ia",
  {
    description: "Informa se um provedor de IA está configurado sem revelar credenciais.",
    inputSchema: z.object({})
  },
  async () => textResult(getBuilderProviderStatus())
);

server.registerTool(
  "executar_roteiro_teste",
  {
    description: "Executa um roteiro cadastrado somente após solicitação explícita.",
    inputSchema: z.object({ testId: z.string().min(2).max(64) })
  },
  async ({ testId }) => {
    try {
      return textResult(await startExecution(testId));
    } catch (error) {
      return textResult(formatMcpError(error), true);
    }
  }
);

server.registerTool(
  "analisar_falha_execucao",
  {
    description: "Analisa fatos de uma execução com falha; não altera nem reexecuta o roteiro.",
    inputSchema: z.object({ executionId: z.string().uuid() })
  },
  async ({ executionId }) => {
    try {
      return textResult(await analyzeExecutionFailure(executionId));
    } catch (error) {
      return textResult(formatMcpError(error), true);
    }
  }
);

server.registerTool(
  "testar_seletor_roteiro",
  {
    description: "Abre o site autorizado do roteiro e informa a contagem/sugestões de locator.",
    inputSchema: z.object({
      config: z.record(z.string(), z.unknown()),
      selector: z.string().min(1).max(1000)
    })
  },
  async ({ config, selector }) => {
    try {
      return textResult(await inspectSelector(config, selector));
    } catch (error) {
      return textResult(formatMcpError(error), true);
    }
  }
);

server.registerTool(
  "listar_testes",
  {
    description: "Lista os roteiros JSON cadastrados e autorizados.",
    inputSchema: z.object({})
  },
  async () => {
    try {
      return textResult(await getAvailableTests());
    } catch (error) {
      return textResult({ erro: error.message }, true);
    }
  }
);

server.registerTool(
  "executar_teste",
  {
    description: "Inicia um roteiro previamente cadastrado pelo seu ID.",
    inputSchema: z.object({ testId: z.string().min(2).max(64) })
  },
  async ({ testId }) => {
    try {
      return textResult(await startExecution(testId));
    } catch (error) {
      return textResult({ erro: error.message }, true);
    }
  }
);

server.registerTool(
  "consultar_execucao",
  {
    description: "Consulta o estado atual de uma execução.",
    inputSchema: z.object({ executionId: z.string().uuid() })
  },
  async ({ executionId }) => {
    try {
      return textResult(await queryExecution(executionId));
    } catch (error) {
      return textResult({ erro: error.message }, true);
    }
  }
);

server.registerTool(
  "obter_resultado",
  {
    description: "Obtém o resultado final de uma execução concluída.",
    inputSchema: z.object({ executionId: z.string().uuid() })
  },
  async ({ executionId }) => {
    try {
      return textResult(await queryResult(executionId));
    } catch (error) {
      return textResult({ erro: error.message }, true);
    }
  }
);

server.registerTool(
  "cancelar_execucao",
  {
    description: "Solicita a interrupção de uma execução ativa.",
    inputSchema: z.object({ executionId: z.string().uuid() })
  },
  async ({ executionId }) => {
    try {
      return textResult(cancelExecution(executionId));
    } catch (error) {
      return textResult({ erro: error.message }, true);
    }
  }
);

server.registerTool(
  "listar_execucoes",
  {
    description: "Lista execuções recentes, com filtros opcionais.",
    inputSchema: z.object({
      testId: z.string().min(2).max(64).optional(),
      status: z.enum(["queued", "running", "success", "failed", "cancelled"]).optional(),
      limit: z.number().int().min(1).max(200).default(50)
    })
  },
  async filters => {
    try {
      return textResult(await queryExecutions(filters));
    } catch (error) {
      return textResult({ erro: error.message }, true);
    }
  }
);

async function executarConsultaNoticias({ limite, termo }) {
  const { executionId } = await startExecution("noticias");
  let resultado;

  for (let tentativa = 0; tentativa < 600; tentativa += 1) {
    resultado = await queryExecution(executionId);
    if (resultado.status !== "queued" && resultado.status !== "running") break;
    await new Promise(resolve => setTimeout(resolve, 100));
  }

  if (!resultado || resultado.status === "queued" || resultado.status === "running") {
    throw new Error(`Tempo limite aguardando execução ${executionId}`);
  }

  const titulos = resultado.extracted.titulos ?? [];
  const links = resultado.extracted.links ?? [];
  const noticias = titulos
    .map((titulo, index) => ({ titulo, link: links[index] ?? null }))
    .filter(noticia => !termo || noticia.titulo.toLowerCase().includes(termo.toLowerCase()))
    .slice(0, limite ?? 10);

  return { ...resultado, noticias };
}

server.registerTool(
  "listar_noticias",
  {
    description: "Compatibilidade: executa o roteiro cadastrado de notícias.",
    inputSchema: z.object({
      limite: z.number().int().min(1).max(30).default(10)
    })
  },
  async ({ limite }) => {
    try {
      return textResult(await executarConsultaNoticias({ limite }));
    } catch (error) {
      return textResult({ erro: error.message }, true);
    }
  }
);

server.registerTool(
  "buscar_noticias",
  {
    description: "Compatibilidade: filtra notícias do roteiro cadastrado por termo.",
    inputSchema: z.object({ termo: z.string().min(1).max(200) })
  },
  async ({ termo }) => {
    try {
      return textResult(await executarConsultaNoticias({ termo }));
    } catch (error) {
      return textResult({ erro: error.message }, true);
    }
  }
);

void serveStdio(() => server);
console.error("Playwright MCP Framework iniciado.");
