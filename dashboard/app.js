const elements = Object.fromEntries([
  "testSelect", "runButton", "refreshButton", "connectionStatus",
  "cancelButton",
  "runStatus", "executionId", "currentStage", "duration",
  "historySelect", "compareSelect", "openRunButton", "compareButton",
  "jsonReport", "htmlReport", "testDescription", "timeline", "stages",
  "stageTitle", "siteAddress", "snapshot", "diagnostics", "stageHint",
  "footerMessage", "previousButton", "nextButton", "executionView",
  "galleryView", "galleryGrid", "gallerySummary", "builderView",
  "analysisPanel", "analyzeFailureButton", "analysisMessage", "analysisResult",
  "builderProviderStatus", "builderSavedTest", "builderLoadTest", "builderName",
  "builderSite", "builderObjective", "builderTemplate", "useTemplate",
  "builderPrompt", "builderBrowser", "builderVisual", "builderTimeout",
  "builderScreenshot", "builderTrace", "generateDraft", "showSteps",
  "editDraft", "newActionType", "addAction", "actionEditor", "builderJson",
  "applyJson", "validateDraft", "saveDraft", "runDraft", "builderMessage",
  "promptTemplateName", "promptTemplateDescription", "promptTemplateFavorite",
  "savePromptTemplate", "duplicatePromptTemplate", "deletePromptTemplate"
].map(id => [id, document.getElementById(id)]));

let tests = [];
let historyRuns = [];
let promptTemplates = [];
let selectedPromptTemplate = null;
let draftConfig = null;
let editingTestId = null;
let editingVersion = null;
let savedDraftFingerprint = null;
let currentExecution = null;
let selectedStage = 0;
let selectedTab = "snapshot";
let pollTimer = null;
let analysisExecutionId = null;

const ACTION_TYPES = [
  "navigate", "click", "fill", "wait", "extract",
  "assertText", "assertVisible", "assertURL", "select", "upload", "screenshot"
];
const ACTION_FIELDS = {
  navigate: [{ key: "url", label: "URL opcional", type: "url", optional: true }],
  click: [{ key: "selector", label: "Seletor", required: true }],
  fill: [
    { key: "selector", label: "Seletor", required: true },
    { key: "value", label: "Valor", required: true }
  ],
  wait: [
    { key: "selector", label: "Seletor", required: true },
    { key: "state", label: "Estado", type: "select", options: ["attached", "visible", "hidden"], optional: true }
  ],
  extract: [
    { key: "selector", label: "Seletor", required: true },
    { key: "field", label: "Nome do campo", required: true },
    { key: "attribute", label: "Atributo opcional", optional: true }
  ],
  assertText: [
    { key: "selector", label: "Seletor", required: true },
    { key: "expected", label: "Texto esperado", required: true }
  ],
  assertVisible: [{ key: "selector", label: "Seletor", required: true }],
  assertURL: [{ key: "expected", label: "URL esperada", type: "url", required: true }],
  select: [
    { key: "selector", label: "Seletor", required: true },
    { key: "value", label: "Opção", required: true }
  ],
  upload: [
    { key: "selector", label: "Seletor do campo de arquivo", required: true },
    { key: "files", label: "Documentos para enviar", type: "documents", required: true }
  ],
  screenshot: [{ key: "name", label: "Nome opcional", optional: true }]
};

async function requestJson(url, options) {
  const response = await fetch(url, { cache: "no-store", ...options });
  const body = await response.json();
  if (!response.ok) throw new Error(body.erro || `HTTP ${response.status}`);
  return body;
}

function option(label, value) {
  const item = document.createElement("option");
  item.textContent = label;
  item.value = value;
  return item;
}

function statusClass(status) {
  return ({
    success: "success",
    failed: "error",
    cancelled: "error",
    running: "running",
    queued: "pending",
    pending: "pending"
  })[status] || "pending";
}

function display(value) {
  return JSON.stringify(value ?? null, null, 2);
}

async function loadTests() {
  tests = await requestJson("/api/tests");
  elements.testSelect.replaceChildren();
  elements.builderSavedTest.replaceChildren(option("Selecione um roteiro", ""));

  for (const test of tests) {
    elements.testSelect.appendChild(option(
      `${test.name} — ${test.site} (${test.actionCount} ações)`,
      test.id
    ));
    elements.builderSavedTest.appendChild(option(
      `${test.name} · v${test.version}`,
      test.id
    ));
  }

  renderTestDescription();
  elements.connectionStatus.textContent = `${tests.length} roteiro(s) disponível(is)`;
}

function renderTestDescription() {
  const test = tests.find(item => item.id === elements.testSelect.value);
  elements.testDescription.textContent = test
    ? `${test.description} | ${test.site} | ${test.actionCount} ações`
    : "Nenhum roteiro cadastrado.";
}

async function loadHistory() {
  const runs = await requestJson("/api/executions?limit=100");
  historyRuns = runs;
  for (const select of [elements.historySelect, elements.compareSelect]) {
    const previous = select.value;
    select.replaceChildren(option("Selecione uma execução", ""));
    for (const run of runs) {
      select.appendChild(option(
        `${run.testName} · ${run.status} · ${run.startedAt} · ${run.executionId.slice(0, 8)}`,
        run.executionId
      ));
    }
    if (runs.some(run => run.executionId === previous)) select.value = previous;
  }
  renderGallery();
}

