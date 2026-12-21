# Playwright MCP Testing Framework

Framework local para cadastrar roteiros JSON, executá-los com Playwright pelo
terminal, dashboard ou MCP e analisar resultados, logs, screenshots e traces.
O motor é compartilhado pelas três formas de execução; nenhum roteiro deve
precisar de código JavaScript arbitrário.

## Requisitos

- Node.js 20 ou superior e npm.
- Acesso à internet para os roteiros públicos incluídos.
- Chromium instalado pelo Playwright.
- VS Code com suporte a servidores MCP para a integração MCP.
- Git para clonar o projeto em outra máquina.

## Instalação e inicialização

Clone o repositório, abra a pasta do projeto no terminal e confira se o Node
está na versão 20 ou superior. Os passos seguintes usam o `package-lock.json`
para instalar as mesmas versões de dependências em cada máquina.
Repositório: <https://github.com/pmdasilva/meu-mcp-playwright>.

### Windows (PowerShell)

```powershell
git clone https://github.com/pmdasilva/meu-mcp-playwright.git
Set-Location meu-mcp-playwright
node --version
npm --version
```

Se `node` ou `npm` não forem reconhecidos, instale Node.js 20+ e reinicie o
terminal/VS Code para atualizar o `PATH`.

Crie o `.env` local somente se ainda não existir:

```powershell
if (-not (Test-Path .env)) {
  Copy-Item .env.example .env
}
```

Instale dependências, Chromium e rode os testes automatizados:

```powershell
npm ci
npx playwright install chromium
npm test
```

Inicie o dashboard em um terminal:

```powershell
npm run start:dashboard
```

Abra <http://127.0.0.1:3000>. Em outro terminal, execute um roteiro de exemplo:

```powershell
npm run test:scenario -- example
```

### macOS e Linux

Após instalar Node.js 20+, npm e Git, clone o repositório e entre na pasta:

```bash
git clone https://github.com/pmdasilva/meu-mcp-playwright.git
cd meu-mcp-playwright
node --version
npm --version
```

Crie `.env` sem sobrescrever uma configuração existente, instale as
dependências e o Chromium e execute a suíte:

```bash
if [ ! -f .env ]; then cp .env.example .env; fi
npm ci
npx playwright install chromium
npm test
```

Em seguida, execute `npm run start:dashboard` e abra
<http://127.0.0.1:3000>. Para instalar dependências de sistema do Chromium em
Linux, consulte a documentação oficial do Playwright para a distribuição em
uso; não execute comandos privilegiados sem autorização.

### Preparar outra máquina com PowerShell

Para fazer a preparação inicial em uma máquina Windows, abra o PowerShell na
raiz do projeto e execute o bloco abaixo. Ele verifica Node.js, não sobrescreve
`.env`, instala a partir do lockfile, baixa Chromium e executa os testes. Não
inicia servidores nem executa roteiros reais automaticamente.

```powershell
$ErrorActionPreference = "Stop"

if (-not (Test-Path "package.json")) {
  throw "Abra o PowerShell na raiz do projeto (onde está package.json)."
}

$nodeCommand = Get-Command node -ErrorAction Stop
Get-Command npm -ErrorAction Stop | Out-Null
$nodeMajor = [int](& $nodeCommand.Source -p "process.versions.node.split('.')[0]")
if ($nodeMajor -lt 20) {
  throw "Este projeto requer Node.js 20 ou superior."
}

if (-not (Test-Path ".env") -and (Test-Path ".env.example")) {
  Copy-Item ".env.example" ".env"
}

npm ci
if ($LASTEXITCODE -ne 0) { throw "Falha ao instalar dependências (npm ci)." }

npx playwright install chromium
if ($LASTEXITCODE -ne 0) { throw "Falha ao instalar o Chromium do Playwright." }

npm test
if ($LASTEXITCODE -ne 0) { throw "A suíte automatizada falhou; revise a saída acima." }

Write-Host "Preparação concluída. Para iniciar o dashboard, execute: npm run start:dashboard"
```

### Instruções para uma IA executar o projeto

Este bloco pode ser fornecido a um agente de programação em outra máquina
depois de clonar/abrir o repositório. Ele descreve a sequência de execução,
limites de segurança e como relatar o resultado:

```text
Você está na raiz do projeto Playwright MCP Testing Framework.

Objetivo: preparar o ambiente, verificar o projeto e iniciar somente o serviço
que o usuário solicitar.

Siga esta sequência:
1. Confirme que package.json existe na pasta atual. Leia README.md e
   package.json para entender os comandos; não altere arquivos do projeto.
2. Verifique node --version e npm --version. O projeto requer Node.js >=20.
   Se Node/npm estiverem ausentes ou abaixo da versão requerida, pare e informe
   como instalar/atualizar; não instale programas do sistema sem autorização.
3. Se .env não existir e .env.example existir, copie .env.example para .env.
   Nunca mostre, leia em voz alta, copie para mensagens ou envie o conteúdo de
   .env. Não sobrescreva .env, não compartilhe credenciais e não configure
   chaves de IA sem autorização explícita. A IA é opcional.
4. Instale dependências com npm ci. Se falhar, reporte o erro real; não troque
   automaticamente para npm install e não remova package-lock.json.
5. Instale o navegador com npx playwright install chromium. Em Linux, se
   faltarem bibliotecas do sistema, explique o requisito e peça autorização
   antes de usar sudo ou instalar pacotes de sistema.
6. Rode npm test e aguarde o resultado. Se falhar, informe quais testes
   falharam e mostre a mensagem relevante sem divulgar segredos. Não edite
   testes, cenários, dependências ou configurações para mascarar uma falha.
7. Só execute npm run test:scenario -- example se o usuário pedir a execução
   do cenário de demonstração ou autorizar o acesso ao site público; isso
   acessa https://example.com/.
8. Para iniciar o dashboard, execute npm run start:dashboard e confirme que
   está disponível em http://127.0.0.1:3000. Como é um servidor contínuo,
   mantenha-o em um terminal de execução contínua; não inicie múltiplas cópias
   se já houver uma ativa.
9. O servidor MCP usa stdio. Para usá-lo no VS Code, abra a raiz do projeto,
   confira .vscode/mcp.json e inicie o servidor playwright-noticias pela
   interface MCP do VS Code. Não tente abrir o servidor MCP como se fosse uma
   página web.
10. Ao terminar, informe os comandos executados, resultados dos testes e URL
    local do dashboard. Não faça commit, push, publicação, upload de arquivos
    ou mudanças no Git sem pedido e confirmação explícitos do usuário.

Não execute comandos destrutivos, não apague arquivos existentes e não envie
código, logs, documentos de teste ou credenciais para serviços externos.
```

O `.env` é carregado pelo serviço e pode conter configurações locais e
segredos; nunca o publique. Para preencher campos de login em um roteiro, use
uma referência como `"value": "${LOGIN_PASSWORD}"` e configure a variável de
ambiente localmente. Valores de campos `fill` são redigidos nos snapshots de
execução.

### Configurar um servidor MCP no VS Code

O workspace já contém `.vscode/mcp.json`, usando `${workspaceFolder}` para
localizar o servidor sem fixar um caminho específico da máquina. Abra a raiz do
projeto no VS Code, abra a paleta de comandos, execute **MCP: List Servers** e
inicie `playwright-noticias`. O servidor usa stdio e é iniciado/gerenciado pelo
cliente MCP; não abre uma página web.

Para inspecionar as ferramentas com o MCP Inspector, em um terminal na raiz:

```powershell
npm run start:inspector
```

Ou, diretamente:

```powershell
npx -y @modelcontextprotocol/inspector node server.js
```

O Inspector mostra a URL local da sua interface no terminal. Use-a para
conectar ao processo stdio e listar/chamar as ferramentas MCP.

### Iniciar o dashboard

Em um terminal:

```powershell
npm run start:dashboard
```

Abra <http://127.0.0.1:3000>. O servidor atende somente na interface local. Se
a porta estiver ocupada:

```powershell
$env:DASHBOARD_PORT = "3001"
npm run start:dashboard
```

Então abra <http://127.0.0.1:3001>.

## Executar roteiros

### Terminal

O terminal usa o mesmo serviço e persistência do MCP e do dashboard:

```powershell
npm run test:scenario -- example
npm run test:scenario -- noticias
```

