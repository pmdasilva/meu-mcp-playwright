import { assertAllowedUrl, redact } from "./security.js";
import { createLocator } from "./locators.js";
import { resolveTestDocumentPath } from "./test-documents.js";
import path from "node:path";

function resolveConfiguredValue(value) {
  const reference = value.match(/^\$\{([A-Z_][A-Z0-9_]*)\}$/);
  if (!reference) return value;

  const secret = process.env[reference[1]];
  if (secret === undefined) {
    throw new Error(`Variável de ambiente não configurada: ${reference[1]}`);
  }
  return secret;
}

export async function executeAction({ action, page, config, evidenceDir }) {
  const timeout = action.timeout ?? config.timeout;
  const selector = "selector" in action ? action.selector : null;
  const locator = selector ? createLocator(page, selector).first() : null;

  switch (action.type) {
    case "navigate": {
      const url = action.url ?? config.site;
      await assertAllowedUrl(url, config.allowedDomains);
      const response = await page.goto(url, {
        waitUntil: "domcontentloaded",
        timeout
      });
      return { statusCode: response?.status() ?? null, url: page.url() };
    }
    case "click":
      await locator.click({ timeout });
      return { clicked: true };
    case "fill":
      await locator.fill(resolveConfiguredValue(action.value), { timeout });
      return { filled: true };
    case "upload": {
      const files = await Promise.all(action.files.map(filename =>
        resolveTestDocumentPath(config.id, filename)
      ));
      await locator.setInputFiles(files);
      return { uploaded: files.length };
    }
    case "wait":
      await locator.waitFor({
        state: action.state ?? "visible",
        timeout
      });
      return { visible: await locator.isVisible() };
    case "extract": {
      const values = await createLocator(page, action.selector).evaluateAll(
        (elements, attribute) => elements.slice(0, 100).map(element =>
          attribute ? element.getAttribute(attribute) : element.innerText
        ),
        action.attribute ?? null
      );
      const normalized = action.attribute === "href"
        ? values.map(value => {
          if (!value) return value;
          try {
            return new URL(value, page.url()).href;
          } catch {
            return value;
          }
        })
        : values;
      return { [action.field]: redact(normalized) };
    }
    case "assertText": {
      await createLocator(page, action.selector)
        .filter({ hasText: action.expected })
        .first()
        .waitFor({ state: "attached", timeout });
      return { matched: true };
    }
    case "assertVisible":
      await locator.waitFor({ state: "visible", timeout });
      return { visible: true };
    case "assertURL": {
      const current = new URL(page.url());
      const expected = new URL(action.expected);
      if (current.href !== expected.href) {
        throw new Error(`A URL atual não corresponde ao esperado (${action.id})`);
      }
      return { matched: true, url: current.origin + current.pathname };
    }
    case "screenshot": {
      if (!config.evidence.screenshot) {
        throw new Error("Capturas de tela desabilitadas pela política de evidências");
      }
      const filename = `${action.name ?? action.id}.png`;
      const mask = config.evidence.maskedSelectors.map(
        value => createLocator(page, value)
      );
      await page.screenshot({
        path: path.join(evidenceDir, filename),
        fullPage: true,
        mask
      });
      return { evidence: filename };
    }
    case "select":
      return { selected: await locator.selectOption(action.value, { timeout }) };
    default:
      throw new Error(`Ação não suportada: ${action.type}`);
  }
}