function renderGallery() {
  const selectedTest = tests.find(item => item.id === elements.testSelect.value);
  const screenshots = historyRuns
    .filter(run => run.testId === elements.testSelect.value)
    .flatMap(run => {
      const filenames = [
        ...(Array.isArray(run.evidence?.screenshots) ? run.evidence.screenshots : []),
        run.evidence?.screenshot
      ];
      return [...new Set(filenames.filter(filename =>
        typeof filename === "string" && /\.png$/i.test(filename)
      ))].map(filename => ({ run, filename }));
    });

  elements.galleryGrid.replaceChildren();
  elements.gallerySummary.textContent = screenshots.length
    ? `${screenshots.length} captura(s) do roteiro ${selectedTest?.name ?? elements.testSelect.value}.`
    : `Ainda não há prints salvos para ${selectedTest?.name ?? "o roteiro selecionado"}.`;

  if (!screenshots.length) {
    const empty = document.createElement("p");
    empty.className = "gallery-empty";
    empty.textContent = "Execute este roteiro com screenshots habilitados para ver as capturas aqui.";
    elements.galleryGrid.appendChild(empty);
    return;
  }

  for (const { run, filename } of screenshots) {
    const imageUrl = `/api/executions/${encodeURIComponent(run.executionId)}/evidence/${encodeURIComponent(filename)}`;
    const card = document.createElement("article");
    card.className = "gallery-card";
    card.dataset.executionId = run.executionId;

    const imageLink = document.createElement("a");
    imageLink.href = imageUrl;
    imageLink.target = "_blank";
    imageLink.rel = "noopener noreferrer";
    imageLink.setAttribute("aria-label", `Abrir print de ${run.testName}`);

    const image = document.createElement("img");
    image.src = imageUrl;
    image.alt = `Print do roteiro ${run.testName}`;
    image.loading = "lazy";
    imageLink.appendChild(image);

    const details = document.createElement("div");
    details.className = "gallery-card-details";
    const title = document.createElement("h3");
    title.textContent = run.testName || run.testId;
    const metadata = document.createElement("p");
    const started = new Date(run.startedAt);
    const date = Number.isNaN(started.getTime())
      ? run.startedAt
      : started.toLocaleString("pt-BR");
    metadata.textContent = `${run.status} · ${date}`;

    const actions = document.createElement("div");
    actions.className = "gallery-card-actions";
    const filenameLabel = document.createElement("span");
    filenameLabel.textContent = filename;
    const openButton = document.createElement("button");
    openButton.type = "button";
    openButton.className = "secondary";
    openButton.textContent = "Ver execução";
    openButton.addEventListener("click", () => {
      openExecution(run.executionId).catch(error => {
        elements.connectionStatus.textContent = error.message;
      });
    });

    details.append(title, metadata);
    actions.append(filenameLabel, openButton);
    card.append(imageLink, details, actions);
    elements.galleryGrid.appendChild(card);
  }
}

function setBuilderMessage(message, type = "") {
  elements.builderMessage.textContent = message;
  elements.builderMessage.className = `builder-message${type ? ` ${type}` : ""}`;
}

function slugifyTemplate(value) {
  const slug = value.normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 55);
  return slug.length >= 2 ? slug : "modelo-novo";
}

function renderPromptTemplates() {
  const selectedId = elements.builderTemplate.value;
  elements.builderTemplate.replaceChildren(option("Selecione um modelo", ""));
  for (const template of promptTemplates) {
    const label = `${template.favorite ? "★ " : ""}${template.name}${template.builtIn ? " · padrão" : ""}`;
    elements.builderTemplate.appendChild(option(label, template.id));
  }
  if (promptTemplates.some(template => template.id === selectedId)) {
    elements.builderTemplate.value = selectedId;
  }
  selectPromptTemplate(elements.builderTemplate.value);
}

function selectPromptTemplate(templateId) {
  selectedPromptTemplate = promptTemplates.find(template => template.id === templateId) ?? null;
  elements.promptTemplateName.value = selectedPromptTemplate?.name ?? "";
  elements.promptTemplateDescription.value = selectedPromptTemplate?.description ?? "";
  elements.promptTemplateFavorite.checked = selectedPromptTemplate?.favorite ?? false;
  elements.deletePromptTemplate.disabled = !selectedPromptTemplate || selectedPromptTemplate.builtIn;
}

async function loadBuilderMetadata() {
  const [provider, templates] = await Promise.all([
    requestJson("/api/builder/provider"),
    requestJson("/api/builder/templates")
  ]);
  promptTemplates = templates;
  renderPromptTemplates();
  elements.builderProviderStatus.textContent = provider.configurationError
    ? `Configuração de IA inválida · ${provider.configurationError}`
    : provider.configured
      ? `IA ativa · ${provider.provider} · ${provider.model}`
      : "IA não configurada · usando modelos locais";
  elements.builderProviderStatus.classList.toggle("success", provider.configured);
  elements.builderProviderStatus.classList.toggle("error", Boolean(provider.configurationError));
}

function updateBuilderJson() {
  if (draftConfig) elements.builderJson.value = JSON.stringify(draftConfig, null, 2);
}