O argumento é o `id` do arquivo JSON sem a extensão. O comando imprime o
resultado JSON e retorna código diferente de zero se a execução falhar.

### Dashboard

1. Selecione um roteiro cadastrado.
2. Clique **Executar roteiro**.
3. Acompanhe status, etapa atual e duração.
4. Selecione etapas na lista ou timeline para inspecionar logs e resultados.
5. Use as abas Snapshot, Logs, Network, Console e Errors para analisar a
   execução selecionada.
6. Abra uma execução no histórico para rever/exportar o JSON ou relatório HTML.
   Selecione outra execução do mesmo teste para comparar resultados.
7. Abra **Galeria de prints** para navegar pelas capturas salvas do roteiro
   selecionado. Ao mudar o roteiro, a galeria atualiza e não mistura cenários;
   clique em uma imagem para ampliá-la ou em **Ver execução** para abrir seus
   detalhes.

Todos os dados de execução são lidos do backend; a interface não preenche
etapas ou respostas fictícias.

## Configuração por IA

No dashboard, abra **Configuração por IA** para descrever um teste, revisar as
etapas e salvar um roteiro. Gerar uma proposta **não inicia o navegador**: a
execução só começa após salvar e clicar em **Executar teste**.

1. Informe nome, URL HTTPS, objetivo e instruções.
2. Opcionalmente aplique um modelo da biblioteca de prompts.
3. Clique **Gerar teste com IA**. Sem provedor configurado, o sistema indica
   claramente que usou modelos locais e cria uma proposta inicial.
4. Revise as ações no editor: adicione, edite, duplique, remova ou reordene
   etapas. O JSON pode ser inspecionado e aplicado novamente ao editor.
5. Para formulários com anexos, adicione a ação **Enviar documento**, informe
   o seletor do campo de arquivo e selecione PDFs, arquivos Markdown ou TXT.
   Os documentos ficam associados ao ID do roteiro e podem ser usados também
   pelo CLI ou MCP no mesmo ambiente.
6. Para seletores, use **Testar seletor** para verificar a contagem e receber
   sugestões por role, label, placeholder, test ID e CSS. Esse teste abre o
   site autorizado em modo headless e não salva screenshots nem traces.
7. Valide e salve o roteiro. Reabrir um roteiro existente permite atualizá-lo
   como uma nova versão; execuções antigas mantêm sua própria versão e snapshot
   redigido da configuração. Alterações feitas depois do último salvamento
   precisam ser salvas como nova versão antes de executar.
8. Solicite a execução explicitamente. Falhas podem ser analisadas pelo botão
   **Analisar falha com IA**; screenshots e traces não são enviados para o
   provedor.

Uploads aceitam arquivos `.pdf`, `.md` e `.txt`, com até 10 MB por arquivo,
10 arquivos por etapa, 20 documentos por roteiro e 50 MB no total por roteiro.
Os arquivos são guardados em `tests/uploads/<id-do-roteiro>/`, não são incluídos
no Git nem enviados ao provedor de IA. A ação de upload os envia ao formulário
do site durante a execução; use somente documentos apropriados para esse site.
Como os arquivos não são versionados, carregue-os novamente pelo dashboard em
cada ambiente que precisar executar o roteiro.

O dashboard inclui modelos iniciais para carregamento de página, notícias,
pesquisa, formulários, navegação, extração e links. Modelos personalizados
podem ser salvos, favoritos, duplicados, editados ou excluídos. Eles são
instruções reutilizáveis, independentes dos roteiros JSON, e ficam em
`prompts/templates.json`.

### Configurar um provedor opcional

O backend aceita provedores compatíveis com a API Chat Completions da OpenAI.
Configure no `.env` (nunca no frontend ou no JSON do roteiro):

```dotenv
AI_PROVIDER=openai-compatible
AI_BASE_URL=https://api.openai.com/v1
AI_MODEL=seu-modelo
AI_API_KEY=sua-chave
```

