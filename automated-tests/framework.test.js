import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFile, mkdir, readFile, rm } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { chromium } from "playwright";
import {
  assertAllowedUrl,
  hostMatchesAllowlist,
  isPrivateAddress,
  redact,
  snapshotTestConfig
} from "../core/security.js";
import { generateTestDraft } from "../core/test-builder.js";
import { getAIProviderStatus } from "../core/ai-provider.js";
import {
  deletePromptTemplate,
  listPromptTemplates,
  savePromptTemplate
} from "../core/prompt-templates.js";
import { analyzeExecutionFailure } from "../core/failure-analysis.js";
import { createLocator } from "../core/locators.js";
import { executeAction } from "../core/actions.js";
import {
  resolveTestDocumentPath,
  saveTestDocument
} from "../core/test-documents.js";
import {
  evidencePath,
  getExecution,
  listTests,
  loadTest,
  saveTestConfig,
  RUNS_DIR,
  saveExecution,
  TESTS_DIR
} from "../core/repository.js";
import {
  acquireExecutionSlot,
  releaseExecutionSlot
} from "../core/locks.js";
import path from "node:path";
import { validateTestConfig } from "../core/validator.js";
import { createDashboardServer } from "../dashboard-server.js";

async function readScenario(name) {
  return JSON.parse(await readFile(new URL(`../tests/${name}.json`, import.meta.url), "utf8"));
}

function overrideEnvironment(values) {
  const previous = Object.fromEntries(
    Object.keys(values).map(key => [key, process.env[key]])
  );
  for (const [key, value] of Object.entries(values)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  return () => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  };
}

test("validates the news and example scenarios", async () => {
  const news = validateTestConfig(await readScenario("noticias"));
  const example = validateTestConfig(await readScenario("example"));

  assert.equal(news.id, "noticias");
  assert.equal(example.id, "example");
  assert.ok(news.actions.some(action => action.type === "extract"));
});

test("rejects unknown actions, URLs outside the allowlist and insecure sites", async () => {
  const config = await readScenario("example");

  assert.throws(() => validateTestConfig({
    ...config,
    actions: [{ id: "run", type: "evaluate", code: "process.exit()" }]
  }));
  assert.throws(() => validateTestConfig({
    ...config,
    actions: [{ id: "go", type: "navigate", url: "https://example.net/" }]
  }), /não autorizada/);
  assert.throws(() => validateTestConfig({
    ...config,
    site: "http://example.com/"
  }), /HTTPS/);
  assert.throws(() => validateTestConfig({
    ...config,
    site: "https://user:password@example.com/"
  }), /insegura/);
  assert.throws(() => validateTestConfig({
    ...config,
    allowedDomains: ["localhost"],
    site: "https://localhost/"
  }), /inválido ou local/);
});

test("rejects malformed or incomplete scenario JSON", async () => {
  const config = await readScenario("example");
  assert.throws(() => validateTestConfig({ ...config, actions: [] }));
  assert.throws(() => validateTestConfig({ ...config, timeout: -1 }));
  assert.throws(() => validateTestConfig({ ...config, unexpected: true }));
  assert.throws(() => validateTestConfig({
    ...config,
    actions: config.actions.map(action => ({ ...action, id: "duplicated" }))
  }), /id único/);
});

test("generates a local review draft without launching or persisting an execution", async () => {
  const restore = overrideEnvironment({
    AI_PROVIDER: "openai-compatible",
    AI_API_KEY: undefined,
    AI_MODEL: undefined,
    AI_BASE_URL: "https://api.openai.com/v1"
  });
  try {
    const result = await generateTestDraft({
      name: "Example com título",
      site: "https://example.com/",
      objective: "Validar o título principal e capturar uma evidência.",
      prompt: "Acesse example.com, valide o título principal e capture um screenshot.",
      templateId: "page-load",
      visualMode: false,
      timeout: 30000,
      screenshot: true,
      trace: true
    });

    assert.equal(result.generator, "template");
    assert.match(result.message, /não foi gerada por IA/);
    assert.ok(result.config.actions.some(action =>
      action.type === "assertVisible" && action.selector === "h1"
    ));
    assert.ok(result.config.actions.some(action => action.type === "screenshot"));
    assert.equal(result.config.version, 1);
    await assert.rejects(
      generateTestDraft({
        name: "Prompt inseguro",
        site: "https://example.com/",
        objective: "Teste",
        prompt: "Use senha: minhaSenha123",
        screenshot: true,
        trace: true
      }),
      /Remova senhas/
    );
  } finally {
    restore();
  }
});