function loadDraftIntoForm(config, versionToUpdate = null, isPersisted = false) {
  draftConfig = JSON.parse(JSON.stringify(config));
  editingTestId = config.id;
  editingVersion = versionToUpdate;
  savedDraftFingerprint = isPersisted ? JSON.stringify(draftConfig) : null;
  elements.builderName.value = config.name ?? "";
  elements.builderSite.value = config.site ?? "";
  elements.builderObjective.value = config.description ?? "";
  elements.builderBrowser.value = "chromium";
  elements.builderVisual.checked = config.browser?.headless === false;
  elements.builderTimeout.value = config.timeout ?? 30000;
  elements.builderScreenshot.checked = config.evidence?.screenshot !== false;
  elements.builderTrace.checked = config.evidence?.trace !== false;
  elements.builderTemplate.value = config.templateId ?? "";
  selectPromptTemplate(elements.builderTemplate.value);
  renderActionEditor();
  updateBuilderJson();
}

function updateActionEditorField(index, key, field, control) {
  const action = draftConfig.actions[index];
  if (field.type === "number") {
    if (!control.value) delete action[key];
    else action[key] = Number(control.value);
  } else if (field.optional && !control.value) {
    delete action[key];
  } else {
    action[key] = control.value;
  }
  updateBuilderJson();
}

async function checkActionSelector(index, selectorInput, resultPanel, button) {
  if (!draftConfig) return;
  button.disabled = true;
  resultPanel.replaceChildren();
  const status = document.createElement("span");
  status.textContent = "Abrindo site autorizado e verificando o seletor…";
  resultPanel.appendChild(status);
  try {
    const config = syncBuilderFormIntoDraft();
    const result = await requestJson("/api/builder/selector", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ config, selector: selectorInput.value })
    });
    status.textContent = result.count === 0
      ? "Nenhum elemento encontrado. Revise o seletor."
      : result.count === 1
        ? "Seletor único encontrado."
        : `${result.count} elementos encontrados. Torne o seletor mais específico.`;
    for (const suggestion of result.suggestions) {
      const useSuggestion = document.createElement("button");
      useSuggestion.type = "button";
      useSuggestion.className = "secondary";
      useSuggestion.textContent = suggestion;
      useSuggestion.addEventListener("click", () => {
        selectorInput.value = suggestion;
        draftConfig.actions[index].selector = suggestion;
        updateBuilderJson();
      });
      resultPanel.appendChild(useSuggestion);
    }
  } catch (error) {
    status.textContent = error.message;
  } finally {
    button.disabled = false;
  }
}

function uniqueActionId(base, actions) {
  const used = new Set(actions.map(action => action.id));
  let candidate = base.slice(0, 80);
  let suffix = 2;
  while (used.has(candidate)) {
    candidate = `${base.slice(0, 70)}-${suffix}`;
    suffix += 1;
  }
  return candidate;
}

function createAction(type) {
  const index = (draftConfig?.actions.length ?? 0) + 1;
  const item = {
    id: uniqueActionId(`acao-${type}-${index}`, draftConfig?.actions ?? []),
    description: `Etapa ${index}: ${type}`,
    type
  };
  if (["click", "fill", "wait", "extract", "assertText", "assertVisible", "select"].includes(type)) {
    item.selector = "body";
  }
  if (type === "upload") {
    item.selector = 'input[type="file"]';
    item.files = [];
  }
  if (type === "fill" || type === "select") item.value = "";
  if (type === "extract") item.field = `campo${index}`;
  if (type === "assertText") item.expected = "";
  if (type === "assertURL") item.expected = draftConfig.site;
  return item;
}

function renderActionEditor() {
  elements.actionEditor.replaceChildren();
  if (!draftConfig) {
    const empty = document.createElement("p");
    empty.textContent = "Gere ou abra um roteiro para revisar suas etapas.";
    elements.actionEditor.appendChild(empty);
    return;
  }

  draftConfig.actions.forEach((action, index) => {
    const card = document.createElement("article");
    card.className = "action-card";
    const toolbar = document.createElement("div");
    toolbar.className = "action-card-toolbar";
    const title = document.createElement("strong");
    title.textContent = `${index + 1}. ${action.type}`;
    const controls = document.createElement("div");
    controls.className = "add-action";

    const typeSelect = document.createElement("select");
    typeSelect.setAttribute("aria-label", `Tipo da etapa ${index + 1}`);
    for (const type of ACTION_TYPES) typeSelect.appendChild(option(type, type));
    typeSelect.value = action.type;
    typeSelect.addEventListener("change", () => {
      draftConfig.actions[index] = createAction(typeSelect.value);
      renderActionEditor();
      updateBuilderJson();
    });

    const moveUp = document.createElement("button");
    moveUp.type = "button";
    moveUp.className = "secondary";
    moveUp.textContent = "↑";
    moveUp.setAttribute("aria-label", `Mover etapa ${index + 1} para cima`);
    moveUp.disabled = index === 0;
    moveUp.addEventListener("click", () => moveAction(index, -1));

    const moveDown = document.createElement("button");
    moveDown.type = "button";
    moveDown.className = "secondary";
    moveDown.textContent = "↓";
    moveDown.setAttribute("aria-label", `Mover etapa ${index + 1} para baixo`);
    moveDown.disabled = index === draftConfig.actions.length - 1;
    moveDown.addEventListener("click", () => moveAction(index, 1));

    const duplicate = document.createElement("button");
    duplicate.type = "button";
    duplicate.className = "secondary";
    duplicate.textContent = "Duplicar";
    duplicate.addEventListener("click", () => duplicateAction(index));

    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "secondary";
    remove.textContent = "Remover";
    remove.addEventListener("click", () => {
      draftConfig.actions.splice(index, 1);
      renderActionEditor();
      updateBuilderJson();
    });

    controls.append(typeSelect, moveUp, moveDown, duplicate, remove);
    toolbar.append(title, controls);
    const fields = document.createElement("div");
    fields.className = "action-card-fields";
    fields.append(
      createActionField(index, { key: "id", label: "ID da etapa", required: true }, action.id),
      createActionField(index, { key: "description", label: "Descrição", optional: true }, action.description),
      ...(ACTION_FIELDS[action.type] ?? []).map(field =>
        createActionField(index, field, action[field.key])
      ),
      createActionField(index, { key: "timeout", label: "Timeout (ms)", type: "number", optional: true }, action.timeout)
    );
    card.append(toolbar, fields);
    elements.actionEditor.appendChild(card);
  });
}

