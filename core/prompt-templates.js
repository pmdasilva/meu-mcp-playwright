import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PROMPTS_DIR = path.join(ROOT, "prompts");
const TEMPLATES_FILE = path.join(PROMPTS_DIR, "templates.json");

export const BUILTIN_PROMPT_TEMPLATES = [
  {
    id: "page-load",
    name: "Carregamento de página",
    description: "Confere o carregamento básico e a presença de conteúdo.",
    prompt: "Acesse [URL], confirme que a página carregou e capture um screenshot."
  },
  {
    id: "news-query",
    name: "Consulta de notícias",
    description: "Valida uma página de notícias e extrai manchetes.",
    prompt: "Acesse [URL], aguarde as manchetes, valide o título da página e extraia os títulos e links das notícias."
  },
  {
    id: "keyword-search",
    name: "Pesquisa por palavra-chave",
    description: "Localiza o campo de pesquisa e procura um termo.",
    prompt: "Acesse [URL], identifique o campo de pesquisa, pesquise [TERMO] e valide os resultados."
  },
  {
    id: "form-fill",
    name: "Preenchimento de formulário",
    description: "Preenche campos de formulário com dados de teste.",
    prompt: "Acesse [URL], preencha o formulário com dados de teste e envie-o. Não use credenciais reais."
  },
  {
    id: "required-fields",
    name: "Campos obrigatórios",
    description: "Confere validações de campos obrigatórios.",
    prompt: "Acesse [URL], envie o formulário vazio e valide as mensagens dos campos obrigatórios."
  },
  {
    id: "navigation",
    name: "Validação de navegação",
    description: "Confere a navegação entre páginas autorizadas.",
    prompt: "Acesse [URL], navegue pelo link [LINK] e valide a URL e o conteúdo da página de destino."
  },
  {
    id: "data-extraction",
    name: "Extração de dados",
    description: "Extrai informações visíveis de uma página.",
    prompt: "Acesse [URL] e extraia os valores visíveis de [SELETOR] para revisão."
  },
  {
    id: "link-check",
    name: "Verificação de links",
    description: "Lista links encontrados na página para validação.",
    prompt: "Acesse [URL], extraia os links visíveis da página e valide os destinos autorizados."
  }
];

async function readCustomTemplates() {
  try {
    const raw = await fs.readFile(TEMPLATES_FILE, "utf8");
    const templates = JSON.parse(raw);
    if (!Array.isArray(templates)) {
      throw new Error("O arquivo de templates precisa conter uma lista");
    }
    return templates;
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw error;
  }
}

async function writeCustomTemplates(templates) {
  await fs.mkdir(PROMPTS_DIR, { recursive: true });
  const temporary = path.join(PROMPTS_DIR, `templates-${randomUUID()}.tmp`);
  try {
    await fs.writeFile(temporary, JSON.stringify(templates, null, 2), "utf8");
    await fs.rename(temporary, TEMPLATES_FILE);
  } catch (error) {
    await fs.rm(temporary, { force: true });
    throw error;
  }
}

function validateTemplate(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new Error("Template inválido");
  }
  const template = {
    id: String(input.id ?? "").trim(),
    name: String(input.name ?? "").trim(),
    description: String(input.description ?? "").trim(),
    prompt: String(input.prompt ?? "").trim(),
    favorite: input.favorite === true
  };
  if (!/^[a-z0-9][a-z0-9_-]{1,63}$/.test(template.id)) {
    throw new Error("O id do template deve conter letras minúsculas, números, - ou _");
  }
  if (!template.name || template.name.length > 120) {
    throw new Error("O nome do template é obrigatório e deve ter até 120 caracteres");
  }
  if (!template.description || template.description.length > 500) {
    throw new Error("A descrição do template é obrigatória e deve ter até 500 caracteres");
  }
  if (!template.prompt || template.prompt.length > 4000) {
    throw new Error("O prompt é obrigatório e deve ter até 4000 caracteres");
  }
  return template;
}

export async function listPromptTemplates() {
  const custom = await readCustomTemplates();
  return [
    ...BUILTIN_PROMPT_TEMPLATES.map(template => ({
      ...template,
      builtIn: true,
      favorite: false
    })),
    ...custom.map(template => ({ ...validateTemplate(template), builtIn: false }))
  ];
}

export async function savePromptTemplate(input) {
  const template = validateTemplate(input);
  if (BUILTIN_PROMPT_TEMPLATES.some(item => item.id === template.id)) {
    throw Object.assign(new Error("Não é permitido sobrescrever um template padrão"), {
      statusCode: 409
    });
  }
  const templates = await readCustomTemplates();
  const index = templates.findIndex(item => item.id === template.id);
  if (index >= 0) templates[index] = template;
  else templates.push(template);
  await writeCustomTemplates(templates);
  return { ...template, builtIn: false };
}

export async function deletePromptTemplate(templateId) {
  if (BUILTIN_PROMPT_TEMPLATES.some(item => item.id === templateId)) {
    throw Object.assign(new Error("Não é permitido excluir um template padrão"), {
      statusCode: 409
    });
  }
  const templates = await readCustomTemplates();
  const remaining = templates.filter(template => template.id !== templateId);
  if (remaining.length === templates.length) {
    throw Object.assign(new Error("Template não encontrado"), { statusCode: 404 });
  }
  await writeCustomTemplates(remaining);
  return { deleted: true, id: templateId };
}