test("uses a configured OpenAI-compatible provider through an injectable adapter", async () => {
  const restore = overrideEnvironment({
    AI_PROVIDER: "openai-compatible",
    AI_API_KEY: "mock-api-key",
    AI_MODEL: "mock-model",
    AI_BASE_URL: "https://mock-provider.invalid/v1"
  });

  const originalFetch = globalThis.fetch;
  let requestUrl;
  let requestOptions;
  globalThis.fetch = async (url, options) => {
    requestUrl = String(url);
    requestOptions = options;
    return new Response(JSON.stringify({
      choices: [{ message: { content: JSON.stringify({
        actions: [{ id: "abrir", type: "navigate" }]
      }) } }]
    }), { status: 200, headers: { "Content-Type": "application/json" } });
  };
  try {
    const result = await generateTestDraft({
      name: "Teste com IA",
      site: "https://example.com/",
      objective: "Validar a página",
      prompt: "Acesse o site e valide. Contato de teste: pessoa@example.com.",
      screenshot: true,
      trace: false
    });
    const requestBody = JSON.parse(requestOptions.body);

    assert.equal(result.generator, "ai");
    assert.equal(requestUrl, "https://mock-provider.invalid/v1/chat/completions");
    assert.equal(requestOptions.headers.Authorization, "Bearer mock-api-key");
    assert.match(requestBody.messages[1].content, /\[REDACTED-EMAIL\]/);
    assert.doesNotMatch(requestBody.messages[1].content, /pessoa@example\.com/);
  } finally {
    globalThis.fetch = originalFetch;
    restore();
  }
});

test("reports invalid AI provider configuration instead of falling back silently", async () => {
  const restore = overrideEnvironment({
    AI_PROVIDER: "unsupported-provider",
    AI_API_KEY: undefined,
    AI_MODEL: "test-model",
    AI_BASE_URL: undefined
  });
  try {
    assert.match(getAIProviderStatus().configurationError, /não suportado/);
    await assert.rejects(
      generateTestDraft({
        name: "Invalid provider",
        site: "https://example.com/",
        objective: "Validate a page",
        prompt: "Load example.com."
      }),
      error => error.statusCode === 503
    );
  } finally {
    restore();
  }
});

test("checks hostname allowlists and private network addresses", async () => {
  assert.equal(hostMatchesAllowlist("sub.example.com", ["example.com"]), true);
  assert.equal(hostMatchesAllowlist("example.net", ["example.com"]), false);
  assert.equal(isPrivateAddress("127.0.0.1"), true);
  assert.equal(isPrivateAddress("10.2.3.4"), true);
  assert.equal(isPrivateAddress("8.8.8.8"), false);
  assert.equal(isPrivateAddress("::1"), true);
  await assert.rejects(
    assertAllowedUrl("https://127.0.0.1/", ["127.0.0.1"]),
    /privado/
  );
  await assert.rejects(
    assertAllowedUrl("https://outside.invalid/", ["example.com"]),
    /não autorizado/
  );
});

test("redacts secrets and personal email addresses", () => {
  const output = redact({
    password: "example",
    message: "Contact person@example.com, bearer abcdefghijklmnopqrstuvwxyz0123456789"
  });
  assert.equal(output.password, "[REDACTED]");
  assert.match(output.message, /\[REDACTED-EMAIL\]/);
  assert.doesNotMatch(output.message, /person@example\.com/);
  assert.doesNotMatch(output.message, /abcdefghijklmnopqrstuvwxyz/);
  assert.equal(redact("https://example.com/?session=secret").includes("secret"), false);
  assert.equal(redact("https://example.com/?id=123").includes("id=123"), true);
  const snapshot = snapshotTestConfig({
    actions: [
      { type: "fill", selector: "#email", value: "private@example.com" },
      { type: "fill", selector: "#password", value: "${LOGIN_PASSWORD}" }
    ]
  });
  assert.equal(snapshot.actions[0].value, "[REDACTED]");
  assert.equal(snapshot.actions[1].value, "${LOGIN_PASSWORD}");
});