function createActionField(index, field, value) {
  if (field.type === "documents") {
    return createDocumentActionField(index, field, value);
  }
  const label = document.createElement("label");
  label.className = "action-card-field";
  label.textContent = field.label;
  let control;
  if (field.type === "select") {
    control = document.createElement("select");
    if (field.optional) control.appendChild(option("Padrão", ""));
    for (const item of field.options) control.appendChild(option(item, item));
  } else {
    control = document.createElement("input");
    control.type = field.type ?? "text";
    if (control.type === "number") {
      control.min = "1";
      control.max = "120000";
    }
  }
  control.value = value ?? "";
  control.addEventListener("input", () =>
    updateActionEditorField(index, field.key, field, control)
  );
  control.addEventListener("change", () =>
    updateActionEditorField(index, field.key, field, control)
  );
  label.appendChild(control);
  if (field.key === "selector") {
    const testButton = document.createElement("button");
    testButton.type = "button";
    testButton.className = "secondary";
    testButton.textContent = "Testar seletor";
    const resultPanel = document.createElement("div");
    resultPanel.className = "selector-check-result";
    testButton.addEventListener("click", () =>
      checkActionSelector(index, control, resultPanel, testButton)
    );
    label.append(testButton, resultPanel);
  }
  return label;
}

function readFileAsBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.addEventListener("load", () => {
      const dataUrl = String(reader.result);
      resolve(dataUrl.slice(dataUrl.indexOf(",") + 1));
    }, { once: true });
    reader.addEventListener("error", () =>
      reject(reader.error ?? new Error("Não foi possível ler o documento")),
    { once: true });
    reader.readAsDataURL(file);
  });
}

function createDocumentActionField(index, field, value) {
  const container = document.createElement("div");
  container.className = "action-card-field document-action-field";
  const title = document.createElement("span");
  title.textContent = field.label;
  const documentList = document.createElement("ul");
  documentList.className = "document-list";
  for (const filename of Array.isArray(value) ? value : []) {
    const item = document.createElement("li");
    item.textContent = filename;
    documentList.appendChild(item);
  }

  const button = document.createElement("button");
  button.type = "button";
  button.className = "secondary";
  button.textContent = "Selecionar PDF, MD ou TXT";
  const status = document.createElement("span");
  status.className = "document-upload-status";
  status.setAttribute("role", "status");
  const input = document.createElement("input");
  input.type = "file";
  input.multiple = true;
  input.accept = ".pdf,.md,.txt,application/pdf,text/markdown,text/plain";
  input.hidden = true;
  button.addEventListener("click", () => input.click());
  input.addEventListener("change", async () => {
    const selectedFiles = Array.from(input.files ?? []);
    const targetDraft = draftConfig;
    const actionId = targetDraft?.actions[index]?.id;
    if (!selectedFiles.length || !actionId || !targetDraft) return;
    const action = () => targetDraft.actions.find(item => item.id === actionId);
    if ((action()?.files?.length ?? 0) + selectedFiles.length > 10) {
      status.textContent = "Cada etapa aceita até 10 documentos.";
      input.value = "";
      return;
    }

    button.disabled = true;
    status.textContent = "Enviando documentos para o roteiro…";
    try {
      for (const file of selectedFiles) {
        if (draftConfig !== targetDraft || !action()) {
          throw new Error("O roteiro ou a etapa mudou durante o envio.");
        }
        if (file.size === 0 || file.size > 10 * 1024 * 1024) {
          throw new Error(`${file.name}: selecione um documento entre 1 byte e 10 MB.`);
        }
        const contentBase64 = await readFileAsBase64(file);
        const stored = await requestJson(
          `/api/builder/tests/${encodeURIComponent(targetDraft.id)}/documents`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ fileName: file.name, contentBase64 })
          }
        );
        if (draftConfig !== targetDraft) {
          throw new Error("O roteiro mudou durante o envio; o documento foi armazenado no roteiro original.");
        }
        const currentAction = action();
        if (!currentAction) throw new Error("A etapa foi removida durante o envio.");
        currentAction.files.push(stored.filename);
        const item = document.createElement("li");
        item.textContent = stored.filename;
        documentList.appendChild(item);
      }
      updateBuilderJson();
      status.textContent = `${selectedFiles.length} documento(s) anexado(s).`;
    } catch (error) {
      status.textContent = error.message;
    } finally {
      input.value = "";
      button.disabled = false;
      updateBuilderJson();
    }
  });

  container.append(title, documentList, button, status, input);
  return container;
}