Sem configuração de provedor, a interface usa modelos locais e informa que a
proposta não foi gerada por IA. Configuração parcial ou provedor não suportado
gera um erro explícito, sem fallback silencioso. Para desativar a integração de
IA intencionalmente, use `AI_PROVIDER=none`. Com um provedor ativo, somente o
nome, objetivo, host/URL
sem fragmento e prompt redigido são enviados quando o usuário solicita a
geração. A análise de falhas envia apenas metadados mínimos da falha. Não
inclua credenciais ou dados sensíveis nos prompts; senhas em campos sensíveis
devem ser referenciadas por variáveis de ambiente, por exemplo
`${LOGIN_PASSWORD}`.

### MCP

Ferramentas:

| Ferramenta | Argumentos | Função |
| --- | --- | --- |
| `listar_testes` | `{}` | Lista roteiros válidos habilitados. |
| `executar_teste` | `{"testId":"example"}` | Inicia um roteiro e retorna `executionId`. |
| `consultar_execucao` | `{"executionId":"..."}` | Consulta o status e progresso. |
| `obter_resultado` | `{"executionId":"..."}` | Obtém o resultado final; informa se ainda está executando. |
| `cancelar_execucao` | `{"executionId":"..."}` | Interrompe uma execução ativa. |
| `listar_execucoes` | `testId`, `status`, `limit` opcionais | Lista histórico com filtros. |
| `gerar_roteiro_teste` | Nome, site, objetivo e instruções | Retorna uma proposta revisável; não executa. |
| `validar_roteiro_teste` | `{"config":{...}}` | Valida schema e segurança sem salvar. |
| `salvar_roteiro_teste` | `config`, `expectedVersion` opcional | Salva um roteiro validado como nova versão. |
| `listar_roteiros_teste` | `{}` | Lista roteiros salvos. |
| `listar_templates_prompt` | `{}` | Lista templates reutilizáveis; não são testes. |
| `status_configuracao_ia` | `{}` | Informa se o provedor está configurado, sem expor chaves. |
| `testar_seletor_roteiro` | `config`, `selector` | Verifica contagem e sugere locators no site autorizado. |
| `executar_roteiro_teste` | `{"testId":"..."}` | Executa explicitamente um roteiro salvo. |
| `analisar_falha_execucao` | `{"executionId":"..."}` | Analisa uma falha sem alterar ou reexecutar o teste. |

Para executar, salve o `executionId` retornado e consulte-o com
`consultar_execucao`; use `obter_resultado` depois da conclusão. Os aliases
`listar_noticias` e `buscar_noticias` continuam disponíveis para
compatibilidade e usam o roteiro cadastrado `noticias`.

### Limitações atuais do AI Test Builder

- A integração de IA usa o formato OpenAI-compatible; outros provedores
  precisam de um adaptador próprio.
- O assistente de seletores testa locators digitados e sugere alternativas;
  ainda não oferece seleção visual de elementos por clique nem inicia o
  Playwright Codegen automaticamente.
- A análise sem provedor é local e baseada em regras; a saída é uma hipótese,
  não uma correção comprovada.

## Como adicionar um novo site em cinco etapas

1. **Criar o JSON.** Copie `tests/example.json` para `tests/meu-site.json`.
2. **Definir identidade e domínios.** Atualize `id`, `name`, `description`,
   `site` e `allowedDomains`. Autorize o domínio do site e os domínios de CDN
   realmente necessários. A URL principal e cada redirecionamento/requisição
   de rede passam pela allowlist.
3. **Configurar ações e seletores.** Preencha a sequência `actions` com IDs
   únicos, tipos suportados e seletores válidos. Use referências
   `${NOME_DA_VARIAVEL}` para valores secretos em ações `fill`; não grave
   senhas no JSON. Para a ação `upload`, anexe os documentos no dashboard e
   use os nomes de arquivo gerados na propriedade `files`.
4. **Executar e validar.** Rode `npm run test:scenario -- meu-site` e confira
   status, etapas e código de saída. Para ativar o teste no catálogo, o `id`
   deve corresponder ao nome do arquivo sem `.json` e não deve ter
   `"status": "planejado"`.
5. **Analisar no dashboard.** Inicie o dashboard, selecione o roteiro e
   execute-o. Inspecione as etapas, erros, screenshots, trace e histórico.

Exemplo mínimo:

```json
{
  "id": "meu-site",
  "name": "Meu site",
  "description": "Valida uma página de exemplo.",
  "site": "https://example.com/",
  "allowedDomains": ["example.com"],
  "browser": {
    "headless": true,
    "slowMo": 0,
    "viewport": { "width": 1366, "height": 768 }
  },
  "timeout": 30000,
  "maxDuration": 300000,
  "actions": [
    { "id": "abrir", "type": "navigate" },
    {
      "id": "validar",
      "type": "assertText",
      "selector": "body",
      "expected": "Example Domain"
    },
    {
      "id": "capturar",
      "type": "screenshot",
      "selector": "body"
    }
  ],
  "evidence": {
    "screenshot": true,
    "trace": true,
    "maskedSelectors": []
  }
}
```

## Ações suportadas

Cada ação tem `id` único, `type`, descrição opcional e timeout opcional.
`timeout` por ação substitui o timeout padrão do roteiro.
`maxDuration` define o tempo máximo total da execução em milissegundos.

| `type` | Parâmetros | Comportamento |
| --- | --- | --- |
| `navigate` | `url` opcional | Navega para `site` ou URL HTTPS autorizada. |
| `click` | `selector` | Clica no primeiro elemento correspondente. |
| `fill` | `selector`, `value` | Preenche um campo; `value` pode ser `${VARIAVEL}`. |
| `wait` | `selector`, `state` opcional | Aguarda `attached`, `visible` (padrão) ou `hidden`. |
| `extract` | `selector`, `field`, `attribute` opcional | Extrai texto (até 100 elementos) ou atributo. |
| `assertText` | `selector`, `expected` | Aguarda o elemento conter o texto esperado. |
| `assertVisible` | `selector` | Aguarda o elemento ficar visível. |
| `assertURL` | `expected` | Valida a URL HTTPS final exata. |
| `screenshot` | `name` opcional | Captura a página inteira. |
| `select` | `selector`, `value` | Seleciona uma opção de `<select>`. |
| `upload` | `selector`, `files` | Anexa ao campo de arquivo até 10 documentos previamente carregados pelo dashboard. |

O schema rejeita JSON inválido, campos desconhecidos, IDs inválidos, ações
desconhecidas e parâmetros ausentes. Não existe ação `eval` nem execução de
JavaScript fornecido pelo roteiro. Arquivos com `"status": "planejado"` não
aparecem no catálogo até serem implementados.

## API local do dashboard

| Método e rota | Função |
| --- | --- |
| `GET /api/tests` | Lista roteiros válidos. |
| `POST /api/tests/:testId/execute` | Inicia um roteiro autorizado; retorna 202 e `executionId`. |
| `GET /api/executions` | Lista execuções; aceita filtros `testId`, `status` e `limit`. |
| `GET /api/executions/:executionId` | Consulta progresso ou resultado. |
| `DELETE /api/executions/:executionId` | Solicita cancelamento de uma execução ativa. |
| `GET /api/executions/:executionId/report.json` | Exporta o resultado JSON final. |
| `GET /api/executions/:executionId/report.html` | Gera relatório HTML do resultado final. |
| `GET /api/executions/:executionId/evidence/:file` | Baixa screenshot ou trace daquela execução. |
| `GET /api/compare?left=:id&right=:id` | Compara execuções concluídas do mesmo teste. |

A API só escuta em `127.0.0.1`; não a exponha publicamente sem autenticação,
proteção contra CSRF e revisão operacional.

## Histórico e evidências

Cada execução tem um UUID `executionId` e sua própria pasta:

```text
evidencias/execucoes/<executionId>/
├── result.json
├── final.png
└── trace.zip
```

`result.json` é atualizado durante a execução e persiste após reiniciar o
servidor. Screenshot e trace respeitam as opções `evidence.screenshot` e
`evidence.trace`. O Trace Viewer oficial pode abrir um trace assim:

```powershell
npx playwright show-trace evidencias\execucoes\<executionId>\trace.zip
```

### Capturas de exemplo

As imagens abaixo foram geradas por execuções reais e salvas em
`evidencias/prints/` para aparecerem também em visualizadores do README.

<table>
  <tr>
    <th>Cenário de notícias</th>
    <th>Site de exemplo</th>
  </tr>
  <tr>
    <td><img src="evidencias/prints/noticias.png" alt="Screenshot do cenário Hacker News" width="560"></td>
    <td><img src="evidencias/prints/example.png" alt="Screenshot do cenário example.com" width="560"></td>
  </tr>