test("saves versioned test configurations and rejects stale updates", async () => {
  const id = `builder-${randomUUID().slice(0, 8)}`;
  const restore = overrideEnvironment({
    AI_PROVIDER: "openai-compatible",
    AI_API_KEY: undefined,
    AI_MODEL: undefined,
    AI_BASE_URL: "https://api.openai.com/v1"
  });
  const filename = path.join(TESTS_DIR, `${id}.json`);
  try {
    const draft = await generateTestDraft({
      testId: id,
      name: "Versioned test",
      site: "https://example.com/",
      objective: "Validate a page",
      prompt: "Load the page and validate its title.",
      screenshot: true,
      trace: true
    });
    const first = await saveTestConfig(draft.config);
    const second = await saveTestConfig(
      { ...first, description: "Updated objective" },
      { expectedVersion: first.version }
    );

    assert.equal(first.version, 1);
    assert.equal(second.version, 2);
    assert.equal((await loadTest(id)).version, 2);
    await assert.rejects(
      saveTestConfig(second, { expectedVersion: first.version }),
      error => error.statusCode === 409
    );
  } finally {
    restore();
    await rm(filename, { force: true });
  }
});

test("maintains user prompt templates separately from test scenarios", async () => {
  const id = `user-template-${randomUUID().slice(0, 8)}`;
  const saved = await savePromptTemplate({
    id,
    name: "Modelo temporário",
    description: "Teste da biblioteca",
    prompt: "Acesse [URL] e valide o conteúdo.",
    favorite: true
  });
  try {
    const templates = await listPromptTemplates();
    assert.ok(templates.some(template => template.id === "page-load" && template.builtIn));
    assert.ok(templates.some(template => template.id === saved.id && template.favorite));
  } finally {
    await deletePromptTemplate(id);
  }
});

test("supports role, label, placeholder and test-id locator suggestions", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    await page.setContent(`
      <button aria-label="Save changes">Save</button>
      <label>Email address<input name="email"></label>
      <input placeholder="Search pages">
      <div data-testid="result-card">Result</div>
    `);
    assert.equal(await createLocator(page, 'role=button[name="Save changes"]').count(), 1);
    assert.equal(await createLocator(page, "label=Email address").count(), 1);
    assert.equal(await createLocator(page, "placeholder=Search pages").count(), 1);
    assert.equal(await createLocator(page, "testid=result-card").count(), 1);
  } finally {
    await browser.close();
  }
});

test("uploads PDF, Markdown and text assets to the configured file input", async () => {
  const testId = `upload-${randomUUID().slice(0, 8)}`;
  const directory = path.join(TESTS_DIR, "uploads", testId);
  let browser;
  try {
    const markdown = await saveTestDocument(
      testId,
      "Requisitos.md",
      Buffer.from("# Requisitos").toString("base64")
    );
    const text = await saveTestDocument(
      testId,
      "dados de entrada.txt",
      Buffer.from("linha de teste").toString("base64")
    );
    const pdf = await saveTestDocument(
      testId,
      "contrato.pdf",
      Buffer.from("%PDF-1.7\nconteudo de teste").toString("base64")
    );
    const config = await readScenario("example");
    const action = {
      id: "enviar-documentos",
      type: "upload",
      selector: "#documents",
      files: [markdown.filename, text.filename, pdf.filename]
    };
    const uploadConfig = validateTestConfig({
      ...config,
      id: testId,
      actions: [action]
    });
    assert.throws(() => validateTestConfig({
      ...uploadConfig,
      actions: [{ ...action, files: [markdown.filename, markdown.filename] }]
    }), /documentos duplicados/);
    browser = await chromium.launch({ headless: true });
    const page = await browser.newPage();
    await page.setContent('<input id="documents" type="file" multiple>');
    const result = await executeAction({
      action,
      page,
      config: uploadConfig,
      evidenceDir: ""
    });

    assert.deepEqual(result, { uploaded: 3 });
    const uploaded = await page.locator("#documents").evaluate(async input =>
      Promise.all(Array.from(input.files, async file => ({
        name: file.name,
        content: await file.text()
      })))
    );
    assert.equal(uploaded.length, 3);
    assert.deepEqual(
      uploaded.map(file => file.content).sort(),
      ["# Requisitos", "%PDF-1.7\nconteudo de teste", "linha de teste"].sort()
    );
    await assert.rejects(
      saveTestDocument(testId, "program.exe", Buffer.from("no").toString("base64")),
      /Formato não permitido/
    );
    await assert.rejects(
      saveTestDocument(testId, "invalid.pdf", Buffer.from("not a PDF").toString("base64")),
      /não parece ser um PDF/
    );
    await assert.rejects(
      saveTestDocument(
        testId,
        "too-large.txt",
        Buffer.alloc(10 * 1024 * 1024 + 1).toString("base64")
      ),
      /inválido ou muito grande/
    );
    await assert.rejects(
      resolveTestDocumentPath(testId, "../outside.txt"),
      /Referência de documento inválida/
    );
  } finally {
    if (browser) await browser.close();
    await rm(directory, { recursive: true, force: true });
  }
});