function moveAction(index, offset) {
  const target = index + offset;
  if (target < 0 || target >= draftConfig.actions.length) return;
  [draftConfig.actions[index], draftConfig.actions[target]] =
    [draftConfig.actions[target], draftConfig.actions[index]];
  renderActionEditor();
  updateBuilderJson();
}

function duplicateAction(index) {
  const source = draftConfig.actions[index];
  const copy = JSON.parse(JSON.stringify(source));
  copy.id = uniqueActionId(`${source.id}-copia`, draftConfig.actions);
  copy.description = `${source.description ?? source.type} (cópia)`;
  draftConfig.actions.splice(index + 1, 0, copy);
  renderActionEditor();
  updateBuilderJson();
}

function setDashboardView(view) {
  const isGallery = view === "gallery";
  const isBuilder = view === "builder";
  elements.executionView.hidden = isGallery || isBuilder;
  elements.galleryView.hidden = !isGallery;
  elements.builderView.hidden = !isBuilder;
  document.querySelectorAll("[data-view]").forEach(button => {
    const active = button.dataset.view === view;
    button.classList.toggle("active", active);
    button.setAttribute("aria-pressed", String(active));
  });
  if (isGallery) renderGallery();
  if (isBuilder) renderActionEditor();
}

function syncBuilderFormIntoDraft() {
  if (!draftConfig) throw new Error("Gere ou abra um roteiro antes de editá-lo");
  draftConfig.name = elements.builderName.value.trim();
  draftConfig.description = elements.builderObjective.value.trim();
  const siteValue = elements.builderSite.value.trim();
  try {
    const previousHost = new URL(draftConfig.site).hostname;
    const nextHost = new URL(siteValue).hostname;
    draftConfig.allowedDomains = draftConfig.allowedDomains.map(domain =>
      domain === previousHost ? nextHost : domain
    );
    if (!draftConfig.allowedDomains.includes(nextHost)) {
      draftConfig.allowedDomains.unshift(nextHost);
    }
  } catch {
    draftConfig.allowedDomains = [];
  }
  draftConfig.site = siteValue;
  draftConfig.timeout = Number(elements.builderTimeout.value);
  draftConfig.browser = {
    ...draftConfig.browser,
    headless: !elements.builderVisual.checked
  };
  draftConfig.evidence = {
    ...draftConfig.evidence,
    screenshot: elements.builderScreenshot.checked,
    trace: elements.builderTrace.checked
  };
  updateBuilderJson();
  return draftConfig;
}

function currentGenerationInput() {
  return {
    ...(editingVersion !== null ? { testId: editingTestId } : {}),
    name: elements.builderName.value.trim(),
    site: elements.builderSite.value.trim(),
    objective: elements.builderObjective.value.trim(),
    prompt: elements.builderPrompt.value.trim(),
    templateId: elements.builderTemplate.value || undefined,
    browser: elements.builderBrowser.value,
    visualMode: elements.builderVisual.checked,
    timeout: Number(elements.builderTimeout.value),
    screenshot: elements.builderScreenshot.checked,
    trace: elements.builderTrace.checked
  };
}

async function validateCurrentDraft() {
  const config = syncBuilderFormIntoDraft();
  const result = await requestJson("/api/builder/validate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ config })
  });
  draftConfig = result.config;
  updateBuilderJson();
  setBuilderMessage(`Configuração válida · v${draftConfig.version}`, "success");
  return draftConfig;
}

async function loadBuilderTest(testId) {
  if (!testId) return;
  const config = await requestJson(`/api/builder/tests/${encodeURIComponent(testId)}`);
  loadDraftIntoForm(config, config.version, true);
  elements.builderSavedTest.value = testId;
  setBuilderMessage(`Roteiro ${config.id} v${config.version} carregado para revisão.`);
  setDashboardView("builder");
}

async function refreshBuilderTests() {
  await loadTests();
  if (editingTestId && tests.some(item => item.id === editingTestId)) {
    elements.builderSavedTest.value = editingTestId;
  }
}

async function refreshPromptTemplates() {
  const previous = elements.builderTemplate.value;
  promptTemplates = await requestJson("/api/builder/templates");
  renderPromptTemplates();
  if (promptTemplates.some(template => template.id === previous)) {
    elements.builderTemplate.value = previous;
    selectPromptTemplate(previous);
  }
}

async function saveTemplate({ duplicate = false } = {}) {
  const name = elements.promptTemplateName.value.trim();
  const description = elements.promptTemplateDescription.value.trim();
  const prompt = elements.builderPrompt.value.trim();
  const selected = selectedPromptTemplate;
  let id;
  if (duplicate) {
    const base = `${slugifyTemplate(name || selected?.name || "modelo")}-copia`;
    id = base;
    let suffix = 2;
    while (promptTemplates.some(template => template.id === id)) {
      id = `${base}-${suffix}`;
      suffix += 1;
    }
  } else if (selected && !selected.builtIn) {
    id = selected.id;
  } else {
    const base = `${slugifyTemplate(name)}-custom`;
    id = promptTemplates.some(template => template.id === base)
      ? `${base}-${Date.now().toString(36)}`
      : base;
  }

  const saved = await requestJson("/api/builder/templates", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      id,
      name,
      description,
      prompt,
      favorite: elements.promptTemplateFavorite.checked
    })
  });
  await refreshPromptTemplates();
  elements.builderTemplate.value = saved.id;
  selectPromptTemplate(saved.id);
  setBuilderMessage(`Modelo ${saved.name} salvo.`);
}

