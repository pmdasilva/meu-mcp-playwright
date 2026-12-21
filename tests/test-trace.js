import { chromium } from "playwright";
import dotenv from "dotenv/config";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SITE = process.env.SITE;
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const EVIDENCIAS = path.join(ROOT, "evidencias");

async function executarTeste() {

  const browser = await chromium.launch({
    headless: false,
    slowMo: 800
  });

  const context = await browser.newContext({
    viewport: {
      width: 1366,
      height: 768
    }
  });

  // Iniciar gravação
  await context.tracing.start({
    screenshots: true,
    snapshots: true,
    sources: true
  });

  try {
    const page = await context.newPage();

    console.log("1. Abrindo site...");

    await page.goto(SITE, {
      waitUntil: "domcontentloaded"
    });

    console.log("2. Site carregado!");

    const titulo = await page.title();

    console.log("3. Título:", titulo);

    await page.locator(".titleline > a")
      .first()
      .waitFor({
        state: "visible",
        timeout: 10000
      });

    console.log("4. Elemento encontrado!");

    await page.screenshot({
      path: path.join(EVIDENCIAS, "evidencia-teste.png")
    });

    console.log("5. Screenshot capturado!");

  } finally {

    // Salvar trace mesmo se ocorrer erro
    await context.tracing.stop({
      path: path.join(EVIDENCIAS, "trace-teste.zip")
    });

    console.log("6. Trace salvo!");

    await context.close();

    await browser.close();
  }
}

executarTeste().catch(error => {
  console.error(error);
  process.exitCode = 1;
});