test("analyzes a failed execution locally without changing or rerunning it", async () => {
  const executionId = randomUUID();
  const directory = path.join(RUNS_DIR, executionId);
  const restore = overrideEnvironment({
    AI_PROVIDER: "openai-compatible",
    AI_API_KEY: undefined,
    AI_MODEL: undefined,
    AI_BASE_URL: "https://api.openai.com/v1"
  });
  try {
    await saveExecution({
      executionId,
      testName: "Failure analysis test",
      testVersion: 3,
      site: "https://example.com/",
      status: "failed",
      stages: [{
        id: "heading",
        type: "assertVisible",
        status: "failed",
        duration: 2000,
        error: "Timeout waiting for locator"
      }],
      testSnapshot: {
        actions: [{ id: "heading", type: "assertVisible", selector: "h1" }]
      }
    });
    const result = await analyzeExecutionFailure(executionId);
    assert.equal(result.mode, "local");
    assert.match(result.analysis.likelyCause, /Hipótese/);
    assert.equal((await getExecution(executionId)).status, "failed");
  } finally {
    restore();
    await rm(directory, { recursive: true, force: true });
  }
});

test("test discovery only returns valid non-planned scenarios", async () => {
  const tests = await listTests();
  assert.ok(tests.some(item => item.id === "noticias"));
  assert.ok(tests.some(item => item.id === "example"));
  assert.ok(tests.some(item => item.id === "noticias-falha"));
  assert.ok(tests.every(item => Number.isInteger(item.actionCount)));
  assert.equal((await loadTest("noticias")).allowedDomains[0], "news.ycombinator.com");
  await assert.rejects(loadTest("../package"));
});