</table>

Relatórios podem ser baixados no dashboard ou pelas rotas de exportação JSON e
HTML. PDF ainda não está implementado. A comparação destaca status e duração
por etapa; ela não compara automaticamente diferenças semânticas do DOM.

O padrão de retenção é 30 dias e no máximo 100 execuções. Configure
`EVIDENCE_RETENTION_DAYS`, `EVIDENCE_MAX_RUNS` e
`MAX_CONCURRENT_EXECUTIONS` no `.env` (a concorrência padrão é 2 e o máximo
aceito é 10). O limite de concorrência é compartilhado entre instâncias MCP e
dashboard no mesmo projeto usando locks em `evidencias/.execution-locks`.
Execuções e evidências mais antigas podem ser removidas ao concluir novas
execuções.

## Segurança e limitações

- Os roteiros só navegam por HTTPS e precisam declarar `allowedDomains`.
  Redirecionamentos e requisições do browser são validados, e destinos que
  resolvam para endereços privados/locais são bloqueados.
- A checagem DNS não fixa o IP usado pelo Chromium e não elimina risco de DNS
  rebinding. Use allowlists de domínios confiáveis e mantenha o processo em uma
  rede isolada, sem acesso a serviços internos sensíveis.
- WebSockets também precisam usar WSS e respeitar `allowedDomains`; conexões
  inseguras ou para destinos não autorizados são bloqueadas.
- Use somente sistemas e contas autorizados para teste. Não inclua ações
  destrutivas sem autorização e prefira ambientes de homologação.
- A API do dashboard é local. O servidor MCP também deve ser iniciado somente
  por um cliente confiável.
- O logger omite corpos e cabeçalhos HTTP e redige campos sensíveis comuns,
  tokens conhecidos e emails. Evite extrair dados pessoais sem necessidade.
- **Screenshots e traces podem conter conteúdo da página, dados de formulário,
  DOM e valores digitados.** `maskedSelectors` mascara screenshots, não remove
  dados dos traces. Em páginas autenticadas, prefira
  `"trace": false`, `"screenshot": false`, credenciais de teste e exclusão
  periódica das evidências.
- Requisições fora de `allowedDomains` são bloqueadas. Inclua domínios de CDN
  estritamente necessários no roteiro; não use curingas.
- O catálogo não aceita URLs vindas de parâmetros MCP ou da API; o cliente só
  escolhe IDs de roteiros previamente validados.

## Solução de problemas

**O Node não é encontrado:** instale Node.js 20+ e reinicie o terminal para
atualizar `PATH`.

**O Chromium não inicia:** rode `npx playwright install chromium`.

**`Roteiro não encontrado` ou não aparece no catálogo:** confira se o nome do
arquivo corresponde ao `id`, se o JSON é válido e se ele não está marcado como
`planejado`.

**`Domínio não autorizado` ou `Destino privado`:** revise a allowlist,
redirecionamentos e domínios de recursos requeridos. O framework bloqueia
localhost, IPs privados e hosts públicos que resolvam para endereços privados.

**Timeout ou seletor não encontrado:** confira o seletor e o estado de espera,
ajuste `timeout` na ação/roteiro e examine a etapa, o screenshot e o trace.

**Porta 3000 ocupada:** inicie com `$env:DASHBOARD_PORT = "3001"`.

## Testes de demonstração e estrutura

- `tests/noticias.json`: extração real do Hacker News.
- `tests/example.json`: roteiro público pequeno para verificar título, texto,
  screenshot e trace.
- `tests/noticias-falha.json`: seletor propositalmente inexistente.
- `tests/login.json`, `tests/formulario.json` e `tests/pesquisa.json`: ainda
  planejados.
- `npm run test:trace`: script legado separado; usa `SITE` do `.env` e não é
  a suíte de testes do framework.

```text
core/              Validação, segurança, ações, executor, serviço e repositório
tests/             Roteiros JSON, documentos de upload e execução pelo terminal
automated-tests/   Testes automatizados do framework
dashboard/         Interface genérica de troubleshooting
evidencias/        Histórico, screenshots e traces
server.js          Ferramentas MCP
dashboard-server.js API e servidor local do dashboard
```
