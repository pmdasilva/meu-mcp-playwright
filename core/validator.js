import { z } from "zod/v4";
import {
  hostMatchesAllowlist,
  isPrivateAddress,
  redact
} from "./security.js";
import { isIP } from "node:net";

const actionBase = {
  id: z.string().min(1).max(80),
  description: z.string().max(300).optional(),
  timeout: z.number().int().positive().max(120000).optional()
};

const selectorAction = {
  ...actionBase,
  selector: z.string().min(1).max(1000)
};

const actionSchema = z.discriminatedUnion("type", [
  z.object({ ...actionBase, type: z.literal("navigate"), url: z.string().url().optional() }).strict(),
  z.object({ ...selectorAction, type: z.literal("click") }).strict(),
  z.object({ ...selectorAction, type: z.literal("fill"), value: z.string().max(10000) }).strict(),
  z.object({ ...selectorAction, type: z.literal("wait"), state: z.enum(["attached", "visible", "hidden"]).optional() }).strict(),
  z.object({ ...selectorAction, type: z.literal("extract"), field: z.string().min(1).max(80), attribute: z.string().max(80).optional() }).strict(),
  z.object({ ...selectorAction, type: z.literal("assertText"), expected: z.string().max(2000) }).strict(),
  z.object({ ...selectorAction, type: z.literal("assertVisible") }).strict(),
  z.object({ ...actionBase, type: z.literal("assertURL"), expected: z.string().url() }).strict(),
  z.object({ ...actionBase, type: z.literal("screenshot"), name: z.string().regex(/^[A-Za-z0-9_-]+$/).optional() }).strict(),
  z.object({ ...selectorAction, type: z.literal("select"), value: z.string().max(1000) }).strict(),
  z.object({
    ...selectorAction,
    type: z.literal("upload"),
    files: z.array(z.string().regex(/^[0-9a-f]{8}-[a-z0-9_-]{1,64}\.(?:pdf|md|txt)$/))
      .min(1)
      .max(10)
  }).strict()
]);

const testSchema = z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9_-]{1,63}$/),
  name: z.string().min(1).max(120),
  description: z.string().min(1).max(1000),
  version: z.number().int().positive().default(1),
  createdAt: z.string().datetime().optional(),
  updatedAt: z.string().datetime().optional(),
  generator: z.enum(["ai", "template", "manual"]).default("manual"),
  templateId: z.string().regex(/^[a-z0-9][a-z0-9_-]{1,63}$/).optional(),
  site: z.string().url(),
  allowedDomains: z.array(z.string().min(1).max(253)).min(1).max(50),
  browser: z.object({
    headless: z.boolean().default(true),
    slowMo: z.number().int().min(0).max(5000).default(0),
    viewport: z.object({
      width: z.number().int().min(320).max(3840).default(1366),
      height: z.number().int().min(240).max(2160).default(768)
    }).strict().default({ width: 1366, height: 768 })
  }).strict().default({}),
  timeout: z.number().int().positive().max(300000).default(30000),
  maxDuration: z.number().int().positive().max(600000).default(300000),
  actions: z.array(actionSchema).min(1).max(100),
  evidence: z.object({
    screenshot: z.boolean().default(true),
    trace: z.boolean().default(true),
    maskedSelectors: z.array(z.string().min(1).max(1000)).default([])
  }).strict().default({})
}).strict();

function isSafeDomain(domain) {
  if (domain.includes("*") || domain.includes("/") || domain.includes(":")) {
    return false;
  }

  const normalized = domain.toLowerCase().replace(/\.$/, "");
  const ipVersion = isIP(normalized);
  if (ipVersion) return !isPrivateAddress(normalized);
  if (normalized === "localhost" || normalized.endsWith(".localhost")) return false;

  try {
    const parsed = new URL(`https://${normalized}`);
    return parsed.hostname === normalized && normalized.includes(".");
  } catch {
    return false;
  }
}

function validateHttpsUrl(rawUrl, domains, actionId) {
  const target = new URL(rawUrl);
  if (target.protocol !== "https:" || target.username || target.password || target.port) {
    throw new Error(`URL HTTPS inválida ou insegura${actionId ? ` na ação ${actionId}` : ""}`);
  }
  if (!hostMatchesAllowlist(target.hostname, domains)) {
    throw new Error(actionId
      ? `URL não autorizada na ação ${actionId}`
      : "O domínio da URL site não está em allowedDomains");
  }
}

export function validateTestConfig(input) {
  const config = testSchema.parse(input);
  const actionIds = config.actions.map(action => action.id);
  if (new Set(actionIds).size !== actionIds.length) {
    throw new Error("Cada ação precisa ter um id único");
  }
  const domains = config.allowedDomains.map(domain =>
    domain.toLowerCase().replace(/\.$/, "")
  );

  if (domains.some(domain => !isSafeDomain(domain))) {
    throw new Error("A lista allowedDomains contém um domínio inválido ou local");
  }

  validateHttpsUrl(config.site, domains);

  for (const action of config.actions) {
    if (action.type === "upload" &&
        new Set(action.files).size !== action.files.length) {
      throw new Error(`A ação ${action.id} contém documentos duplicados`);
    }

    if (action.type === "navigate" && action.url) {
      validateHttpsUrl(action.url, domains, action.id);
    }

    if (action.type === "assertURL") {
      validateHttpsUrl(action.expected, domains, action.id);
    }

    if (action.type === "fill" &&
        /(password|passwd|secret|token|credential)/i.test(action.selector) &&
        !/^\$\{[A-Z_][A-Z0-9_]*\}$/.test(action.value)) {
      throw new Error(
        `A ação ${action.id} deve usar uma variável de ambiente para preencher um campo sensível`
      );
    }
  }

  return config;
}

export function summarizeTest(config) {
  const site = new URL(config.site);
  return {
    id: config.id,
    name: redact(config.name),
    description: redact(config.description),
    site: `${site.origin}${site.pathname}`,
    actionCount: config.actions.length,
    version: config.version
  };
}