function renderSummary(execution) {
  if (analysisExecutionId !== execution.executionId) {
    analysisExecutionId = execution.executionId;
    elements.analysisMessage.textContent = "";
    elements.analysisResult.textContent = "";
    elements.analysisResult.hidden = true;
  }
  elements.runStatus.textContent = execution.status;
  elements.runStatus.className = `status-text ${statusClass(execution.status)}`;
  elements.executionId.textContent = execution.executionId;
  elements.currentStage.textContent = execution.stages.find(
    stage => stage.id === execution.currentStageId
  )?.description ?? "—";
  elements.duration.textContent = execution.duration == null
    ? "Em andamento"
    : `${execution.duration} ms`;
  elements.cancelButton.disabled = execution.status !== "running" &&
    execution.status !== "queued";
  elements.siteAddress.textContent = execution.site;
  elements.jsonReport.href = `/api/executions/${execution.executionId}/report.json`;
  elements.htmlReport.href = `/api/executions/${execution.executionId}/report.html`;
  elements.jsonReport.hidden = execution.status === "running" || execution.status === "queued";
  elements.htmlReport.hidden = elements.jsonReport.hidden;
  elements.analysisPanel.hidden = execution.status !== "failed";
}

function stageDetail(stage) {
  if (!stage) return currentExecution;
  return {
    etapa: stage,
    logs: stage.error ? [stage.error] : [],
    resultado: stage.result
  };
}

function renderDiagnostics() {
  if (!currentExecution) return;
  const stage = currentExecution.stages[selectedStage];
  elements.stageTitle.textContent = stage?.description ?? "Detalhes da execução";

  if (selectedTab === "snapshot") {
    const screenshots = currentExecution.evidence?.screenshots?.length
      ? currentExecution.evidence.screenshots
      : currentExecution.evidence?.screenshot
        ? [currentExecution.evidence.screenshot]
        : [];
    elements.snapshot.replaceChildren();
    if (screenshots.length) {
      for (const screenshot of screenshots) {
      const image = document.createElement("img");
      image.src = `/api/executions/${currentExecution.executionId}/evidence/${encodeURIComponent(screenshot)}`;
      image.alt = `Captura da execução ${currentExecution.executionId}`;
      elements.snapshot.appendChild(image);
      }
    } else {
      const message = document.createElement("p");
      message.textContent = "Esta execução não possui screenshot.";
      elements.snapshot.appendChild(message);
    }
    const trace = currentExecution.evidence?.trace;
    if (trace) {
      const link = document.createElement("a");
      link.href = `/api/executions/${currentExecution.executionId}/evidence/${encodeURIComponent(trace)}`;
      link.textContent = "Baixar trace ZIP";
      link.className = "evidence-link";
      elements.snapshot.appendChild(link);
    }
    elements.diagnostics.textContent = display(stageDetail(stage));
  } else if (selectedTab === "logs") {
    elements.diagnostics.textContent = display({
      executionId: currentExecution.executionId,
      startedAt: currentExecution.startedAt,
      finishedAt: currentExecution.finishedAt,
      stage: stageDetail(stage),
      warnings: currentExecution.warnings
    });
  } else if (selectedTab === "network") {
    elements.diagnostics.textContent = display(currentExecution.network);
  } else if (selectedTab === "console") {
    elements.diagnostics.textContent = display(currentExecution.console);
  } else {
    elements.diagnostics.textContent = display(currentExecution.errors);
  }

  elements.stageHint.textContent = stage
    ? `Status: ${stage.status}${stage.duration == null ? "" : ` · ${stage.duration} ms`}`
    : "Selecione uma etapa para consultar os detalhes.";
}

function renderExecution(execution) {
  currentExecution = execution;
  renderSummary(execution);
  elements.stages.replaceChildren();
  elements.timeline.replaceChildren();

  execution.stages.forEach((stage, index) => {
    const state = statusClass(stage.status);

    const bar = document.createElement("button");
    bar.type = "button";
    bar.className = `timeline-step ${state}${index === selectedStage ? " selected" : ""}`;
    bar.title = `${stage.description}: ${stage.status}`;
    bar.setAttribute("aria-label", bar.title);
    bar.addEventListener("click", () => selectStage(index));
    elements.timeline.appendChild(bar);

    const item = document.createElement("button");
    item.type = "button";
    item.className = `action ${state}${index === selectedStage ? " active" : ""}`;
    const title = document.createElement("strong");
    title.textContent = `${index + 1}. ${stage.description}`;
    const subtitle = document.createElement("span");
    subtitle.textContent = `${stage.status}${stage.duration == null ? "" : ` · ${stage.duration} ms`}`;
    item.append(title, subtitle);
    item.addEventListener("click", () => selectStage(index));
    elements.stages.appendChild(item);
  });

  selectedStage = Math.min(selectedStage, Math.max(0, execution.stages.length - 1));
  renderDiagnostics();
  elements.footerMessage.textContent = execution.errors.length
    ? `${execution.errors.length} erro(s) registrados nesta execução.`
    : `Execução ${execution.status}.`;
}

