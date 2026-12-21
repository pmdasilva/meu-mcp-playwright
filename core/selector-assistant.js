import { randomUUID } from "node:crypto";
import { chromium } from "playwright";
import { assertAllowedUrl } from "./security.js";
import { validateTestConfig } from "./validator.js";
import { acquireExecutionSlot, releaseExecutionSlot } from "./locks.js";
import { maxConcurrentExecutions } from "./service.js";
import { createLocator } from "./locators.js";

function quoteCssAttribute(value) {
  return String(value).replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

function suggestLocators(elements) {
  const suggestions = [];
  for (const element of elements) {
    if (element.role) {
      suggestions.push(element.label
        ? `role=${element.role}[name="${quoteCssAttribute(element.label)}"]`
        : `role=${element.role}`);
    }
    if (element.label) suggestions.push(`label=${element.label}`);
    if (element.placeholder) suggestions.push(`placeholder=${element.placeholder}`);
    if (element.testId) suggestions.push(`testid=${element.testId}`);
    if (element.id) {
      suggestions.push(/^[A-Za-z_][A-Za-z0-9_-]*$/.test(element.id)
        ? `#${element.id}`
        : `[id="${quoteCssAttribute(element.id)}"]`);
    }
    if (element.name) suggestions.push(`${element.tag}[name="${quoteCssAttribute(element.name)}"]`);
  }
  return [...new Set(suggestions)].slice(0, 10);
}

export async function inspectSelector(inputConfig, rawSelector) {
  const config = validateTestConfig(inputConfig);
  if (typeof rawSelector !== "string" || !rawSelector.trim() || rawSelector.length > 1000) {
    throw Object.assign(new Error("Informe um seletor com até 1000 caracteres"), {
      statusCode: 400
    });
  }

  const slotId = randomUUID();
  const slotPath = await acquireExecutionSlot(slotId, maxConcurrentExecutions);
  let browser;
  try {
    browser = await chromium.launch({ headless: true });
    const context = await browser.newContext({
      viewport: config.browser.viewport,
      serviceWorkers: "block"
    });
    await context.route("**/*", async route => {
      const requestUrl = route.request().url();
      if (requestUrl.startsWith("data:") || requestUrl.startsWith("blob:")) {
        await route.continue();
        return;
      }
      try {
        await assertAllowedUrl(requestUrl, config.allowedDomains);
      } catch {
        await route.abort("blockedbyclient");
        return;
      }
      await route.continue();
    });
    await context.routeWebSocket("**/*", async socket => {
      await socket.close({ code: 1008, reason: "Inspection does not allow WebSockets" });
    });

    const page = await context.newPage();
    const timeout = Math.min(config.timeout, 20000);
    try {
      await page.goto(config.site, { waitUntil: "domcontentloaded", timeout });
    } catch (error) {
      throw Object.assign(new Error(`Não foi possível abrir o site autorizado: ${error.message}`), {
        statusCode: 502
      });
    }
    let locator;
    let count;
    try {
      locator = createLocator(page, rawSelector);
      count = await locator.count();
    } catch (error) {
      throw Object.assign(new Error(`Seletor inválido: ${error.message}`), {
        statusCode: 400
      });
    }
    const elements = count
      ? await locator.evaluateAll(items => items.slice(0, 5).map(element => {
        const tag = element.tagName.toLowerCase();
        const type = element.getAttribute("type")?.toLowerCase();
        const implicitRole = tag === "input"
          ? ({
            search: "searchbox",
            checkbox: "checkbox",
            radio: "radio",
            submit: "button",
            button: "button"
          }[type] ?? "textbox")
          : ({
            button: "button",
            a: element.hasAttribute("href") ? "link" : null,
            textarea: "textbox",
            select: "combobox",
            h1: "heading",
            h2: "heading",
            h3: "heading"
          }[tag] ?? null);
        return {
          tag,
          role: element.getAttribute("role") || implicitRole,
          testId: element.getAttribute("data-testid"),
          id: element.id || null,
          label: element.getAttribute("aria-label") ||
            element.labels?.[0]?.textContent?.trim() ||
            element.getAttribute("alt") ||
            element.getAttribute("title"),
          name: element.getAttribute("name"),
          placeholder: element.getAttribute("placeholder")
        };
      }))
      : [];
    await context.close();
    return {
      site: new URL(config.site).origin,
      selector: rawSelector.trim(),
      count,
      status: count === 0 ? "not_found" : count === 1 ? "unique" : "multiple",
      suggestions: suggestLocators(elements)
    };
  } finally {
    try {
      if (browser) await browser.close();
    } finally {
      await releaseExecutionSlot(slotPath, slotId);
    }
  }
}
