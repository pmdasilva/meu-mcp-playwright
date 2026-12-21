import { redact } from "./security.js";

const DEFAULT_BASE_URL = "https://api.openai.com/v1";
const REQUEST_TIMEOUT_MS = 45000;

export function getAIProviderStatus() {
  const provider = process.env.AI_PROVIDER?.trim() || "openai-compatible";
  const apiKey = process.env.AI_API_KEY?.trim();
  const model = process.env.AI_MODEL?.trim();
  const configuredBaseUrl = process.env.AI_BASE_URL?.trim();
  const baseUrl = configuredBaseUrl ||
    (apiKey ? DEFAULT_BASE_URL : "");
  const customBaseUrl = Boolean(configuredBaseUrl && configuredBaseUrl !== DEFAULT_BASE_URL);
  const hasPartialConfiguration = Boolean(apiKey || model || customBaseUrl);
  if (provider === "none" || provider === "off") {
    return { configured: false, provider: null, model: null, baseUrl: null };
  }
  if (provider !== "openai-compatible") {
    return {
      configured: false,
      provider,
      model: null,
      baseUrl: null,
      configurationError: `Provedor de IA não suportado: ${provider}`
    };
  }

  const configured = Boolean(model) && Boolean(baseUrl) &&
    (Boolean(apiKey) || customBaseUrl);
  if (!configured && hasPartialConfiguration) {
    return {
      configured: false,
      provider,
      model: null,
      baseUrl: null,
      configurationError: "Configure AI_MODEL e uma chave ou um endpoint local/customizado."
    };
  }
  if (configured) {
    try {
      const endpoint = new URL(
        "chat/completions",
        `${baseUrl.replace(/\/+$/, "")}/`
      );
      const allowLocalHttp = endpoint.protocol === "http:" &&
        ["localhost", "127.0.0.1", "::1"].includes(endpoint.hostname);
      if ((endpoint.protocol !== "https:" && !allowLocalHttp) ||
          endpoint.username || endpoint.password) {
        return {
          configured: false,
          provider,
          model: null,
          baseUrl: null,
          configurationError: "Use um endpoint HTTPS ou HTTP local sem credenciais na URL."
        };
      }
    } catch {
      return {
        configured: false,
        provider,
        model: null,
        baseUrl: null,
        configurationError: "AI_BASE_URL deve ser uma URL válida."
      };
    }
  }

  return {
    configured,
    provider: configured ? provider : null,
    model: configured ? model : null,
    baseUrl: configured ? baseUrl : null,
    configurationError: null
  };
}

export async function requestAIJson({ systemPrompt, userPrompt }) {
  const status = getAIProviderStatus();
  if (status.configurationError) {
    throw Object.assign(new Error(status.configurationError), { statusCode: 503 });
  }
  if (!status.configured) return null;

  const endpoint = new URL(
    "chat/completions",
    `${status.baseUrl.replace(/\/+$/, "")}/`
  );
  const allowLocalHttp = endpoint.protocol === "http:" &&
    ["localhost", "127.0.0.1", "::1"].includes(endpoint.hostname);
  if (endpoint.protocol !== "https:" && !allowLocalHttp) {
    throw new Error("O endpoint do provedor de IA deve usar HTTPS");
  }
  if (endpoint.username || endpoint.password) {
    throw new Error("O endpoint de IA não pode conter credenciais na URL");
  }

  const headers = { "Content-Type": "application/json" };
  const apiKey = process.env.AI_API_KEY?.trim();
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

  let response;
  try {
    response = await fetch(endpoint, {
      method: "POST",
      headers,
      redirect: "error",
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      body: JSON.stringify({
        model: status.model,
        temperature: 0.1,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: userPrompt }
        ]
      })
    });
  } catch (error) {
    throw Object.assign(
      new Error(`Não foi possível consultar o provedor de IA: ${redact(error.message)}`),
      { statusCode: 502 }
    );
  }

  if (!response.ok) {
    const body = redact((await response.text()).slice(0, 1000));
    throw Object.assign(
      new Error(`O provedor de IA retornou HTTP ${response.status}: ${body}`),
      { statusCode: 502 }
    );
  }

  const payload = await response.json();
  const content = payload.choices?.[0]?.message?.content;
  if (typeof content !== "string") {
    throw Object.assign(new Error("O provedor de IA não retornou conteúdo JSON"), {
      statusCode: 502
    });
  }
  try {
    return JSON.parse(content);
  } catch {
    throw Object.assign(new Error("A resposta do provedor de IA não é um JSON válido"), {
      statusCode: 502
    });
  }
}