function selectStage(index) {
  selectedStage = index;
  renderExecution(currentExecution);
}

async function openExecution(executionId) {
  if (!executionId) return;
  const execution = await requestJson(`/api/executions/${executionId}`);
  setDashboardView("execution");
  selectedStage = 0;
  renderExecution(execution);
  elements.historySelect.value = executionId;
  if (execution.status === "running" || execution.status === "queued") {
    if (pollTimer) clearTimeout(pollTimer);
    pollTimer = setTimeout(() => pollExecution(executionId), 1000);
  }
}

async function pollExecution(executionId) {
  const execution = await requestJson(`/api/executions/${executionId}`);
  renderExecution(execution);
  if (execution.status === "running" || execution.status === "queued") {
    pollTimer = setTimeout(() => pollExecution(executionId), 1000);
  } else {
    await loadHistory();
    elements.connectionStatus.textContent = `Execução concluída: ${execution.status}`;
    elements.runButton.disabled = false;
  }
}

elements.runButton.addEventListener("click", async () => {
  setDashboardView("execution");
  elements.runButton.disabled = true;
  elements.connectionStatus.textContent = "Iniciando execução…";
  try {
    const result = await requestJson(`/api/tests/${elements.testSelect.value}/execute`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}"
    });
    if (pollTimer) clearTimeout(pollTimer);
    await loadHistory();
    await pollExecution(result.executionId);
  } catch (error) {
    elements.connectionStatus.textContent = error.message;
    elements.runButton.disabled = false;
  }
});

elements.cancelButton.addEventListener("click", async () => {
  if (!currentExecution) return;
  try {
    await requestJson(`/api/executions/${currentExecution.executionId}`, {
      method: "DELETE"
    });
    elements.connectionStatus.textContent = "Cancelamento solicitado";
  } catch (error) {
    elements.connectionStatus.textContent = error.message;
  }
});

elements.refreshButton.addEventListener("click", async () => {
  try {
    await loadHistory();
    elements.connectionStatus.textContent = "Histórico atualizado";
  } catch (error) {
    elements.connectionStatus.textContent = error.message;
  }
});

elements.openRunButton.addEventListener("click", () =>
  openExecution(elements.historySelect.value).catch(error => {
    elements.connectionStatus.textContent = error.message;
  })
);

elements.historySelect.addEventListener("change", () =>
  openExecution(elements.historySelect.value).catch(error => {
    elements.connectionStatus.textContent = error.message;
  })
);

elements.compareButton.addEventListener("click", async () => {
  const left = elements.historySelect.value;
  const right = elements.compareSelect.value;
  if (!left || !right) {
    elements.connectionStatus.textContent = "Selecione duas execuções para comparar";
    return;
  }
  try {
    const comparison = await requestJson(
      `/api/compare?left=${encodeURIComponent(left)}&right=${encodeURIComponent(right)}`
    );
    setDashboardView("execution");
    selectedTab = "logs";
    document.querySelectorAll("[data-tab]").forEach(button =>
      button.classList.toggle("active", button.dataset.tab === selectedTab)
    );
    elements.diagnostics.textContent = display(comparison);
    elements.connectionStatus.textContent = "Comparação concluída";
  } catch (error) {
    elements.connectionStatus.textContent = error.message;
  }
});