test("persists each execution independently and rejects evidence traversal", async () => {
  const executionId = randomUUID();
  const record = {
    executionId,
    testId: "example",
    status: "running",
    startedAt: new Date().toISOString()
  };
  const directory = path.join(RUNS_DIR, executionId);

  try {
    await saveExecution(record);
    await saveExecution({ ...record, status: "success" });
    assert.equal((await getExecution(executionId)).status, "success");
    await assert.rejects(
      evidencePath(executionId, "../outside.png"),
      /inválido/
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("enforces execution concurrency through shared filesystem slots", async () => {
  const firstId = randomUUID();
  const secondId = randomUUID();
  const slot = await acquireExecutionSlot(firstId, 1);
  try {
    const locksModule = new URL("../core/locks.js", import.meta.url).href;
    const script = `
      import { acquireExecutionSlot, releaseExecutionSlot } from ${JSON.stringify(locksModule)};
      try {
        const slot = await acquireExecutionSlot(${JSON.stringify(secondId)}, 1);
        await releaseExecutionSlot(slot, ${JSON.stringify(secondId)});
        process.exitCode = 1;
      } catch (error) {
        if (error.statusCode !== 429) throw error;
        console.log(error.statusCode);
      }
    `;
    const output = execFileSync(
      process.execPath,
      ["--input-type=module", "-e", script],
      { encoding: "utf8" }
    );
    assert.equal(output.trim(), "429");
  } finally {
    await releaseExecutionSlot(slot, firstId);
  }

  const nextSlot = await acquireExecutionSlot(secondId, 1);
  await releaseExecutionSlot(nextSlot, secondId);
});

test("dashboard serves the live test catalog and frontend assets", async () => {
  const server = createDashboardServer();
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const baseUrl = `http://127.0.0.1:${address.port}`;

  try {
    const [testsResponse, pageResponse, appResponse] = await Promise.all([
      fetch(`${baseUrl}/api/tests`),
      fetch(`${baseUrl}/`),
      fetch(`${baseUrl}/app.js`)
    ]);

    assert.equal(testsResponse.status, 200);
    assert.equal(pageResponse.status, 200);
    assert.equal(appResponse.status, 200);
    assert.ok((await testsResponse.json()).some(item => item.id === "example"));
    assert.match(await pageResponse.text(), /Playwright MCP Framework/);
  } finally {
    await new Promise((resolve, reject) =>
      server.close(error => error ? reject(error) : resolve())
    );
  }
});

test("dashboard gallery displays persisted screenshots and opens their execution", async () => {
  const fixtures = [
    { executionId: randomUUID(), testId: "example", image: "example.png" },
    { executionId: randomUUID(), testId: "noticias", image: "noticias.png" }
  ];
  const server = createDashboardServer();
  let browser;

  try {
    for (const fixture of fixtures) {
      const directory = path.join(RUNS_DIR, fixture.executionId);
      await mkdir(directory, { recursive: true });
      await copyFile(
        new URL(`../evidencias/prints/${fixture.image}`, import.meta.url),
        path.join(directory, "final.png")
      );
      await saveExecution({
        executionId: fixture.executionId,
        testId: fixture.testId,
        testName: fixture.testId === "example" ? "Site de exemplo" : "Portal de notícias",
        site: fixture.testId === "example"
          ? "https://example.com/"
          : "https://news.ycombinator.com/",
        status: "success",
        startedAt: new Date().toISOString(),
        duration: 123,
        stages: [],
        extracted: {},
        errors: [],
        warnings: [],
        network: [],
        console: [],
        evidence: {
          screenshot: "final.png",
          trace: null,
          screenshots: ["final.png"]
        }
      });

    }

    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    browser = await chromium.launch({ headless: true });
    const page = await browser.newPage();
    await page.goto(`http://127.0.0.1:${address.port}`);
    await page.locator("#testSelect").selectOption("example");
    await page.locator('[data-view="gallery"]').click();

    const exampleCard = page.locator(
      `.gallery-card[data-execution-id="${fixtures[0].executionId}"]`
    );
    const newsCard = page.locator(
      `.gallery-card[data-execution-id="${fixtures[1].executionId}"]`
    );
    await exampleCard.waitFor();
    assert.equal(await newsCard.count(), 0);
    await page.waitForFunction(id => {
      const image = document.querySelector(
        `.gallery-card[data-execution-id="${id}"] img`
      );
      return image?.complete && image.naturalWidth > 0;
    }, fixtures[0].executionId);

    await page.locator("#testSelect").selectOption("noticias");
    await newsCard.waitFor();
    assert.equal(await exampleCard.count(), 0);
    await newsCard.getByRole("button", { name: "Ver execução" }).click();
    await page.waitForFunction(id =>
      !document.querySelector("#executionView").hidden &&
      document.querySelector("#historySelect").value === id,
    fixtures[1].executionId);
  } finally {
    if (browser) await browser.close();
    if (server.listening) {
      await new Promise((resolve, reject) =>
        server.close(error => error ? reject(error) : resolve())
      );
    }
    await Promise.all(fixtures.map(fixture =>
      rm(path.join(RUNS_DIR, fixture.executionId), { recursive: true, force: true })
    ));
  }
});

test("AI builder creates an editable draft without starting a browser execution", async () => {
  const restore = overrideEnvironment({
    AI_PROVIDER: "openai-compatible",
    AI_API_KEY: undefined,
    AI_MODEL: undefined,
    AI_BASE_URL: "https://api.openai.com/v1"
  });
  const server = createDashboardServer();
  let browser;
  let documentTestId;
  try {
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    const baseUrl = `http://127.0.0.1:${address.port}`;
    const beforeRuns = await (await fetch(`${baseUrl}/api/executions?limit=200`)).json();
    browser = await chromium.launch({ headless: true });
    const page = await browser.newPage();
    await page.goto(baseUrl);
    await page.locator('[data-view="builder"]').click();
    await page.locator("#builderName").fill("Review only example");
    await page.locator("#builderSite").fill("https://example.com/");
    await page.locator("#builderObjective").fill("Validar o título principal.");
    await page.locator("#builderPrompt").fill(
      "Acesse example.com, valide o título principal e capture um screenshot."
    );
    await page.waitForFunction(() =>
      Array.from(document.querySelector("#builderTemplate").options)
        .some(item => item.value === "page-load")
    );
    await page.locator("#builderTemplate").selectOption("page-load");
    await page.locator("#generateDraft").click();

    await page.getByText(/Proposta local baseada em modelos/).waitFor();
    assert.equal(await page.locator("#actionEditor .action-card").count(), 3);
    const draft = JSON.parse(await page.locator("#builderJson").inputValue());
    documentTestId = draft.id;
    assert.equal(draft.generator, "template");
    assert.ok(draft.actions.some(action => action.type === "assertVisible"));
    assert.ok(draft.actions.some(action => action.type === "screenshot"));
    await page.locator("#actionEditor .action-card").nth(1).locator("input").nth(2)
      .fill("main h1");
    assert.match(await page.locator("#builderJson").inputValue(), /main h1/);
    await page.locator("#validateDraft").click();
    await page.getByText(/Configuração válida/).waitFor();

    await page.locator("#newActionType").selectOption("upload");
    await page.locator("#addAction").click();
    await page.locator('#actionEditor input[type="file"]').setInputFiles({
      name: "criterios.md",
      mimeType: "text/markdown",
      buffer: Buffer.from("# Critérios de aceite")
    });
    await page.waitForFunction(() => {
      const config = JSON.parse(document.querySelector("#builderJson").value);
      return config.actions.some(action =>
        action.type === "upload" && action.files.length === 1
      );
    });
    const savedDraft = JSON.parse(await page.locator("#builderJson").inputValue());
    const uploadAction = savedDraft.actions.find(action => action.type === "upload");
    assert.equal(
      await readFile(await resolveTestDocumentPath(documentTestId, uploadAction.files[0]), "utf8"),
      "# Critérios de aceite"
    );
    await page.locator("#validateDraft").click();
    await page.getByText(/Configuração válida/).waitFor();

    const afterRuns = await (await fetch(`${baseUrl}/api/executions?limit=200`)).json();
    assert.deepEqual(
      afterRuns.map(run => run.executionId).sort(),
      beforeRuns.map(run => run.executionId).sort()
    );
  } finally {
    if (browser) await browser.close();
    if (server.listening) {
      await new Promise((resolve, reject) =>
        server.close(error => error ? reject(error) : resolve())
      );
    }
    restore();
    if (documentTestId) {
      await rm(path.join(TESTS_DIR, "uploads", documentTestId), {
        recursive: true,
        force: true
      });
    }
  }
});

test("AI builder blocks execution when a saved draft has unsaved edits", async () => {
  const id = `builder-dirty-${randomUUID().slice(0, 8)}`;
  const restore = overrideEnvironment({
    AI_PROVIDER: "openai-compatible",
    AI_API_KEY: undefined,
    AI_MODEL: undefined,
    AI_BASE_URL: "https://api.openai.com/v1"
  });
  const filename = path.join(TESTS_DIR, `${id}.json`);
  const server = createDashboardServer();
  let browser;
  let executionRequested = false;
  try {
    const draft = await generateTestDraft({
      testId: id,
      name: "Saved draft",
      site: "https://example.com/",
      objective: "Validate a page",
      prompt: "Load example.com."
    });
    await saveTestConfig(draft.config);
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    const baseUrl = `http://127.0.0.1:${address.port}`;
    browser = await chromium.launch({ headless: true });
    const page = await browser.newPage();
    await page.route("**/api/tests/*/execute", async route => {
      executionRequested = true;
      await route.abort();
    });
    await page.goto(baseUrl);
    await page.locator('[data-view="builder"]').click();
    await page.locator("#builderSavedTest").selectOption(id);
    await page.waitForFunction(testId =>
      document.querySelector("#builderSavedTest").value === testId &&
      document.querySelector("#builderName").value === "Saved draft",
    id);
    await page.locator("#builderName").fill("Unsaved draft edit");
    await page.locator("#runDraft").click();
    await page.getByText(/Há alterações não salvas/).waitFor();

    assert.equal(executionRequested, false);
  } finally {
    if (browser) await browser.close();
    if (server.listening) {
      await new Promise((resolve, reject) =>
        server.close(error => error ? reject(error) : resolve())
      );
    }
    restore();
    await rm(filename, { force: true });
  }
});