elements.testSelect.addEventListener("change", () => {
  renderTestDescription();
  renderGallery();
});
elements.builderTemplate.addEventListener("change", () =>
  selectPromptTemplate(elements.builderTemplate.value)
);
elements.useTemplate.addEventListener("click", () => {
  if (!selectedPromptTemplate) {
    setBuilderMessage("Selecione um modelo de instrução.", "error");
    return;
  }
  elements.builderPrompt.value = selectedPromptTemplate.prompt;
  setBuilderMessage(`Modelo ${selectedPromptTemplate.name} aplicado. Personalize as instruções.`);
});
elements.generateDraft.addEventListener("click", async () => {
  elements.generateDraft.disabled = true;
  setBuilderMessage("Gerando proposta revisável; o navegador não será iniciado.");
  try {
    const versionToUpdate = editingVersion;
    const result = await requestJson("/api/builder/generate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(currentGenerationInput())
    });
    loadDraftIntoForm(result.config, versionToUpdate);
    setDashboardView("builder");
    setBuilderMessage(result.message, result.generator === "ai" ? "success" : "");
  } catch (error) {
    setBuilderMessage(error.message, "error");
  } finally {
    elements.generateDraft.disabled = false;
  }
});
elements.showSteps.addEventListener("click", () => {
  elements.actionEditor.scrollIntoView({ behavior: "smooth", block: "start" });
});
elements.editDraft.addEventListener("click", () => {
  const jsonEditor = elements.builderJson.closest("details");
  jsonEditor.open = true;
  elements.builderJson.focus();
});
elements.addAction.addEventListener("click", () => {
  if (!draftConfig) {
    setBuilderMessage("Gere ou abra um roteiro antes de adicionar etapas.", "error");
    return;
  }
  draftConfig.actions.push(createAction(elements.newActionType.value));
  renderActionEditor();
  updateBuilderJson();
});
elements.applyJson.addEventListener("click", async () => {
  try {
    const parsed = JSON.parse(elements.builderJson.value);
    const versionToUpdate = parsed.id === editingTestId ? editingVersion : null;
    loadDraftIntoForm(parsed, versionToUpdate);
    await validateCurrentDraft();
    setBuilderMessage("JSON aplicado e validado; revise as etapas.", "success");
  } catch (error) {
    setBuilderMessage(error.message, "error");
  }
});
elements.validateDraft.addEventListener("click", async () => {
  try {
    await validateCurrentDraft();
  } catch (error) {
    setBuilderMessage(error.message, "error");
  }
});
elements.saveDraft.addEventListener("click", async () => {
  elements.saveDraft.disabled = true;
  try {
    const config = await validateCurrentDraft();
    const result = await requestJson("/api/builder/tests", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        config,
        ...(editingVersion !== null ? { expectedVersion: editingVersion } : {})
      })
    });
    loadDraftIntoForm(result, result.version, true);
    await refreshBuilderTests();
    elements.builderSavedTest.value = result.id;
    setBuilderMessage(`Roteiro ${result.id} salvo na versão ${result.version}.`, "success");
  } catch (error) {
    setBuilderMessage(error.message, "error");
  } finally {
    elements.saveDraft.disabled = false;
  }
});
elements.runDraft.addEventListener("click", async () => {
  try {
    const config = await validateCurrentDraft();
    if (editingVersion === null || editingTestId !== config.id) {
      throw new Error("Salve o roteiro antes de executá-lo.");
    }
    if (savedDraftFingerprint !== JSON.stringify(config)) {
      throw new Error("Há alterações não salvas. Salve a nova versão antes de executar.");
    }
    const savedTest = tests.find(item => item.id === config.id);
    if (!savedTest) throw new Error("Salve ou recarregue o roteiro antes de executá-lo.");
    setDashboardView("execution");
    elements.testSelect.value = config.id;
    elements.runButton.disabled = true;
    elements.connectionStatus.textContent = "Iniciando roteiro revisado…";
    const result = await requestJson(`/api/tests/${encodeURIComponent(config.id)}/execute`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}"
    });
    if (pollTimer) clearTimeout(pollTimer);
    await loadHistory();
    await pollExecution(result.executionId);
  } catch (error) {
    if (elements.builderView.hidden) {
      elements.connectionStatus.textContent = error.message;
    } else {
      setBuilderMessage(error.message, "error");
    }
    elements.runButton.disabled = false;
  }
});
elements.builderLoadTest.addEventListener("click", () =>
  loadBuilderTest(elements.builderSavedTest.value).catch(error =>
    setBuilderMessage(error.message, "error")
  )
);
elements.builderSavedTest.addEventListener("change", () =>
  loadBuilderTest(elements.builderSavedTest.value).catch(error =>
    setBuilderMessage(error.message, "error")
  )
);
elements.savePromptTemplate.addEventListener("click", () =>
  saveTemplate().catch(error => setBuilderMessage(error.message, "error"))
);
elements.duplicatePromptTemplate.addEventListener("click", () =>
  saveTemplate({ duplicate: true }).catch(error => setBuilderMessage(error.message, "error"))
);
elements.deletePromptTemplate.addEventListener("click", async () => {
  if (!selectedPromptTemplate || selectedPromptTemplate.builtIn) return;
  try {
    await requestJson(`/api/builder/templates/${encodeURIComponent(selectedPromptTemplate.id)}`, {
      method: "DELETE"
    });
    await refreshPromptTemplates();
    setBuilderMessage(`Modelo ${selectedPromptTemplate?.name ?? ""} excluído.`);
  } catch (error) {
    setBuilderMessage(error.message, "error");
  }
});
elements.analyzeFailureButton.addEventListener("click", async () => {
  if (!currentExecution) return;
  elements.analyzeFailureButton.disabled = true;
  elements.analysisMessage.textContent = "Analisando somente os dados da execução; screenshots e traces não são enviados.";
  try {
    const result = await requestJson("/api/builder/analyze", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ executionId: currentExecution.executionId })
    });
    elements.analysisMessage.textContent = result.message;
    elements.analysisResult.textContent = display(result.analysis);
    elements.analysisResult.hidden = false;
  } catch (error) {
    elements.analysisMessage.textContent = error.message;
  } finally {
    elements.analyzeFailureButton.disabled = false;
  }
});
elements.previousButton.addEventListener("click", () => {
  if (currentExecution && selectedStage > 0) selectStage(selectedStage - 1);
});
elements.nextButton.addEventListener("click", () => {
  if (currentExecution && selectedStage < currentExecution.stages.length - 1) {
    selectStage(selectedStage + 1);
  }
});
document.querySelectorAll("[data-tab]").forEach(button => {
  button.addEventListener("click", () => {
    selectedTab = button.dataset.tab;
    document.querySelectorAll("[data-tab]").forEach(item =>
      item.classList.toggle("active", item === button)
    );
    renderDiagnostics();
  });
});
document.querySelectorAll("[data-view]").forEach(button => {
  button.addEventListener("click", () => setDashboardView(button.dataset.view));
});

Promise.all([loadTests(), loadHistory(), loadBuilderMetadata()]).catch(error => {
  elements.connectionStatus.textContent = error.message;
});
