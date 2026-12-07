# jonIAs — Assistente de Aulas (anotações em tempo real)

## Visão geral

Sistema web em que o assistente **jonIAs** assiste a uma aula junto com o
aluno/professor: captura o áudio do microfone, transcreve a fala em tempo real e usa
a API do Claude para gerar anotações em tópicos, exibidas em cards conforme a aula
avança. Ao encerrar, gera um resumo estruturado. As aulas ficam salvas em SQLite,
protegidas por login, e podem ser revisitadas e exportadas em PDF ou Word.
Dark mode, pensado para projeção em sala.

O jonIAs também é a **central de dados e IA** da operação comercial: ingere o CDR
do PABX (upload de CSV) e as oportunidades do CRM **Omie** (upload da planilha
.xlsx "Planilha de Oportunidades"), sincroniza matrículas e turmas do MySQL da
Unyflex como cópia local, e unifica tudo no modelo canônico (tabela `pessoas`) —
base para as métricas e relatórios da Etapa 2. (O importador anterior, do
Ramper, foi substituído pelo do Omie.)

## Identidade: o assistente jonIAs

- O robozinho assistente chama-se **jonIAs** — homenagem ao fundador da empresa,
  Jonias, com "IA" destacado no meio referenciando inteligência artificial.
- **Grafia oficial e obrigatória: `jonIAs`** — j minúsculo, IA maiúsculo, s
  minúsculo. Nunca "Jonias", "JonIAs", "jonias" ou "JONIAS" na interface.
- Na renderização, o "IA" recebe o gradiente de acento: `jon<span class="grad">IA</span>s`
  (no PDF/DOCX, o "IA" vai em ciano `#38d6e0`).
- Mensagens de estado têm personalidade leve e citam o nome:
  "jonIAs está ouvindo…", "jonIAs está anotando…", "jonIAs pausado",
  "jonIAs está salvando e resumindo a aula…", "jonIAs pronto para começar".
- Título/cabeçalho padrão: "jonIAs — Assistente de Aulas". Exportações levam o
  rodapé "Gerado por jonIAs — Assistente de Aulas".
- Manter essa consistência em qualquer tela, mensagem ou documento novo.

## Stack

- Frontend: HTML/CSS/JS puro, sem build (páginas: login, lista, sessão ao vivo, visualização).
- Backend: Node.js + Express 5 (`server.js`), sessão via `express-session` com store
  persistente em SQLite (`better-sqlite3-session-store`, tabela `sessions`).
- Autenticação: tabela `usuarios` com senha em **argon2id** (`argon2`, em `auth.js`);
  o primeiro admin é semeado no startup a partir de ADMIN_USER/ADMIN_PASS do .env.
- Banco: SQLite via `better-sqlite3` (`aula-ai.db`, no .gitignore; WAL + foreign keys),
  com **migrações versionadas por `PRAGMA user_version`** em `db.js`.
- Transcrição: **Web Speech API** (`SpeechRecognition`), `pt-BR`, contínuo com
  `interimResults` e **reinício automático** no `onend` (o Chrome derruba o
  reconhecimento periodicamente mesmo em modo contínuo).
- IA: `@anthropic-ai/sdk`, modelo **`claude-haiku-4-5`**.
- Exportação: **puppeteer-core** (usa o Chrome já instalado, `channel: "chrome"` —
  sem download de Chromium) para PDF; biblioteca **docx** para Word.
- Ingestão: **csv-parse** (CDR, upload como text/plain via `file.text()`);
  **exceljs** (planilha .xlsx do Omie, upload binário via `arrayBuffer()` +
  `express.raw`); **mysql2** para a sincronização somente-leitura da Unyflex.

## Estrutura

```
aula-ai/
├── server.js        # Express: login/sessão, páginas, CRUD de aulas, IA, exportação
├── db.js            # conexão better-sqlite3 + migrações (PRAGMA user_version)
├── auth.js          # hash argon2id, rate limit progressivo do login, seed do admin
├── importacao.js    # ingestão: CDR do PABX (CSV) e oportunidades do Omie (.xlsx)
├── sincronizacao.js # sync incremental do MySQL Unyflex → SQLite + cruzamento
├── exportacao.js    # geração de PDF (puppeteer) e DOCX (docx) + template HTML
├── login.html       # tela de login              (rota /login)
├── aulas.html       # lista "Minhas Aulas"       (rota /aulas)
├── index.html       # sessão ao vivo             (rota /aula-ao-vivo?id=N)
├── aula-view.html   # visualização de encerrada  (rota /aula?id=N)
├── central.html     # central de dados           (rota /central)
├── relatorios.html  # períodos e métricas        (rota /relatorios)
├── saude.html       # saúde dos dados            (rota /saude)
├── tv.html          # painel público da sala     (rota /tv?token=)
├── metas.html       # painel de metas            (rota /metas)
├── territorio.html  # inteligência por território (rota /territorio)
├── metricas.js      # motor de métricas em SQL puro + saúde + payload TV
├── feedback.js      # Etapa 3: dossiê de fatos + prompt do feedback individual (IA)
├── territorio.js    # território: referência PR/SC, casamento cidade→município, cobertura
├── prospeccao.js    # prospecção ativa: importação, tela de trabalho, carteiras, gerencial
├── cruzamento.js    # Fase 4: CDR × prospecção/Omie/matrículas (classe por ligação, painéis)
├── caderno.js       # CADERNO DO DIA da Rota (migração 49): anotações por vendedor+data, contato novo a partir do item, Cadernos da semana (admin)
├── rota.js          # Rota do dia: campanha por setor, geração 17h, bloqueio por telefone, baixa CDR/manual, painel, Agenda 2027 (migração 50)
├── feriados.js      # feriados (migração 33): dia útil = seg–sex fora da tabela — Rota, metas e TV
├── fimdeano.js      # ROTA FINALIZAÇÃO DE ANO (migração 36): faixas alfabéticas, plano curso×dia, publicar, contador R$ 500 mil
├── fim-de-ano.html  # plano (admin, editável) / "ROTA FINALIZAÇÃO DE ANO" (vendedor)  (rota /fim-de-ano)
├── marketing.js     # MARKETING (migrações 39–42): e-mail por turma (check, atraso, exclusão de turma), ADS em 5 slots, check semanal de WhatsApp, payload da tela MARKETING da TV
├── marketing.html   # área do marketing (rota /marketing; papel marketing e admin) — js/marketing.js + js/planner.js
├── planner.js       # PLANNER DE CONTEÚDO (migração 41): importa as planilhas do planner (XML via jszip), estados com carimbo, atraso, turmas
├── dados/planner_status_migrados.json # os 12 status de novembro tirados do artifact antigo (aplicados na importação, sem carimbo)
├── scripts/diagnostico-emails-marketing.js # SÓ LEITURA: turmas futuras e envios de e-mail nas regras 30/15/7 e 60/30/15
├── scripts/diagnostico-fim-de-ano.js # SÓ LEITURA: faixas × IBGE, aptos por vendedor/setor, faturamento nov/dez × PDF, dias úteis
├── scripts/diagnostico-saida-vendedor.js # SÓ LEITURA: ANTES da saída de vendedor do fim de ano — rastro, faixa em 4 blocos × inteira, órgãos, rotas, cotas
├── scripts/diagnostico-cobertura.js # SÓ LEITURA: Fase 0 da tela de cobertura — telefone tocado × contato abordado (estrito e opção b) × município alcançado, por UF/regional/aba/curso/vendedor, projeção até o fim da captação
├── scripts/conferir-saida-vendedor.js # SÓ LEITURA: DEPOIS — contador, cotas × lacuna, o que sobrou no nome dele, itens do bloco novo nas rotas, telefone repetido
├── prospeccao.html  # prospecção: Trabalho / Gerencial / Cores e status / Cobertura (rota /prospeccao)
├── patrimonio.js    # PATRIMÔNIO (migrações 43–45): importação, entrega/devolução/transferência com termo assinado, cancelamento, via impressa, meus itens
├── patrimonio.html  # Itens / Termos / Locais / Gerencial (rota /patrimonio; papel patrimonio e admin; funciona no celular) — js/patrimonio.js
├── escopo.js        # papéis (admin | vendedor | marketing | patrimonio | colaborador) e escopo por regional (campanha própria da Rota: prospecção livre) — corte no servidor
├── usuarios.html    # usuários e carteiras (rota /usuarios, admin)
├── trocar-senha.html # troca de senha (obrigatória no 1º acesso)
├── meu-painel.html  # painel do vendedor: métricas próprias × metas + "Meus itens de patrimônio" (qualquer papel com pessoa; patrimonio/colaborador veem só os itens)
├── js/nav.js        # menu por papel via /api/sessao (conveniência; a proteção é nas rotas)
├── dados/           # referência versionada (CSV de regionais, JSONs do IBGE, mapa SVG)
├── scripts/gerar-referencias-territorio.js  # regenera dados/ a partir do IBGE (precisa de internet)
├── backup.js        # backup automático diário (03:00 Brasília, API online, integrity_check, retenção 7+4)
├── scripts/banco.js # manutenção do SQLite: conferir | verificar | checkpoint | backup (deploy seguro)
├── scripts/viabilidade-rota.js # SÓ LEITURA: estoque de uma campanha da Rota por consultor/regional
├── scripts/simular-fila.js # SÓ LEITURA: simula a fila da Rota dia a dia numa CÓPIA temporária do banco (rota.js real)
├── scripts/simular-setores.js # SÓ LEITURA: Rota por setor de vendedor — estoque, bloqueados pelo histórico, regras T/V/E, complementos
├── scripts/diagnostico-pipeline.js # SÓ LEITURA: pipeline por consultor/dia, ticket zero/retroativo, conversão
├── scripts/carteira-consultor.js # SÓ LEITURA: carteira de um consultor e as regionais que ficam órfãs se ele sair
├── DEPLOY.md        # procedimento de deploy em produção (Docker) e migração do banco p/ o volume
├── .dockerignore    # a imagem NUNCA leva banco (*.db, -wal, -shm), backups/, data/, planilhas, .env nem node_modules
├── Dockerfile       # 2 estágios: npm ci --omit=dev com toolchain → node:22-bookworm-slim
├── docker-compose.yml # serviço jonias: DB_PATH, NODE_ENV, env_file, volume ./data (Traefik no override, fora do git)
├── css/style.css    # tema dark completo (robô, listas, modais, login, view, central)
├── js/
│   ├── markdown.js  # conversor MD→HTML compartilhado (navegador + servidor/PDF)
│   ├── app.js       # sessão ao vivo (SpeechRecognition, blocos, encerramento)
│   ├── aulas.js     # lista, busca, criar/renomear/excluir
│   ├── aula-view.js # visualização + links de exportação
│   ├── central.js   # uploads, sincronização e histórico de ingestões
│   ├── territorio.js # cobertura do casamento + revisão manual (Fase 1)
│   ├── caderno.js   # caderno do dia ao lado da Rota + formulário de contato novo + seção 📒 na gaveta
│   ├── rota.js      # aba Rota de /prospeccao (usa a tabela de js/prospeccao.js em "modo rota")
│   └── login.js
├── aula-ai.db       # SQLite local (gerado em runtime, ignorado no git; produção: DB_PATH no volume)
└── .env             # ANTHROPIC_API_KEY, SESSION_SECRET, ADMIN_*, MYSQL_*, TV_TOKEN, DB_PATH
```

## Como rodar

```
npm install
copy .env.example .env    # preencher ANTHROPIC_API_KEY e SESSION_SECRET
npm start
```

**`SESSION_SECRET` é obrigatório** — sem ele o servidor sai na hora (a mensagem
mostra como gerar). `ADMIN_USER`/`ADMIN_PASS` são usados **apenas** para semear o
primeiro admin quando a tabela `usuarios` está vazia (padrão do example:
unyflex/unyflex); alterá-los depois não muda a senha no banco. As migrações rodam
sozinhas no `require("./db.js")` do startup.

**Caminho do banco (`DB_PATH`)**: sem a variável, o banco é `./aula-ai.db` na
raiz (desenvolvimento). Com ela, é o arquivo indicado — em produção
`DB_PATH=/app/data/aula-ai.db`, dentro do diretório montado como volume
(`./data:/app/data`; diretório, nunca bind de arquivo único, porque `-wal` e
`-shm` ficam ao lado do `.db`). O boot **falha alto** (sai sem criar nada)
se `DB_PATH` aponta para diretório inexistente/não gravável ou para arquivo
que não existe (`DB_CRIAR_NOVO=1` libera criar um banco novo de propósito), e
se `NODE_ENV=production` estiver sem `DB_PATH`. Todo boot loga
`🗄 Banco: <caminho absoluto> (DB_PATH|padrão local) · user_version N · N
contato(s) de prospecção` — a primeira coisa a conferir depois de um deploy.

⚠ **O banco LOCAL (`./aula-ai.db`) não espelha a produção.** Em 18/11/2026,
uma checagem de sintaxe que carregou o `db.js` sem `DB_PATH` migrou o banco
local, POR ENGANO, de `user_version` 36 para 44. As migrações 37–44 (incluindo
as do patrimônio, 43–44) rodaram sobre os dados locais antigos, e a produção
estava na 42. Para diagnosticar algo do comercial pelo banco local, lembrar
que ele tem esquema mais novo e dados mais velhos que os da produção. Para
reproduzir a produção, usar um backup dela (`scripts/banco.js backup`).
Checagem de sintaxe é com `node --check`, nunca com `require`. Teste que
abre o banco usa `DB_PATH` apontando para uma cópia.

⚠ **Agendadores só em produção (2026-11-19, decisão do usuário).** Em
19/11/2026, um servidor de teste subido com `DB_PATH` numa cópia disparou
sozinho o sync diário da Unyflex contra o MySQL de produção (só leitura, mas
instância de teste não pode falar sozinha com sistema de produção). Desde
então os timers do boot (`server.js`: tique da Rota de 5 min, backup diário,
tique do marketing com o sync diário da Unyflex) só sobem com
`NODE_ENV=production`; fora dela o boot loga `⏸ Agendadores DESLIGADOS`.
`AGENDADORES=1` liga de propósito. Os botões continuam (sincronizar, backup
agora, gerar rotas), e o boot ainda faz uma vez a geração da Rota e dos
envios do marketing — só na cópia, sem falar com nada externo. **Timer novo
que fale com sistema externo entra dentro desse `if`.** Servidor de teste
também não deve ter `MYSQL_*` se não for testar o sync.

Abrir `http://localhost:8000` no Chrome → redireciona para /login.
**Modo de teste:** `?bloco=30` na URL da sessão ao vivo reduz o bloco de 400
para 30 palavras.

## Deploy seguro (produção)

Procedimento completo, passo a passo, em **`DEPLOY.md`** (inclui a migração
única do banco de `/app/aula-ai.db` para o volume). O incidente que motivou
(2026-09-22): o app gravava em `/app/aula-ai.db`, fora do volume, e cada
`docker compose build` + `up` recriava o container com o banco da imagem —
dados da equipe perdidos. A causa era o `COPY . .` do Dockerfile do servidor
sem `.dockerignore`, que empacotava o `aula-ai.db` local na imagem.
**`Dockerfile` e `docker-compose.yml` são versionados desde 2026-09-23.** O
Dockerfile tem dois estágios, com `npm ci --omit=dev` num estágio que tem
python3/make/g++: `better-sqlite3` compila quando não há binário pronto para
a versão do Node, e a falta desse estágio foi medida no build. O compose traz
`DB_PATH`, `NODE_ENV=production`, `env_file: .env`, `init: true` e
`./data:/app/data`. Labels, rede e domínio do Traefik ficam em
`docker-compose.override.yml`, só no servidor e no `.gitignore`, com modelo em
`docker-compose.override.example.yml`. O nome do serviço (`jonias`) tem de ser
igual ao do container que já roda. O `.dockerignore` barra também
`node_modules/` e `.env`, que entra só pelo `env_file`. Regras:

- **Backup antes de todo deploy**: `node scripts/banco.js backup
  /app/data/aula-ai.db /app/data/backup-<data>.db` (API de backup online do
  SQLite: consistente com o app rodando, arquivo único) + `conferir` para o
  retrato "antes"; copiar backups para fora do servidor.
- **Nunca copiar o banco local por cima do de produção** (bases diferentes; a
  de produção tem o trabalho da equipe) e nunca empacotar banco na imagem
  (`.dockerignore` com `**/*.db` — sem `**/` só casa na raiz do contexto).
- **Conferir depois de subir**: a linha `🗄 Banco:` do log tem de dizer
  `/app/data/aula-ai.db (DB_PATH)` com a contagem de contatos esperada;
  `scripts/banco.js conferir` mostra user_version, quick_check, contagens das
  tabelas de trabalho, carimbos mais recentes e as últimas importações
  recusadas com o motivo. Comparar com o "antes".
- `stop` preserva o container (e o banco dentro dele); `down`/`up` com imagem
  nova destroem. `scripts/banco.js` roda em imagem que ainda não o tem:
  `docker compose exec -T <serviço> node - conferir <db> < scripts/banco.js`.

### Backup automático (2026-10-06)

`backup.js`, iniciado no boot do `server.js` (decisões do usuário):

- **Quando**: todo dia depois das 03:00 de Brasília, com um timer no Node.
  A imagem slim não tem cron, e cron no host ficaria fora do repositório. O
  timer confere no boot (+1 min) e a cada 10 min se já há backup VERIFICADO
  feito hoje depois das 03:00; se não houver, faz um. Assim, um container
  que reinicia a qualquer hora recupera o dia. Um `.db.tmp` deixado por um
  reinício no meio do backup é apagado. Depois de uma falha, nova tentativa
  de hora em hora.
- **Como**: `wal_checkpoint(TRUNCATE)` → `db.backup()` (API online do SQLite,
  nunca cópia de arquivo) num `.tmp` → `journal_mode = DELETE` (arquivo
  único de verdade; o app religa o WAL ao abrir o banco restaurado) →
  `PRAGMA integrity_check` no arquivo gerado → nome final.
- **Registro**: `.json` ao lado de cada backup (criadoEm, bytes, contatos,
  usuarios, user_version, integridade, checkpoint, duração, erro) e uma linha
  em `backups.log`. Falha também deixa `.json`.
- **Onde**: `BACKUP_DIR` ou `backups/` ao lado do banco. Em produção é
  `/app/data/backups`, dentro do volume, e persiste a deploy.
- **Retenção**: um por dia (o último verificado do dia); os 7 dias mais
  recentes; e o último verificado de cada uma das 4 semanas anteriores às
  dos diários. O resto é apagado sozinho, só arquivos com o padrão de nome
  `aula-ai-AAAA-MM-DD-HHMM[-manual].(db|json)`. O último verificado nunca
  sai.
- **`/saude`**: cartão "Backup do banco" com data, tamanho, contatos,
  verificação, alerta com mais de 48 h ou falha, a lista mantida e o botão
  "Fazer backup agora".
- **Restauração**: passo a passo em `DEPLOY.md`, Parte E, com ensaio num
  segundo container. `scripts/banco.js verificar` faz o `integrity_check`
  completo antes de restaurar.
- **Ensaio feito em 2026-10-06** em Docker local, com a imagem desta versão:
  backup automático no container (26.000 contatos, ok, 13 s em bind mount do
  Windows) → banco "estragado" → passos 1–9 → dados do backup de volta, WAL
  religado, login ok; passo 11 (desfazer) e o container de ensaio com
  `traefik.enable=false` também conferidos.

## Banco de dados

Esquema versionado por `PRAGMA user_version` (migrações em `db.js`, uma transação
por versão; a migração 1 é o baseline idempotente — bancos novos e antigos passam
pelo mesmo caminho). Versão atual: **50**. Migração que recria tabela referenciada
por outras (`importacoes`, na 20 e na 43) é marcada com `desligarFk`: o runner desliga
`foreign_keys` fora da transação, confere `foreign_key_check` ao fim e religa.

- `aulas(id, nome, data_criacao, status, duracao, transcricao_completa, resumo_md, usuario_id → usuarios)`
  — `status`: `em_andamento` | `encerrada`; `duracao` em segundos; datas em ISO 8601.
  `usuario_id` é nullable no esquema (limitação do ADD COLUMN do SQLite), mas o
  seed faz o backfill e a aplicação sempre grava o dono.
- `anotacoes(id, aula_id → aulas ON DELETE CASCADE, texto, timestamp)`.
- `usuarios(id, login UNIQUE, senha_hash argon2id, nome, papel='admin', ativo, criado_em)`.
- `login_bloqueios(chave PK, falhas, bloqueado_ate)` — chaves `ip:<ip>` e `login:<login>`
  do rate limit do login.
- `sessions` — criada/gerida pelo `better-sqlite3-session-store`.

Central de dados (migração 4; datas/horas operacionais em **horário local**, sem Z):

- `pessoas(id, nome, ramal UNIQUE, crm_user_id UNIQUE, wallet_nome UNIQUE, ativo, entra_feedback, nomes_alternativos)`
  — unifica os identificadores dos consultores; `nomes_alternativos` é um JSON
  array com os nomes completos como aparecem no "Vendedor" do Omie; seed com os
  6 originais + **Eduardo (migração 17, 2026-09-04)** — "Andrey Eduardo Dudek"
  no wallet/Vendedor, exibido como Eduardo, ramal 2001, flags 1/1/1, metas
  padrão (`crm_user_id` do Eduardo e do Frederico pendentes; **Renato voltou a
  rankings, metas e feedback na migração 14** — flags 1/1/1). ⚠ **Ramal 2001 consolidado no Eduardo SEM vigência
  (2026-09-04)**: o ramal era do Hirlan (que ficou sem ramal e segue em
  `OCULTOS_TEMPORARIOS_TV`); a migração 17 reatribuiu TODO o histórico de
  `ligacoes.ramal = '2001'` ao Eduardo, inclusive as ligações de agosto que
  apareciam como do Hirlan (250 no banco local; o número de produção sai no log
  do deploy). Relatórios/snapshots congelados antes dessa data guardam essas
  ligações no Hirlan e **não batem** com um recálculo — terceira quebra de
  comparabilidade, ao lado da taxa de atendimento e das turmas `unyflex = 1`.
  **Jhonnata (migração 26, 2026-09-25)**: Jhonnata Henrick de Lima Ribeiro,
  exibido como Jhonnata; "Jhonnata" no Vendedor do Omie, e `nomes_alternativos`
  com o nome completo e as combinações prováveis (`NOMES_JHONNATA` em `db.js`,
  casamento exato), ramal 2004,
  `crm_user_id` 55622 (painel Unyflex), flags 1/1/1, metas padrão. ⚠ **Ramal
  2004 COM vigência** — decisão oposta à do 2001: o 2004 tinha 1.411 ligações
  do Douglas desde 01/12/2025 em produção, e o histórico fica com quem ligou.
  `ramal_vigencias(ramal, pessoa_id, vigente_desde, vigente_ate)` (datas
  locais inclusivas, NULL = aberto): 2004 é do Douglas até 2026-09-21 e do
  Jhonnata desde **2026-09-22** (data de entrada informada pelo usuário). O
  importador do CDR consulta essa tabela ANTES de `pessoas.ramal` (ramal sem
  vigência segue a regra de sempre) — sem isso, reimportar um CSV antigo
  devolveria as ligações do Douglas ao dono atual, porque o upsert refaz
  `pessoa_id`. A migração passa ao Jhonnata só as ligações do 2004 com
  `data_hora ≥ 2026-09-22` (o número sai no log do deploy). Douglas fica sem
  ramal em `pessoas` e segue em `OCULTOS_TEMPORARIOS_TV`. **Quarta quebra de
  comparabilidade (2026-09-25)**, menor que as outras: relatório ou snapshot
  congelado com ligações do 2004 a partir de 22/09 as guarda no Douglas, e um
  recálculo as põe no Jhonnata. A mesma migração acrescentou "Paulo Sergio
  Orfanelli" à Gerencial (2 oportunidades do Omie estavam sem match).
  `tipo`: consultor | canal;
  `entra_painel` controla as visões de prospecção da TV (dia/semana/rankings);
  `entra_tv = 0` oculta de TODAS as visões da TV, mês incluído. As duas flags
  são só da TV — relatórios internos ignoram. Canais: **Unyflex** (balcão) e
  **Gerencial** (migração 14; wallet `Gerencial` + qualquer wallet contendo
  "gere", regra explícita em `resolverWallet`; oportunidades do Omie com
  vendedor Paulo/Gustavo via `nomes_alternativos` = Paulo, Gustavo, Paulo
  Orfanelli). Canal nunca entra em ranking de ligações/leads, metas ou
  feedback; Gerencial aparece na TV só em receita (cartão no MÊS + pódio de
  receita da semana) e conta para a meta da equipe se
  `meta_equipe_inclui_gerencial = '1'`.
- `configuracoes(chave PK, valor)` — chave→valor global; `tv_som` ('0'/'1',
  nasce '0': silêncio é o padrão da TV), alterada pelo toggle da /central via
  `GET/PUT /api/config/tv`; `tv_ocultos_aplicados` (JSON) é escrita pelo
  reforço de ocultação no boot (ver abaixo), não editar à mão;
  `meta_equipe_inclui_gerencial` ('0'/'1', nasce '0') — toggle na /metas via
  `PUT /api/metas/config`.
- `importacoes(id, tipo cdr|oportunidades|mysql, arquivo_nome, hash_sha256, linhas_*, registros_novos/atualizados/identicos, detalhes_json, status, erro, usuario_id, iniciado/concluido_em)`
  — auditoria de toda ingestão: cada número tem origem explicável.
- `ligacoes(id, cdr_id UNIQUE, data_hora, ramal, pessoa_id, numero_a/b, sentido, fila, duracao_seg, atendida, eventos, gravacao, tem_evento_atendida, evento_falha, atendida_em, encerrada_em, tempo_toque_seg, tempo_conversa_seg, importacao_id)`
  — 1 linha = 1 ligação real (eventos do CDR agrupados por ID, `max()` da
  duração). `duracao_seg` é a duração **bruta** do arquivo (toque + conversa);
  os sinais (`tem_evento_atendida`, `evento_falha`, `atendida_em`,
  `encerrada_em`) ficam persistidos e `atendida`/`tempo_toque_seg`/
  `tempo_conversa_seg` são derivados deles — regra recalculável por SQL, sem
  reimportar.
- `oportunidades(id, numero UNIQUE "2026/00583", conta, cnpj_cpf, solucao, titulo, contato, vendedor, pessoa_id, tipo_cliente, fase_atual, status, motivo_conclusao, fase_01..06_em, produtos/servicos/recorrencia/ticket_centavos, meses, temperatura, origem, vertical, telefone, celular_1/2, email, incluido/atualizado_em, extras_json, importacao_id)`
  — modelo do Omie. `fase_atual` (01_Lead novo, 02_Qualificação, 03_Negociação,
  06_Conclusão) e `status` (Ativo, Perdido, Conquistado) são **dimensões
  independentes**; `fase_NN_em` guarda a data de entrada em cada fase (as fases
  04/05 vêm nas colunas sem nome "Data de -"/"Data de --"); telefones só
  dígitos (futura chave de cruzamento com matrículas); dinheiro em centavos.
- `oportunidade_mudancas(id, oportunidade_id, campo fase_atual|status|motivo_conclusao|ticket_centavos, valor_anterior, valor_novo, observado_em, importacao_id)`
  — histórico de mudanças entre importações ("ficou N dias em Qualificação").
- `turmas(id = classes.id, nome = title, subtitulo = subtitle, start_date, end_date, unyflex, sincronizado_em)` e
  `matriculas(id = enrollments.id, turma_id, student_id, aluno_* normalizados, wallet, pessoa_id, status, valor_centavos, oportunidade_id, match_metodo, match_confianca, criada_em, sincronizado_em)`
  — cópia local do MySQL por **upsert incremental** (`enrollments.updated_at`
  desde o último sync, margem de 3 dias; primeiro sync completo; nunca DELETE;
  **turma que ainda não existe na cópia local recebe todas as matrículas,
  sem corte incremental** — é assim que uma mudança de filtro traz histórico
  sem recriar o banco). `turmas.unyflex` (migração 15) é a flag da origem,
  para separar por SQL a receita das turmas `unyflex = 1`.
  `status = 'canceled'` **não conta como receita**; matrícula com aluno órfão na
  origem é mantida com dados em branco (nunca descartada em silêncio).
- `metas(id, pessoa_id NULL=padrão, indicador, valor, vigente_desde/ate)` —
  **migração 29 (2026-10-02)**: `pipeline_dia` (centavos, padrão R$ 8.400
  desde 2026-10-05) substitui `leads_dia`/`leads_mes`, encerradas em
  2026-10-04 (histórico preservado; ver "Meta de pipeline" no roadmap) —
  indicadores (CHECK, migração 16): diários `ligacoes_dia|leads_dia|
  matriculas_dia|receita_dia` (mandam em HOJE/SEMANA da TV e nos relatórios,
  × dias úteis), **semanal `receita_semana`** (por vendedor, número próprio —
  não é receita_dia × 5; visão RECEITA DA SEMANA da TV, escopo `semana` em
  `/metas`), mensais `ligacoes_mes|leads_mes|matriculas_mes|receita_mes`
  (visão MÊS da TV) e da EQUIPE `receita_semana_equipe|receita_mes_equipe`
  (sempre `pessoa_id NULL`; alvo próprio, **não** a soma das individuais).
  Receita sempre em centavos. Seed: 45/14/1,3 por dia e receita_mes =
  7.500.000 (R$ 75.000/mês por consultor) desde 2026-01-01, receita_semana =
  2.000.000 (R$ 20.000/semana) desde 2026-09-04; os demais nascem vazios e
  são definidos no painel `/metas`. ⚠ **Inconsistência conhecida e
  deliberadamente não corrigida (2026-09-04)**: R$ 20.000/semana × 52 ÷ 12 ≈
  R$ 86.667/mês, acima da meta mensal de R$ 75.000 — `/metas` mostra essa
  projeção ao lado do campo (célula e modal, ao vivo); a decisão é do usuário.
  `pessoa_id NULL` = padrão herdado por quem não tem meta própria. **Vigência**: editar cria linha nova a partir
  da data escolhida e fecha a aberta anterior em `vigente_ate = data − 1`
  (`gravarMetas` em `metricas.js`); nada é apagado (exceção: linha da MESMA
  data é corrigida/removida — nunca valeu para dia anterior); data anterior à
  última vigência → 400. `metasVigentes(de, ate)` é intersecção (a de
  `vigente_desde` mais recente vence o período inteiro — sem rateio quando a
  meta troca no meio do período; limitação documentada).
- `periodos(id, nome, data_inicio, data_fim)` — períodos de relatório (Etapa 2).
- `feedbacks(id, periodo_id, snapshot_id, pessoa_id, modelo, fatos_json, texto_md, criado_em, usuario_id)`
  — feedbacks individuais gerados por IA (migração 13). `fatos_json` guarda o
  dossiê EXATO enviado ao modelo (texto sempre auditável contra números
  congelados); gerar de novo insere nova linha — versões antigas ficam.

Território (migração 18, 2026-09-09; módulo `territorio.js`; **zero IA**):

- `regionais(id, uf, sigla, nome, cidade_polo, UNIQUE(uf, sigla))`,
  `municipios(codigo_ibge PK, uf, nome, nome_normalizado, regional_principal_id → regionais)`,
  `regional_municipios(regional_id, codigo_ibge, ordem)` — referência de PR/SC
  carregada em **todo boot** por `carregarReferencias()` (idempotente) a partir
  de `dados/municipios_ibge_PR_SC.json` (694 municípios com código IBGE) e
  `dados/regionais_municipios_PR_SC.csv` (CSV do usuário: `uf;sigla_regional;
  nome_regional;cidade_polo;municipio`, BOM + `;`; 40 regionais, 714 vínculos).
  **20 municípios do PR estão em duas regionais**: `regional_municipios` guarda
  todos os vínculos e `regional_principal_id` elege a que conta (decisão do
  usuário, 2026-09-09: mapa do estado e totais usam só a principal, então
  regionais somam igual ao estado; a outra regional mostra o município como
  "compartilhado", à parte). Padrão da principal = primeira ocorrência no CSV;
  alterável em `/territorio` e preservada nos boots seguintes. Município do
  CSV inexistente no IBGE → **erro fatal no boot**; CSV ausente → aviso alto,
  app sobe sem regionais. Vínculo que sumiu do CSV é removido (é referência).
- `municipio_apelidos(id, cidade_norm, uf_norm, resultado municipio|fora|ignorar|pendente, codigo_ibge, metodo, confianca, distancia, amostra_original, criado_em, usuario_id, UNIQUE(cidade_norm, uf_norm))`
  — 1 linha por chave (cidade normalizada, UF normalizada). Resultado
  automático **nunca é sobrescrito** (estável entre syncs); resolução manual
  (`metodo = 'manual'`) substitui e nunca é perguntada de novo.
- `matriculas` ganhou `aluno_estado` (students.state, trim), `aluno_cep` (só
  dígitos), `codigo_ibge`, `municipio_metodo`, `municipio_confianca`. A
  migração marca `configuracoes.sync_completo_pendente = '1'`: o sync
  seguinte ignora o corte incremental e reprocessa tudo (as antigas não
  passariam pelo `updated_at`); a marca é apagada ao concluir.
- **Casamento cidade → município** (`cruzarMunicipios()`, ao fim de cada sync
  e após cada resolução manual; 6 k linhas, ~50 ms): `normalizarCidade`
  desfaz mojibake (latin1→utf8), extrai sufixo de UF ("Toledo - PR",
  "Curitiba (Paraná)" — hífen colado como "Ji-Paraná" é nome), tira acento/
  pontuação/caixa e aplica `d + vogal → do` ("D'Oeste", "D IGUAÇU");
  `normalizarUf` aceita sigla, nome por extenso, sigla embutida e, sem state,
  a **faixa de CEP** (80000–87999 = PR, 88000–89999 = SC, resto = OUTRA).
  Camadas, na ordem: `exato_uf` (nome + UF, alta) → `exato` (nome único em
  PR+SC sem UF, alta) → `fora_uf`/`fora_cep`/`fora_brasil` (média; o último
  usa `dados/municipios_brasil.json`) → `aproximado` (Levenshtein ≤ min(2,
  20% do tamanho), candidato único, média) → `pendente` (`sem_uf` = homônimo
  PR/SC sem UF, `conflito_uf` = "Concórdia/PR", `sem_match`). Nunca palpite.
  Na matrícula, resolução manual grava `manual` | `manual_fora` |
  `manual_ignorar` em `municipio_metodo`. Medido em 2026-09-09 (5.784
  matrículas válidas): 90,5% casadas / 92,2% da receita; 5,2% fora de PR/SC
  (7,5% da receita); 11 chaves pendentes (R$ 16 k).
- "Período inteiro" em `/territorio` exclui matrículas com `criada_em NULL`
  (44 na base, R$ 2.690) — elas nunca entram em período nenhum dos
  relatórios; a tela mostra a contagem à parte (`semData`).
- **Migração 19 (2026-09-09)**: `matriculas.aluno_uf` = UF resolvida (state,
  sufixo da cidade ou faixa de CEP — agora com a tabela de faixas de **todas**
  as UFs, então `fora_cep` sabe o estado) e, para município casado, a UF do
  município; é o que permite "Outros estados" por UF em SQL. Marca
  `configuracoes.territorio_recruzar_pendente = '1'`: o boot reprocessa o
  casamento uma vez (`recruzarSePendente()`) e apaga a marca. Apelido
  automático cuja chave sumiu das matrículas é removido no cruzamento (o
  manual fica).
- **Revisão em lote**: `pendencias()` devolve, por chave, amostras da cidade,
  estado e CEP como vieram, e uma `sugestao` heurística com motivo (campos
  cidade/estado trocados, homônimo em outra UF, município contido no texto,
  prefixo único, ≤ 2 letras em nome ≥ 6, vários CEPs de cidades diferentes →
  ignorar, texto ≤ 4 letras → ignorar, cidade que existe em outra UF → fora).
  A tela pré-preenche e o usuário confirma em lote (`POST
  /api/territorio/apelidos/lote`, valida tudo antes de gravar, reprocessa uma
  vez). O botão CEP consulta ViaCEP/BrasilAPI **pelo navegador do revisor** —
  o servidor nunca acessa a internet.
- **Agregação (`agregarTerritorio(de, ate)`)**: municípios (os 694, com zero
  e `temHistorico`), regionais **só pela principal** (compartilhados à parte,
  com `contadoEm`), estados, `outrosEstados` por UF, `semMunicipio` por grupo,
  total e `conferencia` com 4 elos (municípios = regionais [+ sem regional] =
  estados; estados + outros + sem município = total; total =
  `calcularMetricas().empresa` — sem período, a janela é min/max de
  `criada_em`). A tela mostra ✓/✗ com os dois lados e a diferença; **nunca
  ajusta**. Conferido em 2026-09-09: fecha na base inteira (5.740 / R$
  9.392.004,50) e em ago/26 (177 / R$ 237.542). Alunos distintos =
  `COUNT(DISTINCT COALESCE(student_id, 'm'||id))` (não aditivo: SQL próprio
  por regional/estado). `detalheMunicipio` traz resumo (matrículas, alunos,
  receita, ticket, canceladas), cursos (por `turmas.nome`), carteira por
  vendedor e a lista de alunos — sempre da cópia local.

Prospecção ativa (migração 20, 2026-09-09; módulo `prospeccao.js`; **zero IA**).
Decisão: o jonIAs é o lugar OFICIAL das carteiras de prospecção (o Excel será
abandonado). Fase 1 = carga com fidelidade total:

- `contatos_ativo(id, uf, setor, linha_origem, arquivo_nome, importacao_id, orgao, municipio_texto, codigo_ibge, municipio_metodo, municipio_confianca, telefone_original, telefone, telefone_valido, whatsapp_original, whatsapp, responsavel, cargo, email, data_ultimo_contato, observacoes, consultor_planilha, cor_linha → cores_prospeccao, cores_celulas_json, linha_oculta, extras_json, criado_em, atualizado_em, editado_em, UNIQUE(uf, setor, linha_origem))`
  — 1 linha por linha da planilha; `setor` = nome da aba verbatim; `uf`
  escolhida no upload (nunca deduzida do nome do arquivo); `orgao` derivado
  do nome da aba (PM/CM/Autarquia). Reimportar = upsert pela chave natural;
  **aba com `editado_em` preenchido (edição no jonIAs, Fase 2) é recusada**
  na reimportação — o sistema virou a fonte. A recusa é **por aba**: as
  outras abas do arquivo entram normalmente e o relatório traz `resumoAbas`
  (importadas / recusadas por edição / outras) e `bloqueios` — por aba
  recusada, a **prévia do que se perderia** (`previaSobrescrita`: linha,
  campo, valor atual com quem/quando editou, valor da planilha; contatos
  manuais, linhas editadas que sumiram da planilha, histórico e marcações são
  mantidos e contados à parte). **Só admin** pode "sobrescrever mesmo assim"
  (2026-09-22): o reenvio leva `?sobrescrever={aba: assinatura}`; a
  assinatura (nº de linhas editadas + última `editado_em`) amarra a
  confirmação à prévia vista — edição feita depois da prévia faz a aba ser
  recusada de novo, com prévia nova. Na sobrescrita, cada valor trocado vai
  para `contatos_ativo_historico` (valor anterior → planilha, observação
  "sobrescrito pela planilha …") antes do UPDATE; `editado_em` fica (a aba
  continua marcada como trabalhada no sistema). **`pessoa_id` nunca é apagado
  pela reimportação** (`mesclarConsultor`): planilha sem consultor casado
  mantém o atual — a atribuição por carteira não marca `editado_em` e antes
  sumia em silêncio a cada reimportação; com consultor na planilha, a planilha
  vale.
  **Atribuição ao titular na importação** (decisão do usuário, 2026-09-22):
  depois do casamento de município, todo contato das abas importadas que
  ficou sem consultor e cuja regional principal tem titular passa para o
  titular — a mesma regra de `gravarCarteira`, sem marcar `editado_em`;
  histórico `pessoa_id` com observação "atribuído ao titular da regional X na
  importação da planilha … (importação #N)"; contagem por regional em
  `detalhes.atribuidosTitular` e nos avisos. Regional só com apoios não
  atribui; consultor vindo da planilha nunca é trocado. `linha_oculta` marca as linhas
  ocultas da planilha (1.761 PR / 934 SC — importadas, decisão do usuário).
- `cores_prospeccao(cor_hex PK, origem, linhas, celulas, status_nome, significado, ignorar, ordem, atualizado_em, usuario_id)`
  — **cor é informação**: 1 linha por cor de preenchimento distinta (RGB de
  6 hex, tema+tint já resolvidos); `status_nome`/`significado` só o usuário
  dá, em `/prospeccao` (nada é presumido); `ignorar = 1` = só formatação.
  Status do contato = `status_nome` da `cor_linha` (JOIN, nunca copiado).
- **Armadilhas do .xlsx tratadas** (`prospeccao.js`): cabeçalho procurado nas
  5 primeiras linhas e aceito com ≥ 2 colunas do dicionário (aba sem
  cabeçalho fica de fora, listada); mapeamento por nome normalizado +
  sinônimos (`CAMPOS`/`PADROES`: "Reponsavel", "Contato", "Whats"…), **nunca
  por posição**; rótulo genérico ("Coluna 1", "Column 32") é decidido pelo
  CONTEÚDO (`inferirColunasGenericas`: ≥ 80 % dos valores batem com município
  da UF, padrão de telefone ou nome de consultor em `pessoas`; só preenche
  campo vazio; vira ressalva no relatório) — em "PM TRIBUTAÇÃO" (SC) a Coluna
  1 é consultor, em "JURIDICO PM" (SC) é município e a Coluna 2 é telefone;
  "Coluna 1" de "TRIBUTAÇÃO" (PR) não bateu com nada e ficou em extras; coluna
  repetida ou não reconhecida → `extras_json` com o rótulo original e
  contagem no relatório (`colunasNaoReconhecidas`). Telefone: original
  preservado + só dígitos (55/0 iniciais removidos; célula com dois números →
  o 1º vale e os outros vão para extras); célula que o Excel formatou como
  **data** perde o número no exceljs — o valor bruto é lido do XML da aba via
  jszip (`valoresBrutosPorAba`; regex com alternativa `/>` primeiro, senão é
  O(n²)). Cor: `cell.fill` ARGB, tema+tint (tema do arquivo, `_themes.theme1`;
  índices 0 lt1, 1 dk1, 2 lt2, 3 dk2, 4–9 accent; tint na luminância HSL) ou
  indexada; cor da linha = moda das células (empate: coluna município);
  células diferentes → `cores_celulas_json`. Nunca usar `cell.text` (lança em
  célula mesclada). Hiperlinks vão para extras como "(link)".
- Município: `territorio.js` — `chaveDoContato` limpa anotações
  ("APUCARANA (LIGAR APÓS 12H00)", "Campo largo - Consorcio…") antes de
  `classificarCidade`; apelidos compartilhados com as matrículas
  (`municipio_apelidos`), resolvidos na mesma revisão de `/territorio` (que
  mostra "N contato(s) da prospecção" por chave). Medido em 2026-09-09: PR
  16.320 linhas (98,2% casadas), SC 9.680 (96,9%), 34 chaves pendentes —
  quase todas autarquias/entidades no lugar da cidade.
- Auditoria: `importacoes.tipo = 'prospeccao'` com `detalhes_json` completo
  (por aba: colunas casadas, não reconhecidas, telefones, cores, tempos).
- **Migração 21 (2026-09-09, decisão do usuário)**: promovidos de extras a
  campo `curso` (CURSO/Curso/C CURSO — 1.474 linhas), `contato_inexistente`
  (flag 1 quando "contato(s) inexistente(s)"/"tel inexistente" tem qualquer
  texto — "só chama", "telefone não funciona", "Sim"; texto original em
  `contato_inexistente_texto`; **é status, não coluna: prevalece sobre o
  status da cor** na tela de trabalho) e `cadastro_crm` (booleano de
  "Cadastro no CRM?"; Sim/Não → 1/0, outro texto → extras). Aba SAÚDE PM
  (PR) confirmada como esqueleto: só a coluna MUNICIPIO tem valor no XML —
  não é perda de leitura, a planilha nunca teve telefones ali.
- **Migração 22 (Fase 2, 2026-09-09)**: `pessoa_id` (consultor atual — só
  Frederico, Renato, Eduardo, Agnes e Bianca, casados por nome normalizado
  contra nome/wallet/`nomes_alternativos`; "Fred" entrou como grafia do
  Frederico; toda outra grafia fica sem consultor, texto preservado em
  `consultor_planilha`; 15.097 casados), `editado_por`, `origem`
  (`planilha` | `manual`) e `contatos_ativo_historico(contato_id, tipo
  contato|edicao|status|criacao, canal ligacao|whatsapp|email|visita|outro,
  campo, valor_anterior, valor_novo, observacao, usuario_id, registrado_em)`.
  **Status** = `cor_linha` → `cores_prospeccao` (marcar status = trocar a
  cor; status novo = linha com `origem = 'criado'`); status efetivo:
  `contato_inexistente = 1` → "Contato inexistente", senão `status_nome`
  da cor (sem nome/ignorada → sem status). Tela de trabalho em
  `/prospeccao` (aba Trabalho): filtros em memória (busca, município,
  regional, setor, consultor, status múltiplo, ocultas, sem telefone,
  inexistente, nunca tocado, período do último contato — estado no
  `hash`), tabela virtual (34 px por linha, ~60 `<tr>` no DOM, cabeçalho
  sticky, ordenação por coluna), edição inline (Enter/Tab salvam, Esc
  cancela, Tab vai para a próxima célula), menu de status, popover
  "registrar contato" (Ctrl+Enter), gaveta de detalhes + histórico, modal
  de novo contato, exportação .xlsx do filtro ou da UF. Teclado na tabela:
  ↑↓ selecionam, ←→ movem o cursor de coluna (Enter edita a célula do
  cursor; sem cursor, o Responsável), R registra, D abre detalhes, / busca.
  **Rolagem lateral (2026-09-25)**: marcação, status e município ficam fixos
  (`td.fixa`, `position: sticky`; fundo opaco com a tinta da linha na
  variável `--tinta`, então marcação/seleção pintam também a parte fixa;
  linha oculta esmaece as células fixas pela cor, nunca por opacidade, senão o
  conteúdo rolado apareceria através delas); barra horizontal de 16 px;
  Shift + roda rola para o lado (`wheel` converte `deltaY` só quando o
  navegador não mandou `deltaX`); Tab, Shift+Tab e ←→ trazem a célula para a
  área útil com `mostrarCelula`, que rola SÓ a tabela — `scrollIntoView`
  rolava a página inteira junto — descontando cabeçalho e colunas fixas.
  Conferido com a tabela a 1366, 1000 e 800 px de largura.
- **Migração 23 (Fase 3, 2026-09-09) — papéis e escopo.** `usuarios` ganha
  `pessoa_id` (login ↔ consultor, único), `senha_temporaria` (1 = troca
  obrigatória no 1º acesso), `senha_trocada_em`, `ultimo_acesso_em`; `papel`
  ∈ `admin | vendedor` validado no código (a tabela não tem CHECK — recriar
  exigiria desligar FK de 8 tabelas). `carteiras(regional_id, pessoa_id,
  papel titular|apoio)`: N:N com **no máximo um titular por regional**
  (índice parcial); todos os vinculados veem e editam a regional inteira; ao
  definir o titular, os contatos **sem consultor** da regional passam para
  ele (`gravarCarteira`, histórico `campo pessoa_id`, sem marcar
  `editado_em` — atribuição em massa não é edição e não bloqueia
  reimportação). Decisões do usuário: vários vendedores por regional; o
  vendedor vê toda a regional; sem-consultor viram dele.
  **Escopo no servidor** (`escopo.js`): `escopoDe(usuario)` → `null` para
  admin; para vendedor `{pessoaId, regionais, ufs, municipios (Set de
  códigos com regional principal na carteira), vazio}`. As consultas filtram
  no SQL (`clausulaMunicipios`): `payloadTrabalho` (linhas, regionais,
  municípios, setores, consultores = só ele; **pessoa_id de terceiros vira
  -1 e `consultor_planilha` sai como NULL, no próprio SELECT**),
  `buscarLinha` (linha fora do escopo = 404), `atualizarContato`
  (`pessoa_id` só ele/NULL, município só da regional), `criarContato`,
  `exportarXlsx` (ids ∩ escopo), `historicoDoContato`,
  `calcularMetricas(de, ate, pessoaId)` (`pessoa_id = ?` em todas as
  consultas; devolve só `minha`, sem equipe/canais/empresa),
  `resumoMetasDaPessoa`, `agregarTerritorio(…, escopo)` (só regionais e
  municípios dele; sem estados/outros/total/conferência),
  `detalheMunicipio(…, escopo)` (município fora = null; `vendedores` vira
  "você" × "outros" sem nomes; alunos sem o vendedor de terceiros),
  `listarCoresEnxuto`. Rotas de gestão respondem **403** ao vendedor
  (`PREFIXOS_SO_ADMIN` em `server.js`: importações, sincronizações, config,
  períodos, saúde, usuários, carteiras, cobertura, gerencial, status novo,
  pendências/apelidos do território, escritas em metas/cores/principal) e as
  páginas `/central /relatorios /saude /metas /usuarios` também. Login:
  `session.regenerate` (anti-fixação), resposta `{papel, trocarSenha,
  destino}`; `exigirSenhaTrocada` bloqueia tudo (API 403 / página 302) até
  `POST /api/senha` (mín. 10 caracteres com letras e números, ≠ login,
  argon2id, regenera sessão). Rate limit, argon2 e sessão de 12 h
  inalterados; desativar usuário apaga as sessões dele. Auditado em
  2026-09-09 com um vendedor de teste (AMOP/AMSOP): zero nomes de terceiros
  nos payloads, 404/403 onde previsto. Menu por papel em `js/nav.js`
  (`/api/sessao`; esconde links `.so-admin` — conveniência, não proteção).
- **Migração 24 (Fase 4, 2026-09-10) — CDR × prospecção** (`cruzamento.js`,
  **zero IA, só leitura**). Colunas DERIVADAS em `ligacoes`, recalculáveis:
  `numero_externo` (dígitos sem 0/55 iniciais; saída = `numero_b`, entrada =
  `numero_a`), `classe`, `codigo_ibge`, `contato_id`, `oportunidade_id`,
  `matricula_id`, `cruzamento_metodo` (`exato` | `nono_digito` — única
  variante aceita: celular com/sem o 9), `cruzado_em`. Classe, na ordem:
  `interna` (< 8 dígitos) → `prospeccao` (número em `contatos_ativo` e todos
  os contatos no MESMO município; `contato_id` só quando o número é único —
  **o telefone da prefeitura é compartilhado por dezenas de setores, então o
  elo confiável é ligação → município**) → `ambigua` (número em 2+ municípios:
  **não conta em nenhum, fica listada para revisão** — decisão do usuário; na
  base de ago/26 são 173 ligações/127 números, quase sempre uma linha da
  planilha no município errado, códigos IBGE vizinhos) → `cliente`
  (`matriculas.aluno_telefone`) → `lead` (telefone/celulares do Omie) →
  `desconhecida`. `oportunidade_id`/`matricula_id` são preenchidos sempre que
  batem, mesmo com outra classe. **Decisão do usuário: o cruzamento NUNCA
  altera `data_ultimo_contato` nem o histórico** — o CDR é evidência ao lado
  do registro humano. Roda inteiro ao fim de cada importação do CDR, do Omie,
  da prospecção e do sync da Unyflex (~0,5 s para 1,6 k ligações × 26 k
  contatos); edição de telefone/WhatsApp/município de um contato reprocessa só
  as ligações desses números; a migração marca `configuracoes.
  cdr_cruzar_pendente` e o boot cruza uma vez (`cruzarSePendente`). Medido em
  2026-09-10 (CDR 10–18/08, 1.558 ligações): 1.131 prospecção (72,6%, 537
  municípios distintos), 173 ambíguas, 16 clientes, 24 leads, 204
  desconhecidas (DDDs 42, 14, 41, 47, 18…), 10 internas; 3 ligações "fora da
  carteira" (consultor sem vínculo na regional do município). Escopo: vendedor
  recebe só as regionais dele, só as ligações dele nos totais por classe,
  terceiros como "outros"/"outro consultor"/-1 (no SQL), sem ambíguas/DDD/por
  consultor; `POST …/recruzar` é só admin.
- **Migração 25 (2026-09-16) — marcação pessoal** (pedido do usuário: as cores
  importadas são muitas; o vendedor precisa de um "já liguei" simples).
  `marcacoes_prospeccao(usuario_id, contato_id, cor verde|vermelho|amarelo,
  marcado_em, PK(usuario_id, contato_id))`: sem marcação = sem linha. **Por
  usuário**: cada um vê só as suas; o admin tem as próprias (separadas) e pode
  VER as de outro usuário, só leitura (seletor "marcações de…"). **Camada
  separada**: não toca `contatos_ativo` (nem `editado_em` — não bloqueia
  reimportação), nem `cor_linha`/status, nem o histórico. Na aba Trabalho:
  coluna ● com dois botões (clicar na mesma cor limpa), linha inteira pintada,
  filtro "marcação: todas | só verdes | só vermelhas | sem marcação" (`marca=`
  no hash), contador 🟢/🔴, teclas `1` verde, `2` vermelho (mesma tecla ou `0`
  limpa). Salvamento otimista: o PUT leva o estado FINAL (idempotente), uma
  requisição por contato em voo e cliques durante o voo reenviam só o último
  estado; falha desfaz a pintura com aviso. Marcar com o filtro ativo não tira a
  linha da tela até o próximo filtro (não embaralha a navegação por ↑↓).
  **Migração 27 (2026-09-25)**: terceira cor, **amarelo** (tecla `3`, filtro
  "só amarelas", contador 🟢/🔴/🟡), mesmo comportamento. O SQLite não altera
  CHECK: a tabela é recriada e todas as linhas copiadas, e a migração aborta,
  sem mudar nada, se o total ou a contagem por cor da tabela nova diferir da
  antiga (o log mostra as contagens preservadas).
- **Migração 28 (2026-09-30) — ROTA do dia** (`rota.js` + `js/rota.js`, **zero
  IA**). Lista diária de ligações por consultor, gerada automaticamente.
  Decisões do usuário: a rota era uma **CAMPANHA POR SETOR** (um tipo só,
  nunca misturava setores). **Desde a migração 31 (2026-10-05) a campanha é
  uma FILA ORDENADA de tipos**, e **desde a 32 (2026-10-06) a fila é CÍCLICA**
  com as 7 campanhas por curso — ver "Fila de setores" e "Fila cíclica" no
  roadmap; rota curta só quando a volta inteira está sem estoque (bloqueios).
  `rota_tipos(id, nome, setores_json [{uf, setor}] com o nome EXATO da aba,
  cota=45, ativo)` — seed "Licitação" = PR `LICITAÇÃO PM`, `LICITAÇÃO CM`,
  `LICITAÇÃO PM - com população`, `Licitação CM com Papulação` e SC
  `LICITAÇÃO PM`, `LICITAÇÃO CM`; novos tipos pela tela, sem código.
  `rota_campanhas(tipo_id NULL = encerrada, fila_json [ids na ordem; tipo_id =
  o primeiro], vale_desde)` — vigente numa data =
  `vale_desde` mais recente ≤ data; a troca vale na próxima data útil SEM rota
  gerada (opção "refazer as rotas futuras que ninguém começou").
  `rotas(pessoa_id, data UNIQUE, campanha_id, tipo_id, setores_json, cota,
  elegiveis)` e `rota_itens(rota_id, contato_id, posicao, telefone, setor,
  codigo_ibge, baixa_em, baixa_metodo cdr|manual, ligacao_id, atendida,
  baixa_usuario_id, tipo_id [migração 31: tipo da fila de onde veio a linha;
  em `rotas`, tipo_id/cota = do tipo em que a rota começou])` — **é o histórico de rota**, nunca apagado (exceto rota
  futura descartada na troca). Regras: só regionais da carteira (regional
  principal); contato sem consultor ou do próprio (de outro consultor não
  entra — e contato de consultor SEM vínculo na regional não entra em rota
  nenhuma: o painel conta como "fora de todas as rotas"); telefone válido, não
  inexistente, não oculto; **um item por telefone** (chave = variante com o
  nono dígito). **Bloqueio (opção B do usuário, 2026-09-30, `bloqueiosPara`)**:
  item de rota bloqueia 30 dias com baixa e 7 dias sem baixa — **por TELEFONE
  dentro da mesma campanha (mesmo tipo de rota), por CONTATO entre campanhas
  diferentes** (~84% dos telefones de qualquer setor são o número geral da
  prefeitura: bloquear o número entre campanhas esvaziaria toda campanha depois
  da primeira; ligar de novo pedindo outro setor é a conversa normal). Fora da
  rota, sempre por contato, 30 dias: registro manual (histórico `contato` ou
  `data_ultimo_contato`) e ligação do CDR atribuível ao contato
  (`ligacoes.contato_id`, número que só ele tem) — ligação para número
  compartilhado não diz o setor e não bloqueia. Ordem: municípios inteiros andando pelos vizinhos
  (`dados/vizinhos_PR_SC.json`), dentro do município PM → CM → Autarquia e a
  ordem dos setores; consultores da mesma regional em rodízio por município
  (ordem gira por dia), numa transação — nunca o mesmo telefone em duas rotas.
  Geração: tique a cada 5 min + boot (`garantirRotas`): a de hoje se faltar e,
  **a partir das 17h (Brasília, `Intl` com America/Sao_Paulo — o container roda
  em UTC)**, os próximos N dias úteis — **antecedência N configurável desde
  2026-10-28, padrão 2** (ver "Antecedência de dois dias úteis" no roadmap);
  rota gerada **não muda** (exceto o encaixe das extras). Baixa: pelo CDR
  (`baixarPeloCdr`, ao fim de cada importação do CDR e no "recalcular
  cruzamento"): ligação de SAÍDA do dono da rota para o número, no dia da rota;
  vale a atendida, senão a última; reprocessável; só leitura sobre o contato.
  Manual: registrar contato (qualquer canal) num contato da rota do dia da
  data do registro (`baixarPorRegistro`, na rota de registrar contato);
  desfazer só a manual (o histórico fica). Tela: aba **Rota do dia** em
  `/prospeccao` (vendedor começa nela) — a MESMA tabela da aba Trabalho em
  "modo rota" (`trocarModo` em `js/prospeccao.js`: troca o estado da tabela e
  move tabela/gaveta/popover/menu de seção; edição num modo é repassada à
  linha do outro; marcações num mapa único), com posição por município, faixa
  entre municípios, coluna Baixa e progresso (feitas/atendidas/PABX/manuais).
  Admin: painel da campanha (setor vigente e da próxima geração, estoque em
  telefones e dias para a equipe e por consultor/regional, progresso do dia,
  acumulado da campanha — tocados/universo, atendidos, entraram sem ligação,
  nunca em rota —, **telefone compartilhado** (`sobreposicao`: contatos da
  campanha vigente com o mesmo número de outro setor e os setores mais
  sobrepostos — medido na carteira de teste: 94%), fora de todas as rotas, consultores sem carteira, troca de
  setor em dois cliques, tipos de rota, histórico de campanhas).

## Rotas

| Rota | Descrição |
|---|---|
| `POST /api/login` | consulta a tabela `usuarios` (argon2), 401 genérico ("Usuário ou senha incorretos" — não revela se o login existe), 429 quando bloqueado pelo rate limit progressivo (por IP e por login, persistido em `login_bloqueios`) |
| `POST /api/logout` | destrói a sessão; **fica de propósito fora do middleware de auth** (logout com sessão expirada deve funcionar) |
| `GET/POST /api/aulas`, `GET/PATCH/DELETE /api/aulas/:id` | CRUD **filtrado por `usuario_id` da sessão** (lista aceita `?busca=`); aula alheia responde o mesmo 404 de inexistente |
| `POST /api/anotacoes` | gera tópicos via Claude; `aulaId` **obrigatório** (400) e validado contra o dono **antes** de chamar a API (404); aula encerrada → 409 (rechecado na hora da gravação — evita que resposta atrasada sobrescreva a transcrição final); grava tópicos + `transcricaoParcial` em transação. Se o navegador cair, perde-se no máximo o texto pendente desde o último bloco |
| `POST /api/aulas/:id/encerrar` | salva transcrição/duração/status **antes** de gerar o resumo; falha do resumo não perde dados (`erroResumo` no corpo, HTTP 200) |
| `GET /api/aulas/:id/pdf` e `/docx` | exportação com `Content-Disposition: attachment` |
| `POST /api/resumo` | mantida da Etapa 2 por compatibilidade |
| `POST /api/importacoes/cdr?arquivo=` | upload do CSV como corpo text/plain (25 MB); resposta traz o relatório completo (ignoradas com motivo, ressalvas, avisos); erro estrutural → 422 |
| `POST /api/importacoes/oportunidades?arquivo=` | upload do .xlsx do Omie como corpo binário (`application/octet-stream`, 25 MB); resposta traz novos/atualizados/idênticos + período coberto (min/max de "Data de Inclusão"); erro estrutural → 422 |
| `GET /api/importacoes` e `/:id` | auditoria das ingestões (últimas 50 / detalhes) |
| `POST /api/sincronizacoes/mysql` | sync incremental da Unyflex + cruzamento matrícula↔oportunidade; 503 sem MYSQL_* no .env |
| `GET /api/metricas?de=&ate=` | cálculo ao vivo do motor de métricas (preview) |
| `GET/POST /api/periodos`, `GET/DELETE /api/periodos/:id`, `POST /:id/recongelar` | períodos congelados: criar congela na hora (snapshot v1); recongelar grava NOVA versão (as antigas ficam — trilha auditável); `?versao=` consulta versão antiga |
| `GET /api/saude` | saúde dos dados (frescor por fonte, matches quebrados, furos de cruzamento) + `backup` (`backup.resumo()`: último verificado, tamanho, contatos, integrity_check, `alerta` com mais de 48 h ou falha, backups mantidos) |
| `POST /api/saude/backup` | admin: backup agora, pelo mesmo caminho do automático; 201 ok / 500 falha, com o `resumo` |
| `GET /api/oportunidades/sem-ticket` | leads ATIVOS com ticket zero (`leadsSemTicket()`): por consultor, total, mais antigo, faixas de idade e a lista (número, conta, fase, criada, dias, `noUltimoArquivo`); admin = todos os consultores ativos, vendedor = só os dele (SQL) |
| `GET/POST /api/periodos/:id/feedbacks` | feedback individual com IA (Etapa 3): GET lista gerados + consultores elegíveis (`entra_feedback = 1`); POST `{pessoaId}` gera via Claude sobre o **snapshot mais recente** do período e grava em `feedbacks`; pessoa com `entra_feedback = 0` → 403 |
| `GET /tv?token=`, `GET /api/tv/dados?token=` e `GET /api/tv/eventos?token=` (SSE) | painel de TV: **fora do auth de sessão**, token de dispositivo `TV_TOKEN` do .env comparado com `timingSafeEqual`; sem a variável → 503. Payload: `status` e `premio` (telas STATUS e RANKING, `statusSemanaTv()` em `metricas.js` sobre `rotasDaSemanaTv()` de `rota.js`), `rota` (progresso da Rota do dia, `progressoTv()`), dia parcial com ritmo projetado (jornada 09–18, pela hora do último dado), semana × dias úteis decorridos, receita mensal × R$ 75k e frescor por fonte. O SSE emite `{tipo:"dados", fonte}` ao fim de cada ingestão (heartbeat a cada 25 s); o cliente refaz o fetch e decide o que animar/celebrar por diff. Parâmetros: `?giro=N` (segundos por visão, padrão 20 desde 2026-10-01; 30 de 25/09 a 30/09, antes 45), `?fixo=status\|ranking\|semana\|receita\|mes\|parados3\|parados10\|marketing\|patrimonio\|destaque` (HOJE e ROTA DO DIA saíram em 2026-10-02, com o `?dia=sempre`), `?som=1\|0` (override por dispositivo da config global `tv_som`; ausente = segue a config), `?volume=0–1`, `?teto=N` (padrão 5 — evento com mais de N matrículas novas de hoje atualiza números sem celebração, com registro no console). O payload de `/api/tv/dados` inclui `som` (preferência global) |
| `GET/PUT /api/config/tv` | preferência global de som das TVs (`configuracoes.tv_som`), autenticada; PUT `{som: true\|false}`, corpo inválido → 400; toggle na /central |
| `GET /api/metas`, `PUT /api/metas`, `PUT /api/metas/config` | painel `/metas` (`resumoMetas()`): padrão vigente, valor efetivo por consultor (própria ou herdada, com "desde" e vigência futura), meta da equipe + soma das individuais, receita do mês com/sem Gerencial, histórico. PUT `{pessoaId: null\|id, escopo: dia\|semana\|mes\|equipe, vigenteDesde, valores: {ligacoes, leads, matriculas, receita \| receita (semana) \| semana, mes}}` — campo ausente não mexe, `null`/"" = sem meta (pessoa: volta a herdar), reais → centavos; data inválida/retroativa, escopo equipe com pessoa, consultor inexistente → 400/404. `/config` `{incluiGerencial: bool}`. Ambos emitem SSE `{tipo:"config"}` — a TV refaz o fetch em silêncio (sem pulso/toast) |
| `GET /api/sincronizacoes/status` | MySQL configurado?, última sync, contagens locais |
| `GET /territorio` | inteligência por território (Fase 1: cobertura do casamento + revisão manual; Fases 2–3: agregação e mapas, pendentes) |
| `GET /api/territorio/cobertura?de&ate` | cobertura do casamento por camada (matrículas, receita, %), `casadas`, `chaves`, `semData`; período opcional (ausente = base inteira, mesmo filtro dos relatórios) |
| `GET /api/territorio/pendencias` | `pendentes` e `aproximados` (chave, amostras como vieram, UF/CEP, matrículas, receita, 3 sugestões por Levenshtein) + `compartilhados` (municípios em duas regionais com opções de principal) |
| `POST /api/territorio/apelidos` | `{cidadeNorm, ufNorm, resultado: municipio\|fora\|ignorar, codigoIbge}` → grava apelido `manual` e reprocessa todas as matrículas; inválido → 400 |
| `GET /api/territorio/municipios` | 694 municípios (+ regionais vinculadas e principal) e 40 regionais |
| `PUT /api/territorio/municipios/:codigo/principal` | `{regionalId}` — só entre as regionais vinculadas ao município no CSV (senão 400) |
| `POST /api/territorio/apelidos/lote` | `{itens: [{cidadeNorm, ufNorm, resultado, codigoIbge}]}` — confirmação em lote da revisão; valida todos antes de gravar, reprocessa uma vez |
| `GET /api/territorio/agregado?de&ate` | Fase 2: `estados`, `regionais` (principal; `compartilhados` à parte), `municipios` (694, com `temHistorico`), `outrosEstados.porUf`, `semMunicipio.porGrupo`, `total`, `conferencia.elos` (✓/✗ com diferença) |
| `GET /api/territorio/municipios/:codigo?de&ate` | detalhe do município: regional principal + outras, `resumo` (matrículas, alunos distintos, receita, ticket médio, canceladas), `cursos`, `vendedores` (carteira), `matriculas` (alunos), `prospeccao` (regional no período com quantos municípios já compraram + `semCompra`; vizinhos geográficos com situação cliente/nunca e valores no período); 404 se não existe |
| `GET /api/territorio/mapa` | malha municipal PR+SC em SVG (`dados/mapa_PR_SC.svg`, autenticada, `Cache-Control` 1 dia); 503 se o arquivo não existe |
| `POST /api/importacoes/prospeccao?arquivo=&uf=[&sobrescrever=]` | planilha de prospecção (.xlsx binário, 50 MB); `uf` obrigatória (400); resposta com relatório por aba (`abas`), `resumoAbas`, `bloqueios` (prévia das abas recusadas por edição), colunas não reconhecidas, cores, municípios; erro estrutural (arquivo ilegível, falha ao gravar) → 422 com o motivo em `erro` (também no log do servidor e em `importacoes.erro`); `sobrescrever={aba: assinatura}` só admin (403), JSON inválido → 400 |
| `GET /prospeccao` | tela: cores encontradas → status (nome/significado/só formatação, salva ao sair do campo) + cobertura da carga por UF/aba + colunas não reconhecidas |
| `GET /api/prospeccao/cores`, `PUT /api/prospeccao/cores/:hex` | cores com contagens, abas e exemplos reais; PUT `{statusNome, significado, ignorar}` (campo ausente não mexe) |
| `GET /api/prospeccao/cobertura` | por UF e por aba: linhas, ocultas, telefone válido, whatsapp, e-mail, município casado/pendente, cores, editadas; colunas não reconhecidas e abas não importadas da última importação de cada UF |
| `GET /api/prospeccao/contatos?uf=` | Fase 2: payload compacto da UF (`campos` + `linhas` como arrays, ~3 MB para 16 k linhas, ~150 ms), `status` (cores nomeadas não ignoradas), `setores`, `regionais`, `municipios`, `consultores` (os 5) — a tela filtra tudo em memória |
| `PATCH /api/prospeccao/contatos/:id` | `{campo: valor}` nos campos editáveis (`responsavel, cargo, email, observacoes, curso, setor, telefone, whatsapp, data_ultimo_contato, cor_linha, pessoa_id, contato_inexistente, cadastro_crm, linha_oculta, codigo_ibge`); valida (400), normaliza telefone, grava `editado_em/editado_por` e histórico por campo; devolve `{linha, alteracoes}` |
| `POST /api/prospeccao/contatos/:id/contatos` | registrar contato `{canal, observacao, statusHex?, data?}` → histórico `contato`, `data_ultimo_contato` (padrão hoje), status opcional; devolve `{linha, historico}` |
| `GET /api/prospeccao/contatos/:id/historico` | histórico cronológico com usuário e nomes de status |
| `POST /api/prospeccao/contatos` | contato manual (`origem = 'manual'`, `linha_origem` negativo sequencial por UF+setor); município por `codigo_ibge` (mesma UF) ou texto (casado como na importação) |
| `POST /api/prospeccao/status` | status novo `{nome, corHex, significado}` → `cores_prospeccao` com `origem = 'criado'` |
| `POST /api/prospeccao/exportar` | `{uf, ids?}` → .xlsx (uma aba por setor, linha pintada com a cor do status, cabeçalho congelado) — rede de segurança; vendedor: ids ∩ escopo |
| `GET /api/sessao` | Fase 3: `{id, login, nome, papel, pessoa, trocarSenha, escopo: {regionais, ufs, municipios, vazio} \| null}` — base do menu por papel |
| `POST /api/senha` | `{senhaAtual, senhaNova}` → 401 senha atual errada (conta no rate limit), 400 fraca; grava argon2id, zera `senha_temporaria`, regenera a sessão |
| `GET/POST /api/usuarios`, `PATCH /api/usuarios/:id`, `POST /api/usuarios/:id/senha-inicial` | admin: lista + consultores; cria (`login` minúsculo, `papel`, `pessoaId` obrigatório para vendedor) com **senha inicial gerada, devolvida uma vez**; PATCH nome/ativo/pessoa/papel (não desativa nem rebaixa a si mesmo; desativar apaga sessões); nova senha inicial |
| `GET/POST /api/pessoas-administrativas`, `PATCH /api/pessoas-administrativas/:id` | admin (2026-11-28): pessoas `tipo = 'administrativo'` sem migração. POST `{nome}` — o INSERT fixa tipo, flags 0, sem ramal/wallet/crm e **não lê nenhum outro campo** (consultor nunca nasce aqui); nome de 2–80 caracteres, repetido contra a tabela INTEIRA (consultor e canal incluídos, sem acento/caixa) → 400. PATCH `{nome?, ativo?}` só acha administrativo (consultor/canal = 404) e nunca muda o tipo; desativar com item de patrimônio no nome ou usuário ativo → 409 com `itens` (código, nome, status, local, termo), `usuario` e `devolucao` (`/patrimonio#devolver=<id>`) — nada é gravado |
| `GET /api/carteiras`, `PUT /api/carteiras/:regionalId` | admin: regionais com titular/apoios, contatos e sem consultor; PUT `{titularPessoaId, apoios}` → grava e atribui os sem-consultor ao titular, devolve `{atribuidos}` |
| `GET /api/prospeccao/gerencial` | admin: por regional — titular, apoios, contatos, telefone válido, sem consultor, trabalhados, nunca tocados, inexistentes, último contato, editados; totais por UF e "sem regional" |
| `GET /api/prospeccao/cdr?de&ate` | Fase 4: `total`, `classes` (ligações/atendidas/municípios por classe), `regionais` (ligações, atendidas, municípios ligados × com contatos, nunca ligados, fora da carteira, `porConsultor`); admin ainda `ambiguas` (número, ligações, última, UF, municípios com linhas e ids), `desconhecidasPorDdd`, `semRegional`, `porConsultor`; vendedor ainda `nuncaLigados` (municípios da carteira sem ligação no período). Período inválido → 400 |
| `GET /api/prospeccao/contatos/:id/ligacoes` | ligações do CDR para o número do contato (`doNumero`) e para o município dele (`doMunicipio`, `totalMunicipio`) — data, atendida, tempo de conversa, falha, consultor (vendedor: terceiros = "outro consultor"); fora do escopo → 404 |
| `PUT /api/prospeccao/contatos/:id/marcacao` | marcação pessoal `{cor: "verde"\|"vermelho"\|"amarelo"\|null}` do usuário da sessão; idempotente; contato fora do escopo → 404, cor inválida → 400. As marcações próprias vêm em `marcacoes` no `GET /api/prospeccao/contatos` (admin também recebe `marcacoesDe`: quem mais marcou na UF) |
| `GET /api/prospeccao/marcacoes?uf=&usuario=` | admin: marcações de outro usuário na UF (só leitura); vendedor → 403 |
| `POST /api/prospeccao/cdr/recruzar` | admin: reclassifica todas as ligações (derivado, idempotente) e devolve as contagens (+ `rota`: baixas pelo CDR refeitas) |
| `GET /api/rota?data=&pessoa=` | rota do dia (`data` padrão = hoje em Brasília): `rota` (itens com baixa, `progresso`) + `contatos` no formato do payload da aba Trabalho (corte do vendedor igual); vendedor: só a própria (`pessoa` de outro = 404); admin sem `pessoa` = a primeira do dia, `pessoas` = quem tem rota |
| `GET /api/rota/caderno?data=&pessoa=`, `POST /api/rota/caderno/notas`, `PATCH/DELETE …/notas/:id` | caderno do dia (caderno.js): vendedor lê e escreve o PRÓPRIO (de qualquer dia; `pessoa` de outro = 404); admin lê qualquer um e não escreve (403). Nota `{data, texto, rotaItemId?}`: o item tem de ser da rota do mesmo vendedor e da mesma data (404); PATCH `{texto}` e/ou `{rotaItemId \| null}`; DELETE = `apagada_em` (some da tela e da gaveta). GET traz `rotaGeradaAte` (contato novo só pode cair em rota depois dessa data) |
| `POST /api/rota/caderno/contatos`, `GET /api/rota/caderno/setores?uf=\|item=`, `GET /api/rota/caderno/contato/:id` | contato novo `{rotaItemId, notaId?, responsavel, cargo, telefone, email, setor, jaFalei, confirmarDuplicado}` → 201; UF, município e órgão (entidade/CNPJ de órgão novo) vêm do item, consultor vazio, setor só entre as abas existentes (400), nome obrigatório; mesmo e-mail ou mesmo nome no mesmo município e setor → 409 com `duplicados` até `confirmarDuplicado`; `jaFalei` registra contato (canal ligação). Setores = abas da UF. `contato/:id` = anotações ligadas ao contato ou que o criaram, com o autor (gaveta) |
| `GET /api/rota/cadernos?semana=` | admin (fase 2 do caderno): anotações da semana (seg–dom da data; padrão = hoje em Brasília) de todos os vendedores — `dias`, `pessoas` (por dia: notas e contatos criados; quem tem rota na semana entra com zero), `blocos`, `totais`, `notas` (com autor, contexto, `bloco` derivado e contatos criados); vendedor → 403 |
| `DELETE /api/rota/itens/:id/baixa` | desfaz baixa MANUAL (a do CDR → 400); item de outro consultor (vendedor) = 404 |
| `GET /api/rota/painel?data=` | admin: campanha (hoje / data / próxima geração / histórico), `rotasDia` com progresso, `estoque` da próxima geração (telefones, dias da equipe, por consultor e regional, `orfaos`, `semCarteira`), `acumulado` da campanha, `tipos` |
| `POST /api/rota/campanha` | admin: `{fila: [ids na ordem] (vazia = encerrar), refazerFuturas, pessoaId?}` (`{tipoId}` sozinho = fila de um) → vale na próxima data útil sem rota; gera o que já for devido; tipo repetido/inativo → 400, inexistente → 404. Com `pessoaId` (migração 34): a campanha PRÓPRIA do vendedor (modo prioridade, sem regional); o "refazer" e a data valem só para as rotas dele; consultor inativo/inexistente → 404 |
| `POST /api/rota/gerar` | admin: gera as rotas faltantes (hoje e os dias úteis da antecedência — `datasDevidas()`) e faz o encaixe das extras pendente |
| `PUT /api/rota/config` | admin: `{antecedencia: 1–5}` → `configuracoes.rota_antecedencia_dias`; gera na hora o que passou a ser devido; fora da faixa → 400 |
| `GET/POST /api/feriados`, `DELETE /api/feriados/:data` | admin: feriados (migração 33). POST `{data, nome}` só hoje em diante (passado → 400: mudaria relatórios fechados), descarta as rotas dessa data sem baixa (`descartadas`, `comBaixa`); DELETE de feriado futuro devolve a data a dia útil e roda `garantirRotas`. Ambos emitem SSE `config` (a TV refaz o fetch) |
| `GET/POST /api/rota/tipos`, `PUT /api/rota/tipos/:id` | admin: tipos de rota + setores disponíveis (uf, aba, linhas, aptas); `turmas: [{curso, data}]` (migração 34; até 12; ausente no PUT = mantém); setor inexistente/cota fora de 1–500/nome repetido/turma sem curso ou data → 400 |
| `GET /api/fim-de-ano`, `POST …/rascunho`, `PUT …/plano`, `POST …/publicar`, `POST …/orgaos?arquivo=`, `GET/PUT …/contador` | ROTA FINALIZAÇÃO DE ANO (fimdeano.js): GET = plano (admin: tudo, com estoque; vendedor: só a própria linha, só depois de publicado); escritas só admin (403); `orgaos` = .xlsx binário (aba "Lista geral"); contador GET para todos (`{ativo:false}` para vendedor enquanto desligado) |
| `GET /marketing`, `GET /api/marketing/emails` | área do marketing (admin e papel marketing; vendedor 403): envios de e-mail com situação, prazo, atraso, retroativo/nasceu atrasado, `resumo` (indicador sem os retroativos) e `config` (ativação, virada, regras) |
| `POST /api/marketing/emails/:id/enviado` | check do envio (carimbo = hora do servidor, trilha em `marketing_eventos`); já enviado ou turma começou/cancelada → 409 |
| `DELETE /api/marketing/emails/:id/enviado` | só admin: desfaz o check `{observacao}` (fica na trilha); `GET …/:id/eventos` = trilha |
| `POST/DELETE /api/marketing/turmas/:id/excluir` | só admin: exclui `{motivo}` / reinclui a turma no e-mail marketing (reincluir gera os envios que faltam, com a regra de hoje) |
| `GET /api/marketing/ads`, `PUT /api/marketing/ads/:setor`, `PATCH /api/marketing/ads/:setor`, `POST …/:setor/encerrar` | ADS (admin e marketing): painel dos 5 slots (`ativos`, `orcamentoDiarioTotalCentavos`, `turmas` futuras para escolher, histórico por setor); PUT `{turmaId, inicio, dataCurso?, orcamentoDiario}` = nova campanha (encerra a ativa hoje, "troca de curso"); PATCH = ajuste da ativa sem trocar o curso; encerrar `{motivo}` deixa o slot vazio. Setor: `licitacao comunicacao reforma_tributaria financas portal` |
| `GET/POST /api/marketing/whatsapp`, `DELETE /api/marketing/whatsapp/:semana` | check semanal dos grupos: GET = semanas cobradas e resumo; POST `{observacao}` = check da semana CORRENTE; POST `{semana, feitoEm, observacao}` = semana PASSADA, só admin (marketing 403; `feitoEm` fora da semana..hoje → 400); DELETE só admin |
| `GET /api/marketing/planner` | planner (admin e marketing): `posts` classificados (situação, atraso, retroativo, turmas), `extras`, `rotina` (checks por semana), `vinculos` (pendentes e manuais), `turmasParaVinculo`, `indicadores` (semana e mês, Kesley e Gustavo), `feriados`, `fontes`, `metaConversas` |
| `POST /api/marketing/planner/importar?arquivo=` | só admin: .xlsx binário do planner; relatório (novos, atualizados, saíram do plano, mantidos, vínculos, status migrados, sem responsável); arquivo ilegível/sem colunas → 422 |
| `POST …/planner/posts/:id/estado`, `PATCH …/posts/:id`, `POST …/posts/:id/nao-vai-sair` | estado `{estado, link}` (publicado exige link http(s); voltar de publicado só admin → 403); métricas/link/fechamento `{alcance, engajamento, conversas, link, motivo, proxima}`; não vai sair `{motivo}` obrigatório |
| `POST …/posts/:id/replanejar`, `PUT …/planner/vinculos`, `PUT …/planner/meta` | só admin: replanejar `{data, motivo}`; ligar texto de curso `{texto, vinculo: turmas\|institucional\|setor\|livre, setor?, turmas?}` (vale para todos os posts com o texto); meta de conversas `{conversas}` |
| `POST/PUT/DELETE …/planner/extras[/:id]`, `PUT …/planner/rotina`, `GET …/posts/:id/historico` | feito extra (link obrigatório); check da rotina `{semana (segunda), item dNiM, marcado}`; trilha do post |
| `PUT /api/marketing/config` | só admin: `{virada: AAAA-MM-DD}` (hoje em diante) — data da troca 30/15/7 → 60/30/15 |
| `GET /usuarios`, `GET /trocar-senha`, `GET /meu-painel` | páginas: usuários + carteiras (admin); troca de senha (todos); painel do vendedor (métricas próprias × metas) |
| `GET /patrimonio`, `GET /api/patrimonio` | PATRIMÔNIO (admin e patrimonio; resto 403): tela e payload único (itens com termo aberto e alerta "sem termo", locais com contagem, responsáveis = pessoas ativas consultor/administrativo, termos, últimas importações) |
| `GET /api/patrimonio/itens/proximo-codigo`, `POST /api/patrimonio/itens` | cadastro avulso (admin e patrimonio, 2026-11-28): prévia do próximo código (maior + 1, nunca abaixo de 0219, baixados contam); POST `{nome, marcaModelo?, numeroSerie?, localId, conservacao, status?, observacao?, codigoPrevia?, confirmarSerie?}` → 201 `{item, codigoMudou, previa, proximo}`; código gerado na transação, sem responsável (pessoaId ignorado), status em_uso (padrão) | uso_comum | em_estoque | em_reparo; nome, local ativo\| em_estoque \| em_reparo; nome, local ativo e conservação obrigatórios (400); série já existente → 409 com `serieRepetida` até `confirmarSerie: true` |
| `POST /api/patrimonio/uso-comum` | admin e patrimonio (migração 47): `{itemIds, localId, conservacoes: {itemId: bom\|regular\|ruim}}` → status `uso_comum`, todos na sala informada; item com pessoa ou termo aberto → 409 (devolver antes), em reparo/baixado → 409, conservação faltando → 400. Sair: `POST …/itens/:id/status {acao: "sair_uso_comum"}` → em estoque |
| `PATCH /api/patrimonio/itens/:id`, `POST …/itens/:id/status`, `GET …/itens/:id/historico` | edição do descritivo, conservação e local (local grava movimento `ajuste`; `pessoaId`/`status` no PATCH → 400); status pelo menu `{acao: reparo_saida\|reparo_retorno\|baixa\|desfazer_baixa, motivo}` (baixa exige motivo e item sem pessoa → 409; desfazer só admin → 403); histórico de movimentos |
| `POST /api/patrimonio/entregas`, `POST /api/patrimonio/devolucoes` | entrega `{itemIds, pessoaId, localId, conservacoes: {itemId: bom|regular|ruim}, assinatura, assinanteNome?, observacao?}` (conservação de TODOS os itens, avaliada no ato — inclusive na devolução; faltando → 400) → 1 termo + 1 movimento por item (201); item em termo aberto, baixado, em reparo ou com OUTRA pessoa → 409; devolução `{itemIds, assinatura, localId?, transferir?: {pessoaId, localId, assinatura}}` (itens de UMA pessoa; sem transferir → em estoque, padrão 7º Estoque); assinatura PNG em branco/ausente/não-PNG → 400 |
| `POST /api/patrimonio/termos/:id/cancelar` | só admin `{motivo}`: itens voltam ao estado anterior (movimento `ajuste`); transferência cancela o par; 409 se algo mudou depois |
| `POST /api/patrimonio/importar?arquivo=`, `GET …/importacoes/:id` | planilha .xlsx (admin e patrimonio); relatório (lidas, importadas, ignoradas, ressalvas, mantidos, avisos); auditoria em `importacoes` tipo `patrimonio` |
| `POST/PATCH /api/patrimonio/locais[/:id]` | cria `{andar, nome}` / renomeia ou desativa `{nome, ativo}` (local com itens não desativa) |
| `GET /api/patrimonio/meus` | qualquer usuário: os itens da PESSOA DA SESSÃO (nunca recebe id; sem pessoa = vazio) |
| `GET /patrimonio/termos/:id/via` | via do termo em HTML para imprimir/salvar em PDF; admin, patrimonio ou a própria pessoa do termo — senão o mesmo 404 de inexistente |
| `GET /api/patrimonio/gerencial?mes=AAAA-MM`, `GET /patrimonio/roteiro` | aba Gerencial (admin e patrimonio): `porStatus`, `inventario` (buracos, completos, `pct` arredondado para baixo, `completo`), `roteiro` (`porPessoa`, `descobrir`), `porLocal` (`zerado`), `semLocal`, `porResponsavel`, `reparoLongo` (> 15 dias), `termosDoMes`, `tv`; mês inválido = mês corrente. Roteiro de coleta em HTML para imprimir |
| `GET/PUT /api/patrimonio/tv` | interruptor da tela PATRIMÔNIO na TV (`configuracoes.patrimonio_tv`, nasce desligado); GET admin e patrimonio, PUT `{ativo: bool}` só admin (403; corpo inválido → 400). No payload da TV, `patrimonio` = `{ativo:false}` desligado, ou só números (`semResponsavel, semLocal, semAssinatura, completos, total, pct, completo, previa`) |

Erros que escapam das rotas passam por um tratador final em `server.js`: corpo
acima do limite → 413 JSON com tamanho e limite; outros 4xx/5xx → JSON com o
motivo (antes o Express devolvia HTML e a tela só dizia "erro N"). Na
`/central`, `chamarApi` mostra `error` ou `erro` do corpo e, para 422 de
importação, renderiza o relatório inteiro.

Todas as rotas `/api/*` (exceto login e logout) e todas as páginas internas exigem
sessão com usuário **ativo** (sessão órfã/inativa é destruída); sem login: API
responde 401, páginas redirecionam para `/login`. A sessão guarda `usuarioId` e
`papel` (não existe mais o booleano `logado`). Os estáticos servidos são apenas
`/css` e `/js` (o `express.static` na raiz foi removido — não expõe
`server.js`/`.env`).

## Decisões de design importantes

- **Widgets nativos em modo escuro (2026-09-10)**: a lista aberta do `<select>`,
  o calendário do `input[type=date]`, a lista do `<datalist>`, o seletor de cor
  e checkbox/rádio são desenhados pelo Chrome e **ignoram o CSS da página**.
  `:root { color-scheme: dark }` em `css/style.css` faz o Chrome desenhá-los
  escuros em todas as telas, e `option`/`optgroup` têm fundo sólido
  (`--fundo-lista`) e cor explícitos. Sem isso, o fundo translúcido do
  `.campo-select` virava branco na lista aberta, com texto claro herdado, e
  ficava ilegível. Checkbox e rádio usam `accent-color: var(--acento-2)`.
  **Tela nova não precisa de nada**: basta usar `style.css`. Não sobrescrever
  `color-scheme` para `light` em nenhum elemento. Conferir sempre com a lista
  ABERTA: o screenshot da aba não captura o popup nativo, só uma captura da
  tela do Windows captura.
- **jonIAs (o robô assistente)** em CSS puro, estados via `data-estado`: `idle`,
  `listening`, `processing`, `paused`; nome exibido sob o robô com "IA" em gradiente.
- **Blocos de ~400 palavras** (`PALAVRAS_POR_BLOCO`); nunca há dois blocos em voo
  (guarda de reentrada em `despacharBloco`); bloco que completa durante um
  processamento **bem-sucedido** é despachado em seguida. **Falha de API devolve o
  texto à fila**, mas o reenvio só acontece quando a próxima fala completar um
  bloco (evita loop de erros; toast discreto, sessão nunca trava).
- **Encerramento sem corrida**: `encerrarAula` espera o bloco em voo
  (`sessao.despachoAtual`) antes do bloco final e do `POST /encerrar`; no servidor,
  `/api/anotacoes` recusa gravar em aula encerrada (409) — o cliente descarta o
  bloco do 409 sem reenfileirar.
- **Microfone negado não encerra a aula**: `not-allowed` só interrompe a captura
  (banner + botão Iniciar reabilitado); a aula segue `em_andamento` e pode ser
  retomada na mesma tela.
- **Anti-repetição**: array `anotacoesGeradas` enviado como `anotacoesAnteriores`.
- **Structured outputs** (`output_config.format` + `json_schema`) garantem o JSON
  `{"topicos": []}` na API — não depende só do prompt.
- **PDF**: template HTML claro/imprimível (capa dark com gradiente → resumo →
  anotações com horários), renderizado pelo Chrome instalado via `puppeteer-core`
  com instância reutilizada (singleton). Se falhar, o erro sugere verificar o Chrome.
- **DOCX**: mesmo conteúdo com `Paragraph`/`TextRun` (títulos, bullets, negrito).
- **Markdown compartilhado**: `js/markdown.js` funciona no navegador
  (`window.MarkdownAula`) e no Node (usado pelo template do PDF).
- **Ingestão idempotente com auditoria**: dedupe por upsert na chave natural
  (`ligacoes.cdr_id`, `oportunidades.numero`) — reimportar nunca duplica; linha
  idêntica ao banco não sofre UPDATE (contador `registros_identicos` nos dois
  importadores); hash repetido gera aviso. Linha ruim nunca aborta a importação:
  vira motivo/ressalva no relatório (`detalhes_json`). Armadilhas do CDR
  tratadas: eventos agrupados por ID com `max()` da duração, linhas sem ID
  descartadas, **ID validado contra o padrão real `/^\d+\.\d+$/`** (epoch.seq —
  descarta rodapés "TOTAL: N"/"DURAÇÃO: HH:MM:SS" com motivo `id_invalido`, sem
  blacklist de rótulos), regex tolerante `/(\d{1,2}):(\d{2}):(\d{2})/`, BOM
  utf-8-sig.
- **Atendida é derivada de sinais, não da duração** (decisão do usuário,
  2026-08-18): o CSV do CDR vem em "retratos repetidos" — a linha com ID
  reaparece várias vezes (só a última traz a duração total) e as linhas **sem
  ID são eventos da mesma ligação** (Atendida, Encerrada, Ocupado…),
  associadas por posição ao último ID válido. A DURAÇÃO bruta **inclui o tempo
  de toque** (Ocupado/Não atendeu saem com duração > 0), então:
  `atendida = tem_evento_atendida` (o grupo contém o evento "Atendida").
  Três buckets distinguíveis por SQL: atendida (`atendida = 1`), falha
  explícita (`atendida = 0 AND evento_falha IS NOT NULL` — Ocupado, Não
  atendeu, Rejeitada, Destino Desconectado) e "só Encerrada"
  (`atendida = 0 AND evento_falha IS NULL` — chamou e desligaram antes de
  atender; classificado como NÃO atendida, mas operacionalmente distinto).
  **TMA usa sempre `tempo_conversa_seg`** (atendida_em → encerrada_em), nunca
  `duracao_seg` — a duração bruta infla o TMA com o tempo de toque. Mudança de
  regra futura = UPDATE por SQL sobre os sinais persistidos, sem reimportar.
  ⚠ Relatórios gerados antes desta correção usavam `atendida = duração > 0`
  (~98% de taxa aparente vs ~59% real) e **não são comparáveis**.
- **Omie: retrato ∪ histórico**: cada exportação cobre só uma janela recente, o
  banco é a **união** de todas — o upsert por "Número" insere/atualiza e **nunca
  apaga** o que não veio no arquivo. Linha idêntica ao banco não sofre UPDATE
  (contada em `registros_identicos`); mudança em fase/status/motivo/ticket vai
  para `oportunidade_mudancas` (de → para); `fase_NN_em` usa COALESCE no UPDATE
  (data de fase conhecida nunca regride a NULL). Armadilhas tratadas: cabeçalho
  na linha 2 (procurado nas 5 primeiras), **"N/D" = NULL** em qualquer coluna,
  colunas sem nome "Data de -"/"Data de --" = fases 04/05, datas do exceljs
  lidas com getters UTC (dia literal da planilha, sem deslocar fuso), dinheiro
  inteiro em reais → centavos, vendedor casado por `pessoas.nomes_alternativos`
  (sem match = ressalva no relatório, nunca palpite por primeiro nome), colunas
  não mapeadas preservadas em `extras_json`.
- **Ressalva conhecida (Omie)**: a exportação parece reter só uma janela recente
  (leads por dia crescem monotonicamente até o último dia do arquivo — artefato,
  não aceleração real). A contagem de leads novos por dia só é confiável para os
  dias finais de cada arquivo. Cada importação compara a **sobreposição** com o
  banco e avisa quantas oportunidades sumiram do retrato (e quantas dentro do
  período coberto) — é o que prova ou derruba a hipótese a cada novo arquivo.
- **MySQL nunca ao vivo**: relatórios leem só a cópia local (`turmas`/`matriculas`),
  atualizada por sync incremental transacional — mesmos números para o mesmo
  período e zero carga na produção. Usuário exclusivo somente-SELECT **apenas em
  classes, enrollments e students** (qualquer query em outra tabela: avisar o
  usuário, não assumir permissão). Esquema real confirmado: curso é
  `classes.title`/`subtitle` (não "name"); cancelamento é
  `enrollments.status = 'canceled'` (sem `deleted_at`). Timeout de 10s na
  conexão e 30s por query — falha explícita na tela, nunca trava o app.
  **Filtro de curso válido** (`sincronizacao.js`): turmas `id > 1200 AND
  status = 'able'`; matrículas de turma `unyflex = 0` entram todas, de turma
  `unyflex = 1` só com `final_value > 1000` (decisão do usuário, 2026-09-01 —
  o corte exclui minissérie e assinatura de ticket baixo; na origem o maior
  valor abaixo do corte é R$ 998 e o menor acima é R$ 1.068, sem matrícula na
  fronteira). Turma com `unyflex NULL` fica em `turmas` mas sem matrículas.
  ⚠ **Quebra de comparabilidade (2026-09-01)**: até essa data só entravam
  turmas `unyflex = 0`. Relatórios e snapshots congelados antes de 2026-09-01
  **não incluem** as matrículas das turmas `unyflex = 1` e **não são
  comparáveis** com os gerados depois (impacto medido na origem em
  2026-09-01: +9 matrículas/R$ 22.450 em jun/26, +3/R$ 4.968 em jul/26,
  +3/R$ 6.690 em ago/26; recongelar um período recalcula com a regra nova).
  `turmas.unyflex = 1` permite isolar essa receita por SQL.
- **Cruzamento matrícula ↔ vendedor/oportunidade** (roda ao fim de cada sync,
  só no SQLite): (a) direta — `wallet` → `pessoas` por nome normalizado exato
  contra `nome` + `nomes_alternativos` (formatos reais do wallet incluídos na
  migração 7; sem match = listado no relatório, ex.: "Unyflex", ex-vendedores);
  (b) por contato — e-mail exato em minúsculas (confiança alta), telefone pelos
  últimos 9 dígitos (média) ou 8 (baixa), gravado em
  `oportunidade_id`/`match_metodo`/`match_confianca`. Matrícula sem match
  NUNCA é descartada (pode ser venda fora do CRM). Relação
  oportunidade→matrículas é **1:N** (uma venda B2G vira várias matrículas).
  Empate entre oportunidades candidatas: prefere Conquistada, depois a mais
  recente.
- **Segurança**: HTML sempre escapado antes de renderizar; senhas só como hash
  argon2id no banco; `SESSION_SECRET` obrigatório (fail-fast, sem fallback);
  cookie `httpOnly` + `sameSite: lax` + `secure` quando `NODE_ENV=production`,
  12 h de validade; `trust proxy 1` para proxy reverso; login com resposta
  genérica, hash de sacrifício contra timing e bloqueio progressivo; toda rota
  de aula filtra por `usuario_id` da sessão.

## Roadmap

### ✅ Etapa 1 — Protótipo de interface + transcrição
### ✅ Etapa 2 — Integração real com a API da Anthropic
### ✅ Etapa 3 — Login, gerenciamento de aulas e exportação (concluída)
- Login com usuário fixo do .env, sessão em cookie assinado, botão Sair
- SQLite (better-sqlite3): aulas + anotações, salvas em tempo real
- Telas: Minhas Aulas (busca, nova, renomear, excluir), sessão ao vivo por aula,
  visualização de aula encerrada
- Exportação PDF (puppeteer-core + Chrome) e DOCX (docx)

### ✅ Etapa 0 — Endurecimento da base (concluída)
- Tabela `usuarios` (argon2id) com seed do primeiro admin; sessão por `usuarioId`
- Migrações de esquema com `PRAGMA user_version`
- `SESSION_SECRET` obrigatório; store de sessão persistente em SQLite
- Rate limit progressivo no login (por IP e por login); cookie `secure` em produção
- Posse de recursos por usuário (fim do IDOR em `/api/anotacoes`)
- Bugs corrigidos: corrida no encerramento (transcrição sobrescrita) e microfone
  negado que encerrava a aula permanentemente

### ✅ Etapa 1 (central de dados) — Ingestão e modelo canônico (concluída)
- Migração 4: `pessoas` (ramal + crm_user_id + wallet unificados), `ligacoes`,
  `oportunidades`, `turmas`, `matriculas`, `metas`, `periodos`, `importacoes`
- Importadores idempotentes com relatório e auditoria; CDR (CSV) e oportunidades
- Sincronização snapshot do MySQL Unyflex (somente leitura, cópia local)
- Migração 15 (2026-09-01): turmas `unyflex = 1` entram com matrículas
  `final_value > 1000`; `turmas.unyflex`; turma nova na cópia local recebe
  histórico completo no sync (quebra de comparabilidade registrada acima)
- Migração 16 (2026-09-04): indicador `receita_semana` (R$ 20.000/semana por
  vendedor) — ver `metas`. Migração 17 (2026-09-04): vendedor Eduardo e ramal
  2001 consolidado nele sem vigência (quebra de comparabilidade em `pessoas`)
- Tela `/central` (uploads, sync, histórico de ingestões)
- Migração 5: fonte de oportunidades trocada do Ramper para o **Omie** (.xlsx) —
  modelo fase × status, datas de entrada por fase, `oportunidade_mudancas`,
  `pessoas.nomes_alternativos`, contador de idênticos na auditoria

### ✅ Etapa 2 (central de dados) — Motor de métricas (concluída)
- `metricas.js`: motor **em SQL puro — nenhum número sai de modelo de linguagem**;
  denominador = **dias úteis** (seg–sex; feriados descontados desde a migração 33);
  discadas (meta 45/dia, inclui "só Encerrada") ≠ atendidas (qualidade);
  **TMA = tempo_conversa_seg, nunca duração bruta**; leads (meta 14/dia) por
  `fase_01_em`; perdidas por `COALESCE(fase_06_em, atualizado_em)` (flag de
  aproximação); **matrículas (meta 1,3/dia, conta alunos) ≠ vendas
  (conquistadas) ≠ receita — sempre as três lado a lado**; conflito de
  atribuição: vale o wallet, contado e exposto; canais (Unyflex) e sem
  atribuição fecham os totais da empresa fora de ranking/metas/feedback.
  Migração 9 retroagiu as metas padrão para 2026-01-01.
- Períodos congelados com versões (`periodo_snapshots`) — tela `/relatorios`
- Tela `/saude` (frescor, wallets/vendedores sem match, matrículas sem
  oportunidade, conquistadas sem matrícula, conflitos, alunos órfãos)
- Painel de TV 2.0 `/tv?token=` — **rotação automática** entre quatro visões (seis desde 2026-09-25, com as duas de leads parados — ver "TV — leads parados no funil")
  (crossfade + indicador; a quarta, **RECEITA DA SEMANA**, entrou em
  2026-09-04 entre SEMANA e MÊS — por vendedor, R$ feito em número grande
  "/ R$ 20.000", barra na largura toda, % e "faltam R$ X"; meta =
  `receita_semana` própria ou padrão; sai da rotação sem meta cadastrada;
  `?fixo=receita`; cruzar a meta entra no mesmo tratamento de celebração das
  metas da semana; `.tv-linhas-compactas` automático com mais de 5 nomes):
  **HOJE** (barras discadas × meta com ritmo projetado
  pela hora do último dado do CDR, jornada 09:00–18:00; comparativo "terça passada: N" por consultor para discadas/leads/matrículas — métrica sem dado no mesmo dia da semana anterior é omitida em silêncio; a visão **sai da
  rotação** quando não há CDR do dia — `?dia=sempre` força com selo), **SEMANA**
  (**meta FECHADA — decisão de 2026-08-19**: 225 ligações, 70 leads e 6,5
  matrículas = metaDia × 5, seja segunda ou sexta; o contexto temporal é o
  "dia N de 5" no título — só a TV usa meta fechada, o motor interno segue
  proporcional; selo ✓ ao cruzar meta, pódios visuais de
  ligações/leads/receita) e **MÊS** (a mais espaçosa: barras grandes de receita
  × R$ 75.000). **Gráficos em SVG puro desenhados no próprio tv.js — sem CDN
  (o container pode não ter internet)**: sparkline de discadas dos últimos 5
  dias úteis ao lado do número no DIA (termina no último dia com dado — nunca
  mostra zero de dado-que-não-chegou como queda); curva acumulada da semana ×
  traçado ideal (45/dia até 225) na SEMANA; funil de oportunidades ATIVAS por
  fase do Omie na visão do DIA; gauges semicirculares de receita × R$ 75k no
  MÊS. Regra: legível a 4 metros — traço grosso, rótulo grande, innerHTML só
  quando o SVG muda (sem flicker). **Celebração em dois níveis**: FESTA =
  matrícula nova E meta batida (dia 45 ligações; semana 225/70/6,5, sempre na
  virada <100% → ≥100%) — capivara feliz em **SVG original** (arte própria,
  sem personagem de terceiros) subindo e acenando, confete cheio, fanfarra
  WebAudio ~3,5 s, overlay de 6 s com nome e valor; `?festa=demo` dispara uma
  festa de exemplo ao carregar. DISCRETO = ingestão comum (pulso de borda +
  toast), sem festa — acontece várias vezes ao dia.
  **Legibilidade (2026-08-19)**: linha do consultor enxuta — nome,
  número principal (discadas × meta), barra, ritmo/atingimento e no máximo dois
  secundários (✨ leads e 🎓 matrículas; no dia, + comparativo de discadas da
  semana passada); atendidas/taxa/TMA/receita saíram da linha — detalhe fino é
  dos relatórios internos. **Tempo real por SSE**: ingestão concluída → evento → refetch;
  polling de 60 s como rede de segurança; diff no cliente anima contagem, dá
  glow em quem mudou/cruzou meta e dispara **celebração de matrícula nova** — **somente matrícula com criada_em de HOJE** (delta do painel do dia: backfill/lote histórico muda números sem confete) e com teto de segurança
  (overlay ~5 s com nome + valor, confete e som próprio — funciona sem som).
  **Toda ingestão concluída recebida por SSE** (nunca pelo polling) dispara o
  aviso: **pulso na borda da tela (~2,5 s)** + toast no canto com a fonte ("CDR
  atualizado", "Omie atualizado", "Unyflex sincronizado") + alerta sonoro curto
  se o som estiver armado; rajada de eventos = um aviso só (janela de 3 s),
  toast acumulando as fontes. **Som: silêncio é o padrão, não falha** — sem
  overlay de desbloqueio; a preferência global `tv_som` (toggle na /central)
  vem no payload, `?som=1|0` é override por dispositivo. Com som habilitado o
  cliente tenta armar o AudioContext direto (funciona com
  `--autoplay-policy=no-user-gesture-required`); se o navegador segurar, um 🔕
  discreto no rodapé arma com um clique (única interação da tela).
  `pessoas.entra_painel = 0` fica fora de dia/semana/rankings (receita só no
  mês); `entra_tv = 0` some da TV inteira, mês e "Equipe no mês" incluídos.
  Estado atual: Renato de volta a tudo (migração 14, 2026-08-25); Eduardo
  desde a migração 17 (2026-09-04), herdeiro do ramal 2001 e de todo o seu
  histórico;
  **Hirlan e Douglas fora da TV temporariamente desde
  2026-08-19 (Jhonnata desde a saída, migração 30), via `OCULTOS_TEMPORARIOS_TV` no fim do `db.js`; fora também do feedback desde a migração 30** — lista
  aplicada em TODO startup, depois das migrações, então sobrevive a banco
  recriado do zero e a UPDATE manual em contrário. Reverter = remover o nome
  da lista e reiniciar (a restauração para 1/1 é automática e atinge só quem
  foi ocultado pela lista — rastreado em `configuracoes.tv_ocultos_aplicados`;
  Renato não passa por ela). Nenhuma ingestão cria linha em `pessoas` (nome
  sem match vira ressalva com `pessoa_id NULL`), então não há outro caminho de
  "renascimento" além do seed — já coberto pelo reforço. (As flags só afetam a
  TV; /relatorios, /saude e feedback continuam com todos.)
  "Sem dados" (tudo zero) é neutro cinza — vermelho só para atrasado com dado
  real. **Decisão revogada em 2026-08-18**: receita por consultor e ranking de
  receita APARECEM na TV; continua fora qualquer texto avaliativo sobre pessoas
  — só número, tudo do motor SQL, zero IA
- Validado contra a conferência da semana 10–14/08 (1.225+1 discadas, 723
  atendidas, taxas por consultor, 176 leads na janela, 4 vendas)
- **Painel de metas `/metas` e meta da equipe (2026-08-25, migração 14)**:
  tela autenticada para editar, sem SQL, o padrão da equipe e a meta própria
  de cada consultor (diária e mensal: ligações, leads, matrículas, R$;
  semanal: só receita, desde 2026-09-04, com projeção mensal × 52 ÷ 12 ao lado
  para comparar com a meta mensal — informação, nunca ajuste automático) com
  vigência por data (histórico preservado), mais a meta da EQUIPE em R$
  (semana e mês — número próprio, soma das individuais mostrada ao lado só
  para comparar) e o toggle da Gerencial. Na TV: **cartão de destaque "FALTA
  PARA A META DA SEMANA"** (R$ gigante + barra `.tv-trilha-grande` + "R$ feito
  de R$ meta · % · dia N de 5" + linha do mês) intercalado na rotação —
  **desde 2026-11-18, a cada DUAS telas** (A → B → cartão → C → D → cartão
  …; com número ímpar de telas a última também ganha o cartão; antes era
  depois de cada tela, nove vezes por ciclo — ver "Aba Gerencial e tela
  PATRIMÔNIO na TV"), com duração
  própria `?destaque=N` s (padrão 12; as telas seguem com `?giro`), `?fixo=
  destaque` para fixar; sem meta da semana cadastrada o cartão sai da rotação
  (log no console). Receita da equipe para a meta = TODOS os consultores
  ativos, independente das flags de TV (quem está oculto continua vendendo) +
  Gerencial se o toggle estiver ligado. Visão MÊS: título sem valor único
  (meta de receita pode ser por pessoa), 2ª linha "📞 N/meta · ✨ N/meta · 🎓
  N/meta" só com metas mensais cadastradas, cartão Gerencial (valor, sem
  gauge/meta) e rodapé "Equipe no mês: R$ X de R$ Y (N%)" vindo de
  `mes.equipe` (não mais soma no cliente). Curva acumulada da SEMANA usa a
  soma das metas diárias de quem está no painel (respeita meta própria).
  `/relatorios` ganhou "Meta R$" e "%" por consultor (`receita_dia` × dias
  úteis; "—" em snapshot antigo).

### ✅ Etapa 3 (central de dados) — IA sobre as métricas (feedback individual concluído)
- `feedback.js` + migração 13: feedback individual por período congelado,
  gerado na tela /relatorios (detalhe do consultor). A IA **consome as métricas
  prontas do snapshot — nunca produz números**: o dossiê vai com tudo
  pré-formatado (R$, %, tempos) e até as comparações "acima/abaixo da média" e
  posições de ranking vêm calculadas em JS (deixar o modelo comparar decimais
  produziu conclusão invertida em teste). Minimização de dados: nomes de
  colegas nunca chegam ao modelo — só agregados da equipe e "Nº de M".
- Respeita `entra_feedback` (Renato → 403); elegibilidade vem do GET.
- Auditável: cada geração grava `fatos_json` (dossiê exato) + `snapshot_id`;
  regerar cria nova versão, com seletor de versões na tela.
- Pendente da etapa: outras aplicações de IA sobre as métricas (ex.: análise
  do período para a equipe), a priorizar.

### ✅ Inteligência comercial por território (`/territorio`, 2026-09-09, migrações 18–19)
Três níveis (estado PR/SC → regional → município) com receita e matrículas e
filtro de período; tudo em SQL, **sem IA**. Feito em três fases, cada uma
aprovada pelo usuário antes da seguinte. Revisão manual concluída em
2026-09-09: 11 pendências + 3 aproximados resolvidos por decisão do usuário
(CEP prevalece sobre nome digitado — "CONCORDIA" com CEP 83024 virou São
José dos Pinhais); 0 pendências, conferência fechando nos 4 elos:
- ✅ **Fase 1** — referência (`dados/`, migração 18), `state`/`cep` no sync,
  casamento cidade → município em camadas com método/confiança, tela de
  cobertura + revisão manual (pendências, aproximados, regional principal dos
  compartilhados). Ver "Território" em Banco de dados.
- ✅ **Fase 2** (2026-09-09, migração 19) — `agregarTerritorio(de, ate)`:
  estado/regional/município com o filtro canônico de `metricas.js`; regional
  soma só a principal, compartilhados à parte; `temHistorico` distingue "sem
  dado" de "zero no período"; conferência obrigatória em 4 elos, exibida com
  números e nunca ajustada. Navegação em tabelas com breadcrumb e
  `location.hash` (`#/`, `#/r/<id>`, `#/m/<código>` + `?de&ate`); cartão
  "Outros estados" por UF; detalhe do município (alunos distintos, cursos,
  ticket médio, carteira por vendedor, lista de alunos, aviso quando pertence
  a outra regional). Revisão manual com sugestão do sistema, confirmação em
  lote e consulta de CEP pelo navegador.
- ✅ **Fase 3** (2026-09-09) — mapas em SVG puro a partir de
  `dados/mapa_PR_SC.svg` (malha do IBGE, qualidade mínima, 127 KB, `path
  id="m<código>"`, servida por `GET /api/territorio/mapa` — sem CDN; o
  cliente baixa uma vez, mede o bbox de cada path num svg invisível e clona
  o `<g>` da UF a cada render). **ESTADO**: PR e SC lado a lado, cada
  município pintado pela faixa da regional principal (5 quantis sobre os
  valores > 0 do nível), rótulo da sigla no centro da regional, hover
  destaca a regional inteira, barra "N de M municípios já compraram" por
  estado e a comparação PR × SC em texto (SC: 77 de 295; PR: 278 de 399);
  cartões "Outros estados" (por UF), "Sem município" e total ao lado.
  **REGIONAL**: viewBox no bbox da regional (+8%), resto do estado esmaecido,
  município por faixa própria, nome de cada município (rótulos ficam fora do
  `transform` que espelha o eixo y — coordenadas convertidas), compartilhado
  hachurado (`<pattern>`), cartão "Nunca compraram — o próximo cliente" com
  chips. **MUNICÍPIO**: mesmo mapa com o município em traço branco + painel
  da Fase 2 + prospecção: receita da regional no período e quantos municípios
  dela já compraram, vizinhos clientes (N de M, com valores; tabela e chips
  clicáveis) e a lista "na regional, nunca compraram". Modos **Receita |
  Matrículas | Prospecção** (prospecção pinta cliente em ciano e nunca-comprou
  em âmbar, nos 3 níveis). Cores: **sem dado (nunca comprou) = cinza neutro
  `#232a3d` com traço**, zero no período = faixa mais escura da escala
  (mesma distinção da TV). `Esc` sobe um nível; tooltip próprio; sem
  biblioteca. Vizinhança vem de `dados/vizinhos_PR_SC.json` (gerado pelo
  script a partir da própria malha: ≥ 2 vértices em comum; ≥ 1 só para quem
  ficaria isolado — 1.926 fronteiras; `--so-vizinhos` regenera sem rede).
- Regenerar a referência do IBGE: `node scripts/gerar-referencias-territorio.js`
  (precisa de internet; commitar o resultado).

### 🚧 Prospecção ativa no jonIAs (`/prospeccao`, iniciada em 2026-09-09)
As planilhas de carteiras por setor (ATIVOS PARANÁ, ATIVO SANTA CATARINA;
SP fica para depois — mesma rota, só escolher a UF) passam a viver no
jonIAs, que vira a fonte oficial; o Excel será abandonado. Sem IA. Plano em
fases, cada uma aprovada antes da seguinte:
- ✅ **Fase 1 — carga com fidelidade total** (migração 20): importador
  `prospeccao.js` (ver "Prospecção ativa" em Banco de dados), upload na
  `/central` com UF, relatório por aba, tela `/prospeccao` (cores → status,
  cobertura, colunas não reconhecidas), pendências de município na revisão
  de `/territorio`. Decisões: linhas ocultas entram marcadas; abas atípicas
  importam o que casa e mandam o resto para extras; reimportação = upsert e
  aba editada no sistema é recusada.
- ✅ **Fase 2 — tela de trabalho do consultor** (2026-09-09, migração 22):
  aba Trabalho em `/prospeccao` — tudo em memória depois de uma chamada por
  UF, sem recarregar página; edição inline, status, registrar contato com
  histórico, novo contato, exportação .xlsx (ver "Migração 22" em Banco de
  dados). Consultor só para a equipe atual (decisão do usuário).
- ✅ **Fase 3 — papéis e escopo** (2026-09-09, migração 23): papel
  `vendedor` ligado a `pessoas`, carteiras por regional (titular + apoios),
  corte no servidor (ver "Migração 23" em Banco de dados), `/usuarios`
  (criação com senha inicial, carteiras), `/trocar-senha`, `/meu-painel`,
  aba Gerencial na prospecção (admin). Estoque medido antes de repartir:
  20.671 contatos sem consultor (13.549 nunca tocados) — tabela por regional
  no plano da fase.
- ✅ **Fase 4 — cruzamento com o CDR** (2026-09-10, migração 24): cada
  ligação classificada por número (ver "Migração 24" em Banco de dados).
  Telas: aba Gerencial ganhou "Ligações do CDR × carteiras" (período, cartões
  por classe, tabela por regional com municípios ligados/com contatos/nunca
  ligados/fora da carteira e quem ligou, tabela por consultor, lista de
  números ambíguos com clique que abre os contatos na aba Trabalho na UF
  certa para corrigir o município, desconhecidas por DDD, botão "Recalcular
  cruzamento"); aba Trabalho ganhou a coluna **📟 CDR** (data×quantidade da
  última ligação ao número exato — em ciano — ou ao município, com quem ligou
  no tooltip; ordenável; **substituída em 2026-10-01** pelas colunas por
  telefone, ver "Última ligação por telefone"), o filtro "nunca ligado (CDR)" (`flags=nuncaCdr` no
  hash) e a seção "Ligações do PABX" na gaveta; `/meu-painel` ganhou "Minhas
  ligações × carteira" (cartões por classe, tabela por regional com "outros
  consultores" só em número, chips dos municípios da carteira sem ligação no
  período linkando para a tela de trabalho). Decisões do usuário: ambígua não
  conta; só leitura; classificação estendida a Omie e matrículas.

### ✅ TV — leads parados no funil (2026-09-25)
Duas telas novas na rotação, em kanban por vendedor, sem IA (`paradosTv()`
em `metricas.js`, campo `parados` do payload da TV): **AMARELA** "parados
há 3 a 9 dias" e **VERMELHA** "URGENTE — parados há 10 dias ou mais", faixas
sem sobreposição. Regras (decisões do usuário):
- só `status = 'Ativo'`; "parado" = dias corridos desde a entrada na fase
  ATUAL (`fase_NN_em` da `fase_atual`), contados sobre o **banco inteiro**
  (união das importações do Omie, não só o último arquivo);
- sem data de entrada na fase (≈ 195 oportunidades da carga inicial do Omie
  de 01/08, que não trouxe datas de fase): **piso conservador pelo
  `atualizado_em`**. A fase atual começou no máximo na última atualização,
  então o número nunca superestima, e o card mostra "≥ N dias";
- colunas = consultores ativos com `entra_tv = 1`, todos presentes; canais
  (Gerencial) fora. Topo da coluna: nome, **contagem em tipografia grande**
  (o placar é o principal) e "mais antigo: N dias". Abaixo, os 5 cards mais
  antigos (conta, dias, fase, ticket); o que não cabe inteiro na altura da
  tela sai e entra no "+ N outros" (`ajustarCards`, a contagem é sempre
  exata). Vendedor sem nenhum na faixa: "0 ✓" em verde — mérito, não falha;
- faixa vazia sai da rotação (log no console); o cartão da meta da semana
  entra depois de cada uma, como nas outras telas; `?fixo=parados3|parados10`;
- **aviso de dado defasado** no rodapé de cada tela: quantas das
  oportunidades da faixa NÃO vieram na última importação do Omie, com a
  data dela. Em produção, em 2026-09-25, só 285 de 1.275 ativas tinham vindo
  no último arquivo: as outras podem ter mudado de fase no CRM sem o sistema
  saber. Também explica o "≥".
- Números de produção em 2026-09-25: 120 na amarela (45 com 3 dias, 23 com
  4) e 1.092 na vermelha. A rotação passou de 45 s para 30 s por tela (20 s desde 2026-10-01)
  (`?giro`).

### ✅ Rota do dia (2026-09-30, migração 28)
Ver "Migração 28" em Banco de dados. Antes de ligar em produção:
`docker compose exec -T jonias node - /app/data/aula-ai.db < scripts/viabilidade-rota.js`
(só leitura; aceita `"setor1|setor2"` como 2º argumento) mostra o estoque por
consultor × regional, contatos fora de todas as rotas e quem está sem carteira.
Medido em 2026-09-30 na base local: ~84% dos telefones de QUALQUER setor são
iguais a algum telefone de licitação — foi isso que levou à opção B do
bloqueio (por telefone só dentro da campanha).
**Equipe atual da prospecção** (`equipeAtual()` em `prospeccao.js`): a lista
`CONSULTORES_ATUAIS` (Jhonnata incluído em 2026-09-30 — tinha ramal e
carteira, mas não podia receber contato na aba Trabalho) ∪ todo consultor
ativo com carteira ou com usuário vendedor ativo. Fonte única para o seletor
de consultor, o casamento do consultor da planilha e `/usuarios`.

### ✅ Última ligação por telefone e TV da Rota (2026-10-01, sem migração)
- **Aba Trabalho e Rota do dia**: as colunas **📟 Última ligação** (data e
  hora, ✓ atendida · N min ou ✗ não atendida, como na baixa da rota) e **Quem
  ligou** substituíram a antiga "📟 CDR", que olhava o número quando ele era
  único e, se não, o município. Decisões do usuário: são **por TELEFONE**,
  só a coluna Telefone (o WhatsApp aparece só na gaveta), e contam só as
  ligações de SAÍDA. `ligacoesPorTelefone()` em `cruzamento.js` usa nono
  dígito via `variantes` e as classes `prospeccao`/`ambigua`, e vem no
  payload como `cdr: {ultima, compartilhados, pessoas}`. É derivado e atualiza
  sozinho a cada importação do CDR. O PATCH de telefone devolve a ligação do
  número novo. **Telefone compartilhado**: `⇆N` na célula, com dica de que
  a ligação foi para o NÚMERO e não diz o setor. N conta os contatos da base
  inteira com o mesmo número (o geral da prefeitura).
- **Quem ligou** = dono do ramal NA DATA, calculado na leitura
  (`SQL_QUEM_LIGOU`: vigência em `ramal_vigencias`, senão `ligacoes.pessoa_id`).
  Vigência corrigida depois vale sem reimportar. O vendedor vê "outro
  consultor" (-1, no servidor), nunca o nome.
- Filtros: "nunca ligado" (agora por telefone, mesma flag `nuncaCdr` no hash)
  e "ligado nos últimos N dias" (`lig=N`; 1 = hoje). A gaveta mostra o
  histórico **completo** do telefone (as duas direções; recebida marcada),
  o WhatsApp à parte e as últimas do município.
- **TV — ROTA DO DIA** (depois de HOJE na rotação): por consultor, % em
  número grande + barra, "N de M feitas", atendidas, selo "rota curta (cota
  45)". Percentual = **feitas ÷ itens da rota** (decisão do usuário: rota
  curta fecha 100%). Feita = baixa pelo CDR ou manual. Respeita `entra_tv`.
  Sai da rotação sem campanha vigente hoje ou sem rota com itens. Fechar
  100% dispara a festa "ROTA CONCLUÍDA" (virada <100 → 100, mesmo dia). Baixa
  pelo CDR chega por SSE na importação; a baixa manual chega pelo polling de
  60 s.
- Rotação: 20 s por tela (`?giro=N` continua).

### ✅ Meta de pipeline, rota como meta e TV de status/prêmio (2026-10-02, migração 29)
Decisões do usuário (2026-10-02), em duas fases aprovadas separadamente:
- ✅ **Fase 1 — metas, motor e telas internas** (migração 29). **Pipeline do
  dia = Σ ticket ATUAL das oportunidades com `fase_01_em` no dia, por
  vendedor** (definição A; ticket zero soma zero; ticket preenchido depois NÃO
  é descontado, só sinalizado — descontar zeraria quase todos: 74% dos leads
  da Agnes e 91% dos do Renato nascem sem ticket em produção; o usuário trata
  o preenchimento com a equipe). Meta `pipeline_dia` R$ 8.400 desde 05/10;
  semana (× 5 = R$ 42.000) e mês (× dias úteis, out/26 = R$ 184.800) são
  DERIVADOS, sem indicador próprio. Em produção (18/09–01/10) só Frederico
  (8/10) e Eduardo (7/10) batiam com regularidade. Metas de leads encerradas
  em 04/10 (relatório antigo segue com a meta que valia); `ligacoes_dia` (45)
  continua vigente só para os relatórios internos. Motor
  (`calcularMetricas`): `porPessoa[].pipeline` = `comMeta` + `dias {batidos,
  avaliados}` (dia útil encerrado conta; o dia em curso só se já bateu — nunca
  reprova antes de acabar) + `qualidade`; `equipe.pipelineCentavos`,
  `metaPipelineCentavos`, `conversaoPipeline`. **Blindagem contra ticket
  inflado (só visibilidade, nada bloqueia)**: % de leads com ticket zero na
  1ª importação (`SQL_TICKET_ORIGEM`: valor anterior da mudança de ticket mais
  antiga), % do pipeline vindo de ticket aumentado depois do dia da criação
  (`SQL_TICKET_RETROATIVO`, piso — só visível quando a oportunidade vem em
  duas importações), % do maior ticket e conversão histórica pipeline →
  matrícula (receita das matrículas ligadas ÷ ticket > 0 dos leads criados
  até 30 dias antes do fim do período; `conversaoPipeline`). Telas:
  `/relatorios` (colunas Pipeline/Meta/%/Dias ≥ meta, cartão da equipe,
  tabela "Qualidade do pipeline" com ⚠ em ticket zero ≥ 50%, retroativo ≥ 30%,
  maior ticket ≥ 50% ou conversão < metade da equipe — limiares só pintam),
  `/saude` ("Leads ativos sem ticket" por consultor, há quantos dias — lista
  de trabalho para corrigir o CRM), `/meu-painel` (pipeline, "bateu N de M
  dias", os quatro indicadores e os próprios leads sem ticket — sem números da
  equipe), `/metas` (coluna Pipeline; semana/mês derivados exibidos) e o
  dossiê do feedback (bloco `pipeline`). Snapshot congelado antes não tem
  `pipeline`: as telas mostram "—" e pedem recongelar.
- ✅ **Fase 2 — TV** (2026-10-02, sem migração). Rotação: **STATUS →
  RANKING DE VENDAS → SEMANA → RECEITA → MÊS → parados** (cartão da meta
  intercalado, 20 s, `entra_painel`/`entra_tv` respeitados). HOJE (45
  ligações) e ROTA DO DIA saíram — a festa de 45 ligações e a de leads também.
  Regras em `statusSemanaTv()` (`metricas.js`), sobre as rotas da semana
  (`rotasDaSemanaTv()` em `rota.js`):
  - **Rota**: hoje = feitas ÷ itens (rota curta fecha com o que recebeu, dito
    na tela); semana = todo dia ENCERRADO com rota fechou 100%; hoje só conta
    quando fecha. Estados `ok | pendente (hoje em curso) | fora (perdeu dia) |
    sem_rota` (neutro, não conta contra).
  - **Pipeline**: ~~"bateu N de M dias"~~ — **desde 2026-10-05 a STATUS mostra
    o % do ACUMULADO DA SEMANA × meta diária × 5 (R$ 42.000)**, "R$ 25.200 de
    R$ 42.000", barra e "faltam R$ X" / "✓ elegível". O `estado` continua
    sendo o RITMO (acumulado ≥ meta diária × dias até hoje = `ok`; `pendente`
    = cobre até ontem e hoje ainda falta; `fora` = abaixo até ontem), exibido
    na linha de baixo, e só decide o EM DIA. Sem meta = neutro.
  - **EM DIA** (destaque verde + festa na virada) = rota de hoje 100% (ou sem
    rota hoje) e pipeline `ok`. A festa ROTA CONCLUÍDA continua; se as duas
    viradas vêm juntas, uma festa só.
  - **Prêmio** = maior receita de MATRÍCULAS da semana entre quem não está
    `fora` na rota e tem **pipeline ACUMULADO DA SEMANA ≥ R$ 42.000**
    (`pipeline.elegivel`; decisão do usuário, 2026-10-05: por dia não
    funciona, o lead grande cai num dia só). A meta diária de R$ 8.400 segue
    nos relatórios internos. Pré-requisitos, não desempate. Pódio dos 3
    primeiros em vendas com os requisitos de cada um: rota perdida = "FORA DO
    PRÊMIO" (definitivo); pipeline abaixo = "AINDA NÃO ELEGÍVEL" com "R$ 25,2k
    de R$ 42k — 60% · faltam R$ 16,8k"; e a linha "se a semana fechasse agora,
    o prêmio iria para…". Faixa fixa: "… ROTA 100% e o PIPELINE DA SEMANA NA
    META (R$ 42.000)" (o valor vem do payload).
  - **Nada de qualidade do pipeline na TV** (decisão do usuário: ticket zero,
    retroativo e concentração são conversa individual — ficam em
    /relatorios, /saude e /meu-painel); a TV chama o motor com
    `{qualidade: false}`.
  - SEMANA: pipeline × R$ 42.000 (meta fechada), "N de M dias na meta", rota
    100% em N de M dias e matrículas; pódios Pipeline / Rota (feitas) /
    Receita; curva acumulada do pipeline × ritmo de R$ 8.400/dia. MÊS: 📈
    pipeline × meta diária × dias úteis do mês no lugar de ✨ leads.
  - Saída da rotação: STATUS sem rota hoje E sem meta de pipeline; RANKING
    enquanto ninguém do painel vendeu na semana.
  - O payload da TV passou a usar a data de **Brasília** (o container roda em
    UTC; antes, depois das 21 h a TV já "virava o dia").
  - **Navegação manual** (2026-10-02): setas ‹ › nas laterais (grandes,
    invisíveis até mexer o mouse ou tocar; somem em 3,5 s) e ← → / PageUp
    PageDown no teclado (passador de slide). Anda uma TELA entre as que estão
    na rotação agora (fora por falta de dado continua fora; o cartão da meta
    é pulado) e pausa o giro por 60 s; uma pílula no rodapé mostra "rotação
    pausada · volta em N s · ▶ retomar" (clique ou Esc retoma na hora). O
    refresh durante a pausa não troca a tela escolhida. Com `?fixo=` não há
    navegação. Sem ninguém tocar, comportamento idêntico ao anterior.
  - Medido: com 6 consultores, a tela STATUS ocupa ~50vw de altura (cabe numa
    TV 16:9, 56vw); com mais de 6 entra o modo compacto.

### ✅ Saída do Jhonnata, fila de setores e pipeline semanal no prêmio (2026-10-05, migrações 30–31)
Decisões do usuário em 2026-10-05:
- **Jhonnata saiu da equipe; último dia 02/10/2026** (migração 30). Nada do
  histórico é apagado e ele continua `ativo = 1` (relatórios internos de
  outubro seguem com ele, como Hirlan/Douglas). Flags de painel/TV/feedback
  em 0 e nome em `OCULTOS_TEMPORARIOS_TV`; fora de `CONSULTORES_ATUAIS`.
  Ramal 2004: vigência dele fechada em 02/10, `pessoas.ramal` NULL — o ramal
  fica **sem dono** (ligação de 03/10 em diante sem `pessoa_id`) até alguém
  assumir (nova linha em `ramal_vigencias`). Carteira: vínculos removidos; o
  log da migração lista cada regional (ÓRFÃ / sem titular / coberta) com os
  contatos — a redistribuição é do usuário em /usuarios (definir o titular
  atribui os sem-consultor). "Liberar tudo": contatos com ele como consultor
  ficam sem consultor (histórico `pessoa_id`, sem `editado_em`), rotas dele
  depois de 02/10 sem baixa são descartadas (os telefones ficariam presos 7
  dias), usuário vendedor desativado. `scripts/carteira-consultor.js` (só
  leitura) mostra o mesmo retrato ANTES do deploy. O painel da Rota só lista
  como "sem carteira" quem tem `entra_painel = 1`.
- **Fila de setores na Rota** (migração 31): a campanha é uma lista ordenada de
  tipos montada no painel (↑ ↓ ✕, "+ adicionar", "Salvar fila" em dois
  cliques). Geração por FASES (`gerarRotas`): cada consultor começa no
  primeiro tipo com estoque e, se não enche a cota, completa com o próximo no
  mesmo dia; cada um anda sozinho e **voltava** a um tipo anterior quando o
  bloqueio dele vencia (regra literal "primeiro tipo com estoque" —
  **substituída pela fila cíclica na migração 32**, ver abaixo). Cota da rota = a do tipo em que ela começa. **Um telefone por dia
  em todas as rotas, mesmo entre tipos** (a baixa pelo CDR é pelo número);
  como ~84% dos números são o geral da prefeitura, completar com o próximo
  setor tende a usar outros municípios no mesmo dia. Bloqueio por telefone =
  dentro do tipo DO ITEM (`rota_itens.tipo_id`). Tela: coluna "Setor da fila"
  na Rota do dia (faixa também na troca de setor), subtítulo com os setores;
  painel com "Setor atual (Nº de M)", "Dias no setor" e "Dias na fila" por
  consultor (`estoqueDaFila`: elegíveis ÷ cota de cada tipo; telefone em dois
  tipos conta nos dois — são duas ligações), cartão do estoque da fila por
  tipo e um cartão de acumulado por tipo (`acumuladoDoTipo`: desde a
  sequência de campanhas que contém o tipo). Tipo inativado dentro da fila é
  pulado (log).
- **Prêmio pelo pipeline acumulado da semana** — ver Fase 2 da meta de
  pipeline acima (`pipeline.elegivel`, `pct`, `faltaSemanaCentavos`).

### ✅ Fila cíclica e as 7 campanhas por curso (2026-10-06, migração 32)
Motivo: `scripts/simular-fila.js` (só leitura; simula a fila dia a dia numa
cópia temporária do banco com o `rota.js` real) rodado em produção mostrou
que, com a regra da 31, as campanhas 6 e 7 **nunca** eram alcançadas em dois
meses (07/10 a 08/12): o bloqueio de 30 dias da 1ª vence antes do fim da fila
e todos voltavam a ela. As campanhas NÃO consomem o estoque umas das outras
(entre tipos o bloqueio é por contato e as abas são outras), embora 87–97%
dos telefones de cada uma já tenham sido ligados numa anterior (número geral
da prefeitura) — o limite era só a volta ao 1º tipo.
- **Campanhas = CURSOS** (decisão do usuário; um tipo de rota por curso, com
  as abas de quem compra aquele curso — evidência: 248 matrículas casadas por
  e-mail com contatos da prospecção), na ordem da fila:
  1. **Licitação com IA** — o tipo "Licitação" RENOMEADO (mesmo id: o
     bloqueio por telefone do que foi ligado desde 01/10 continua; rotas
     antigas passam a exibir o nome novo) + Compras PM/CM, COMPRAS (SC),
     PREGOEIRO (PR/SC), SAUDE LICITACAO, ETP E TR, GESTOR E FISCAL DE
     CONTRATOS, Agente de contrataçãoFiscais;
  2. **Comunicação Pública 360º** — COMUNICAÇÃO PM/CM, SECOM, ASSESSOR PM/CM
     (assessor atende tudo, mas a campanha precisa do volume e 7 matrículas
     casadas dão respaldo — decisão do usuário);
  3. **Portal e Ouvidoria** — TRANSPARENCIA PM, Controle interno, Controle
     Interno - CM, CONTROLE INTERNO PM/CM. ⚠ **"Controle interno" é ESCOLHA
     FRACA**: entrou porque sem ele a campanha não existe (TRANSPARENCIA PM
     sozinha tem 91 aptos). **Se a conversão da campanha 3 vier baixa, é o
     primeiro suspeito.**
  4. **Patrimônio** — PATRIMONIO PM, FROTAS E PATRIMONIO PM, Patrimonio CM,
     PATRIMONIOFROTAS PM/CM;
  5. **Finanças** — FINANÇAS PM, TESOURARIA e CONTABILIDADE PM/CM;
  6. **Tributação Municipal** — TRIBUTAÇÃO (PR), PM TRIBUTAÇÃO (SC);
  7. **IA na Câmara Municipal** — TODAS as 24 abas CM (confirmado nos dados:
     ~5 abas por número da câmara, 7.204 contatos em 1.437 telefones — na
     prática liga-se uma vez para cada câmara); Legislativo, Chefe de
     Gabinete, Assessor e Servidores primeiro (o contato escolhido por
     telefone segue a ordem das abas). 64% desses contatos estão também nas
     campanhas 1–5: dentro de 30 dias delas ficam bloqueados por contato.
  Fora de todas: RH, Servidores, Jurídico, Educação, Engenheiros, Obras, Meio
  Ambiente, Planejamento, Gabinete PM, LEGISLATIVO PM (SC), GM, Página28, EX
  PLANILHA PM, RPPS/Autarquia, SAÚDE PM (0 aptos).
- **Regra cíclica** (`gerarRotas` + `pontoDoCiclo` em `rota.js`): cada
  consultor tem um PONTEIRO e anda pela fila a partir dele, completando a
  cota com os tipos seguintes no mesmo dia (dando a volta se preciso). No fim
  da geração, o ponteiro vai para o primeiro tipo da volta que ainda tem
  estoque — elegíveis menos telefones postos hoje em rota NAQUELE tipo e
  contatos usados hoje; telefone que um colega pegou hoje em OUTRO tipo
  (um telefone por dia) só está indisponível hoje e não empurra o ponteiro.
  Passar do último para o primeiro = **volta concluída**. Volta inteira sem
  estoque: ponteiro parado, nenhuma volta registrada. Nunca volta a um tipo
  anterior no meio da volta (item sem baixa espera a próxima volta).
- Estado **na própria rota** (`rotas.ciclo` = volta no início do dia,
  `ponteiro_tipo_id` = onde o dia seguinte começa, `ciclo_concluido`):
  "refazer as rotas futuras" desfaz ponteiro e volta junto. Rotas anteriores
  à 32 têm ciclo NULL (todos começam na volta 1, tipo 1). Troca de fila: o
  ponteiro fica no tipo se ele continua na fila; se saiu, vai ao primeiro
  (sem registrar volta); tipo inativado → o próximo ativo.
- Painel: "Setor atual" = "Finanças, 5ª de 7 · volta N" (chip "nova volta"
  quando fecha na próxima geração), "Dias no setor" e **"Dias p/ fechar a
  volta"** (do setor atual até o último ÷ cota; estimativa). O histórico de
  campanhas intercala as voltas completas ("🔁 Frederico completou a volta 1
  — iniciada em …, N dias de rota"; `painel().campanha.voltas`); o log da
  geração também registra.
- A migração descarta as rotas futuras sem baixa (a de amanhã volta a ser
  gerada com a fila nova) e agenda a fila 1→7 no próximo dia útil.
- Simulação local (equipe hipotética de 5 cobrindo as 40 regionais, 60 dias
  úteis, tudo ligado): as 7 campanhas com dias > 0; uma volta leva **29 a 48
  dias úteis** conforme o tamanho da carteira (não considera feriados).

### ✅ Rota por setor de vendedor (2026-10-27, decisões do usuário)
Reestruturação para o fim do ano, em três fases: (1) feriados; (2) setores por
vendedor sem regionais, a partir de 03/11, com curso e turmas da campanha na
tela; (3) Rota Extra. `scripts/simular-setores.js` (só leitura) mede o estoque
de cada vendedor, os telefones bloqueados pelo histórico, as regras de
bloqueio e os complementos. Medido no banco local: com a regra T (a atual, por
tipo — decisão do usuário) Bianca (774 telefones, 17 dias) e Eduardo (859, 19)
ficam curtos em dezembro; a regra estrita (telefone bloqueado para todos)
deixaria todo mundo curto desde 13/11.
- ✅ **Fase 1 — feriados** (migração 33): tabela `feriados(data PK, nome,
  criado_em, usuario_id)`, `feriados.js` (cache em memória, invalidado na
  escrita). Dia útil = seg–sex fora da tabela, em `rota.js` (`diaUtil`: sem
  geração em feriado, inclusive em `gerarRotas` chamado direto; a rota de sexta
  17h vai para o próximo dia útil) e em `metricas.js` (`diasUteis`,
  `diaUtilAnterior`, `diasBatidos`, sparkline). A meta FECHADA da semana da TV
  passou de metaDia × 5 para metaDia × dias úteis da semana
  (`diasDaSemanaUteis`): na semana de Finados o pipeline do prêmio é R$ 33.600
  e o título diz "dia N de 4" (`diasNaSemana` no payload); a curva acumulada
  tem 4 pontos. `/metas` recebe `diasUteisPara {semana, mes}` do servidor.
  Seed: 02/11, 15/11 (domingo, sem efeito), 20/11 (Consciência Negra), 25/12,
  01/01/2027; 24/12 e 31/12 são dias úteis (o usuário ajusta na mão). Feriado
  passado não é cadastrado nem removido. Painel da Rota: seção "Feriados".
  ⚠ Quinta quebra de comparabilidade, pequena: período congelado antes que
  contenha um destes feriados tem 1 dia útil a mais que um recálculo.
- ✅ **Fase 2 — setores por vendedor** (migração 34, vale a partir de
  **03/11/2026**). Medido em produção em 27/10 (`simular-setores.js`): estoque
  Frederico 1.405 telefones, Bianca 733, Renato 998, Eduardo 844, Agnes 1.533;
  as rotas de outubro bloqueiam POR CONTATO 26% dos telefones da Bianca e 19%
  da Agnes em 03/11 (por telefone seria ~72% de todos — por isso os tipos são
  NOVOS e não reaproveitam os de outubro). Decisões do usuário:
  - `rota_campanhas.pessoa_id` (NULL = a geral, por carteira) e `modo`
    (`ciclica` | `prioridade`). Campanha PRÓPRIA = modo prioridade: todo dia
    começa no 1º tipo da fila (o setor principal) e completa a cota com o
    seguinte (o COMPLEMENTO) só quando falta estoque, no mesmo dia, sem
    intervenção — sem ponteiro, sem volta (`ciclo` NULL nas rotas). Quem
    tem campanha própria vigente (mesmo encerrada) sai da geral; a geral foi
    ENCERRADA em 03/11 pela migração. `participantes(data)` em `rota.js`
    junta as duas; `campanhaDaPessoa`, `campanhaAgendada`.
  - Sem regional: `elegiveisDe` com `pessoa.regionais` null pula o filtro de
    regional e o do consultor gravado no contato (o setor manda).
  - Tipos criados (nomes novos; abas por nome exato, senão normalizado, senão
    aviso no log): **Legislativo** (Frederico, 21 abas CM, sem LEGISLATIVO PM
    de SC e sem LICITAÇÃO CM), **Patrimônio e Frotas** → **Engenharia e Obras**
    (Bianca), **Comunicação PM** (com Gabinete PM/GABINETE PM) → **Educação**
    (Renato), **Finanças PM** → **Controle Interno PM** (Eduardo; "FINANÇAS PM"
    não existe em produção e fica de fora com aviso), **Licitação PM e CM**
    (Agnes, 14 abas, com LICITAÇÃO CM só dela). Agnes vai direto para
    Licitação, sem passar por Comunicação; não há divisão Renato × Agnes.
  - `rota_tipos.turmas_json` = `[{curso, data}]`; o complemento leva as
    turmas do principal. A tela da Rota mostra "Oferecendo: curso — turma
    dd/mm (próxima)" com as turmas de hoje em diante da fila da campanha da
    rota (`rota.turmas` em `GET /api/rota`).
  - **Escopo do vendedor** (`escopo.js`): com campanha própria vigente HOJE,
    a aba Trabalho é **LIVRE — a base inteira**, todos os setores, PR e SC
    (decisão do usuário, 2026-10-27, revendo a Fase 2, que cortava pelos
    setores da campanha: a Agnes precisa falar com Obras e Urbanismo, por
    exemplo). `clausulaContatos`/`contatoNoEscopo` não cortam;
    `municipioPermitido` = qualquer município da UF do contato. Continua: o
    consultor de terceiros sai mascarado (-1) e o vendedor só atribui
    contato a si mesmo; registro fora da rota vai para o histórico com o nome
    dele. A **Rota do dia não usa o escopo** — é gerada dos setores da
    campanha e só ela conta para meta e prêmio; a tela diz isso (aviso
    "Aba Trabalho: livre" em `#aviso-escopo`, frase na dica da Rota).
    Território, Meu painel e o painel do CDR continuam pela carteira regional.
  - Painel da Rota: tabela "Campanhas por vendedor" (fila hoje, próxima
    geração/agendada, turmas, "editar fila"), seletor do dono da fila no
    editor (geral ou um vendedor), coluna de turmas e campo de turmas
    (`curso; AAAA-MM-DD` por linha) nos tipos, acumulado por dono. Estoque
    (`estoqueDaFila(data)`) cobre as duas; "Estoque por regional" só a geral.
  - Verificado na cópia local: 03/11 com 45 itens por vendedor do setor
    principal; simulando todos os itens ligados até 23/12, o complemento
    entra sozinho (Bianca 27/11: 9 + 36; Eduardo 01/12) e sai quando o
    bloqueio do principal vence; nenhuma rota curta.
- ✅ **Fase 3 — Rota Extra** (migração 35): toda rota gerada leva a cota (45)
  + `EXTRA_POR_DIA` (15) itens; os 15 do fim são `rota_itens.extra = 1`
  (`rotas.extra` = quantos a rota oferece). A Extra é OPCIONAL: fica fora do
  progresso, do "rota 100%" da TV (`rotasDaSemanaTv` conta só `extra = 0`)
  e do prêmio — só a favor. Extra sem baixa quando a rota seguinte do
  vendedor é gerada entra nas PRIMEIRAS posições dela, DENTRO das 45 (opção a
  do usuário), com `origem_item_id`, se o tipo dela estiver na fila atual e
  o contato continuar apto (antes de qualquer escolha nova do dia).
  Como a rota de amanhã sai às 17h e o CDR costuma chegar depois, a ligação
  no DIA DA EXTRA também dá baixa no item herdado (`baixarPeloCdr` olha as
  duas datas; `baixarPorRegistro` marca a origem e a cópia). Tela: posições
  E1…E15 em âmbar, linha tracejada no início da Extra, "↪" no item herdado
  (com dica), "Extra: N de 15" no progresso. Painel: coluna Extra nas rotas
  do dia e cartão "Rota Extra — semana" (feitas por vendedor, `painel().extras`).
  Conferido na cópia local: 5 de 15 extras feitas em 03/11 → as 10 restantes
  nas posições 1–10 de 04/11; ligação em 03/11 às 17h40 importada depois dá
  baixa nas duas; progresso 45/45 com Extra 7 de 15 à parte.

### ✅ Antecedência de dois dias úteis na Rota (2026-10-28, sem migração)
Decisões do usuário (2026-10-28):
- **Antecedência N em dias úteis** (`configuracoes.rota_antecedencia_dias`,
  padrão 2 sem a linha, 1–5, seletor "antecedência" no painel da Rota): às 17h
  gera os próximos N dias úteis; antes das 17h, os N−1 próximos
  (`datasDevidas()` em `rota.js`; feriado e fim de semana pulados — na quinta
  29/10 às 17h saem 30/10 e 03/11, Finados no meio). Datas geradas em ordem: o
  bloqueio de cada dia já vê os itens dos anteriores (por telefone no mesmo
  tipo, por contato entre tipos — regra T, igual a gerar um dia por vez).
  "Gerar faltantes agora" e o seletor de data da Rota do dia cobrem os N dias
  (`devidas` no payload). Consequências: a troca de fila sem "refazer" passa a
  valer N dias úteis depois; um registro manual feito no dia 1 (fora da rota)
  não tira o contato da rota do dia 2, que já está gerada.
- **Extra não feita: ENCAIXE por cima** (opção recomendada e escolhida;
  a alternativa era refazer o 2º dia à noite). `encaixarExtras()`, no fim de
  cada tique depois das 17h, uma vez por dia encerrado
  (`configuracoes.rota_extras_encaixadas_ate`): as extras sem baixa do dia
  entram nas primeiras posições da rota seguinte do vendedor, dentro da cota,
  com `origem_item_id`; os itens dela descem (o que passa da cota vira extra) e
  as extras sem baixa que passam de cota + 15 saem (nunca trabalhadas — o
  telefone fica livre). Mesmas condições da herança na geração: tipo na fila,
  contato apto, telefone em nenhuma rota daquela data. A geração só herda de
  rota cujo dia já acabou (data < hoje, ou hoje depois das 17h) e nunca de
  extra já herdada. Com N = 1 a geração herda como antes e o encaixe não acha
  nada. **Custo medido na cópia local** (03/11 → 04/11, 5 extras feitas por
  rota): entraram 34 das 50 pendentes; as 16 restantes tinham o MESMO número
  (geral da prefeitura) na rota de um colega em 04/11 — um telefone por dia
  em todas as rotas — e voltam pelo estoque depois do bloqueio de 7 dias. Na
  virada 30/10 → 03/11 nada é encaixado: os tipos de 03/11 são outros.

### ✅ Rota finalização de ano (2026-11-10, migração 36; prazo 15/12)
Decisões do usuário de 2026-11-10, sobre o plano "Resumo_Rota Final_Unyflex.pdf"
(`fimdeano.js`, tela `/fim-de-ano`, **zero IA**):
- **Faixa ALFABÉTICA de município** por vendedor e UF (`faixas_vendedor`,
  vigência temporária 11/11–15/12; em janeiro voltam as carteiras): Frederico,
  Agnes, Eduardo, Bianca e **Danilo** (vendedor novo, migração 36; nome
  completo, ramal, wallet e Omie PENDENTES — sem ramal a baixa dele só sai
  manual). Comparação sem acento/caixa e "d'" + vogal = "do"; os 10 limites
  casam com o IBGE, faixas contíguas (PR 80/80/79/80/80, SC 59 cada).
  `elegiveisDe` corta pelo `pessoa.municipios` (consultor do contato ignorado).
- **Curso do dia** (`fim_ano_plano`, vendedor × dia → tipo): 8 cursos do PDF
  + LicitaExpo (11–13/11) + Turmas 2027 (14–15/12, todas as abas) viraram tipos
  de rota NOVOS (`fim_ano_cursos`: curso, setor, turma, captação) — bloqueio
  por telefone não herda as rotas anteriores. Abas por setor (decisões do
  usuário): Jurídico PM/CM em Gestão e fiscalização; Planejamento em
  Contabilidade e tesouraria; Comunicação CM em Legislativo e assessoria;
  Controle Interno em Transparência; RH em Administração e servidores.
  **Rascunho** (`gerarRascunho`): um curso por dia, rodízio entre os de
  captação aberta, pela menor fração do estoque já planejada (dias × 45 ÷
  telefones da faixa), escalonado entre vendedores; célula ajustada à mão
  (`manual`) não é tocada. Só vale depois de **PUBLICAR**: campanha própria
  `modo = 'plano'` por vendedor (fila do DIA = curso do dia + os outros cursos
  abertos como complemento), Renato e a campanha geral encerrados na mesma data
  (Renato sai da geração; vendas dele seguem no contador), rotas futuras sem
  baixa refeitas. Ajustar célula depois de publicado refaz a rota futura
  daquele dia.
- **Três blocos na rota**: 45 obrigatórias (base, contam para meta/prêmio/TV),
  15 da Rota Extra (`extra = 1`) e **20 de ÓRGÃOS NOVOS TODO DIA**
  (`rota_itens.extra = 2`, posições 1001…, rótulos N1…; fora do progresso, do
  "rota 100%", do prêmio e do encaixe das extras — indicador próprio no painel).
  Órgãos novos = consórcios, autarquias e RPPS da aba "Lista geral" da
  planilha (`importarOrgaosNovos` em prospeccao.js, `origem =
  'orgaos_novos'`, `entidade`, `cnpj`, `confirmar_antes` ← "Confirmar antes de
  ligar", `curso` ← "Cursos aderentes"); a coluna Consultor é IGNORADA:
  rodízio sobre UF → tipo (71/70/70/70/70). Entram com ou sem telefone (32 de
  351 têm): telefone preenchido na tela atualiza os itens de rota abertos
  (baixa pelo CDR passa a casar); sem telefone, baixa manual. Bloqueio por
  contato (30 d com baixa, 7 sem). Oferta do dia = primeiro curso aderente com
  captação aberta. ⚠ Com 70 por vendedor e 20/dia, a base acaba no 4º dia e
  volta conforme os bloqueios vencem (base ampliada prometida no PDF).
- **Contador dos R$ 500 mil** (header de todas as telas via `js/nav.js`, faixa
  na TV via `fimAno` do payload): matrículas por `criada_em` de 01/11 a
  31/12, sem canceladas, só **consultores** (é a definição dos R$ 79.580 do PDF:
  os cinco + Renato), meta base R$ 400 mil, supermeta R$ 500 mil, "por dia útil"
  até 15/12 (hoje incluído). Nasce DESLIGADO (`configuracoes.fim_ano_contador`):
  o admin confere com `scripts/diagnostico-fim-de-ano.js` em produção e liga em
  `/fim-de-ano`.
- **Turmas 2027 é o último complemento de TODO dia** (decisão do usuário,
  2026-11-10): sem ele, a base ficava curta de 09 a 11/12 (só IA na Câmara e
  Licitações com IA abertos, abas de licitação já usadas por contato).
- Simulação local (todos os itens com baixa, pior caso): 45 obrigatórias em
  todos os dias; órgãos novos esgotam em 16/11 e voltam em 14/12; zero item
  fora da faixa, zero telefone repetido no dia.
- **Período inteiro gerado de uma vez** (decisão do usuário, 2026-11-10): com o
  plano publicado, `garantirRotas` cobre também `fimDeAno.datasDoPeriodo()`
  (dias úteis de hoje a 15/12), em ordem — todas as rotas visíveis já, no
  seletor de data (até 90 datas). Para a lista pronta não repetir número,
  `bloqueiosPara` passou a tratar item de dia que AINDA NÃO ACONTECEU (hoje ou à
  frente) como ligado (30 dias) e, dentro do período, telefone não se repete
  no MESMO TIPO em dia nenhum; a geração de um dia semeia o "um telefone por
  dia" com as rotas que já existem na data (dia refeito para um vendedor só).
  Medido na cópia local: 120 rotas em ~7 s, nenhuma curta, zero repetição no
  dia e no tipo. **Mudou o plano depois?** `/fim-de-ano` → "Refazer a partir
  de [data]" (`refazerFuturas`, só de amanhã em diante): descarta as rotas do
  plano sem NENHUMA baixa e gera de novo, em ordem; rota com qualquer baixa
  fica (listada). Ajustar uma célula refaz só aquele dia.
- **Calendário de progresso** em `/fim-de-ano` (vendedores × dias: obrigatórias
  feitas/total, Extra, órgãos novos, total até hoje); cada célula abre a rota
  daquele vendedor no dia na aba Rota do dia (`#rota?data=&pessoa=`), a mesma
  tela que ele vê. O vendedor tem o link "abrir a rota" em cada dia do plano.
- **CDR × três blocos**: `baixarPeloCdr` já olhava todo item sem baixa (45,
  Extra e órgão novo com telefone); agora devolve `porBloco` (baixas novas) e
  a importação grava `rotaResumo` (`resumoBaixasCdr(de, ate)` dos dias do
  arquivo): por bloco itens, PABX, manual, **pendente com telefone (não
  ligou)** e **pendente sem telefone** (órgão novo: vale a anotação do
  vendedor), e por vendedor/dia as **ligações de saída para número fora da
  base** sem baixa em item ("ligou, mas o número não está cadastrado"). A
  /central mostra tudo no relatório do CDR.
- **Cota individual de fim de ano** (migração 38, 2026-11-10): R$ 100 mil
  (supermeta) e R$ 80 mil (base) por vendedor DO PLANO até 15/12, indicadores
  `cota_fim_ano_super`/`cota_fim_ano_base` (padrão desde 01/11, editáveis em
  /metas no escopo `fimano`, mesma vigência das outras metas). Vendido = as
  matrículas DELE (wallet → `matriculas.pessoa_id`) de nov/dez por
  `criada_em`, sem canceladas — a mesma fonte do contador geral; Renato aparece
  como "sem cota (coletivo)". Liga/desliga próprio (`configuracoes.fim_ano_cotas`,
  nasce desligado): admin vê sempre (prévia, com a comparação "Plano 10/11"
  por pessoa em /fim-de-ano), vendedor vê só a DELE no header (vendido, falta
  para 100k e 80k, por dia útil), a TV vê todas lado a lado numa linha própria
  abaixo do topo. Conferido na cópia local com matrículas simuladas nos valores
  do plano: soma e falta por pessoa batem; cancelada e canal ficam fora.
  **Saída de vendedor do plano (decisão do usuário, 2026-11-19, saída do
  Danilo — último dia 12/11/2026):** o coletivo NÃO muda (R$ 500/400 mil), as
  cotas de quem fica NÃO sobem, e a cota de quem saiu vira **lacuna coletiva
  sem dono**. Motivo do usuário: cota que ninguém alcança deixa de ser cota
  (a Agnes precisaria de R$ 6.424/dia contra ~R$ 1.316 que vem fazendo), e
  baixar o coletivo no meio do caminho ensina que a meta cede quando aperta.
  `cotas()` lista só quem tem faixa VIGENTE hoje (quem saiu vai para `fora`:
  o que vender conta para o coletivo, sem cota) e devolve `soma` (cotas da
  lista × coletivo, `lacunaCentavos`), mostrada no header do admin, na tabela
  de /fim-de-ano e na linha de cotas da TV — a diferença fica visível, nunca
  escondida. Diagnóstico antes da migração de saída:
  `scripts/diagnostico-saida-vendedor.js` (só leitura; faixa dividida em
  quatro blocos alfabéticos × inteira, órgãos novos, rotas já geradas, baixas
  depois da saída, cotas).
  **Migração 46 (2026-11-23) — saída do Danilo**, com o diagnóstico de
  produção (0 ligação no 2005 depois de 12/11, 0 baixa nas 22 rotas dele,
  sem matrícula, oportunidade, carteira nem usuário). Precedente da 30: nada
  do histórico é apagado e ele continua `ativo = 1`; flags 0 +
  `OCULTOS_TEMPORARIOS_TV`; fora de `CONSULTORES_ATUAIS` e
  `VENDEDORES_ORGAOS_NOVOS`; vigência do 2005 fecha em 12/11. A faixa dele
  fecha em 12/11 e vira QUATRO blocos alfabéticos contíguos por UF (limites do
  diagnóstico de produção, gravados na migração e conferidos contra o IBGE —
  bloco fora do lugar aborta), um para cada vendedor, de 24/11 a 15/12 (ou
  de amanhã, se a migração rodar no dia 24 ou depois): cada um passa a ter
  DUAS faixas por UF. Órgãos novos dele em rodízio entre os quatro; células do
  plano depois de 12/11 apagadas; campanha encerrada em 13/11; rotas dele
  sem baixa descartadas; rotas dos quatro sem baixa de 24/11 a 15/12
  descartadas e geradas de novo pelo boot. Junto: `/fim-de-ano` lê as faixas
  de HOJE no estoque e nos municípios (antes, as de 11/11) e lista todas as
  faixas com a vigência; o rascunho e o ajuste de célula recusam dia sem faixa
  vigente. Conferido numa cópia (plano publicado e rotas geradas antes):
  blocos ✓, nenhuma rota curta, 0 item fora da faixa, 0 telefone repetido no
  dia, 8–13 itens do bloco novo por vendedor em 24/11, rota com baixa mantida.
  Depois do deploy: `scripts/conferir-saida-vendedor.js --pessoa=Danilo
  --data=2026-11-24`.
- **Migração 37 — Danilo e troca de ramais COM vigência** (2026-11-10): Danilo
  de Souza Santana = "Danilo Santana" no wallet e no Omie. A partir de
  **11/11/2026** o Frederico vai do 2005 para o 2004 e o Danilo assume o 2005,
  só por `ramal_vigencias`: 2005 até 10/11 = Frederico, de 11/11 = Danilo;
  2004 até 21/09 = Douglas, 22/09–02/10 = Jhonnata, **03/10–10/11 sem dono**,
  de 11/11 = Frederico. Mudança de regra no importador do CDR
  (`pessoaDoRamal`): ramal que TEM vigência só tem dono pela vigência — data
  fora de todas fica sem dono, sem cair em `pessoas.ramal` (senão a lacuna do
  2004 iria ao Frederico numa reimportação). O log da migração mostra as
  ligações de cada um.

### 🚧 Marketing (2026-11-12, migração 39) — cobrar entrega e prazo
Duas pessoas: **Kesley Santos** (social media e design: planner de conteúdo) e
**Gustavo Bueno** (líder: ADS, e-mail, grupos de WhatsApp). O Gustavo é o mesmo
"Gustavo" da Gerencial: as vendas dele continuam lá, a atribuição comercial
não muda (ele entra só como usuário de marketing). Três fases, cada uma
aprovada antes da seguinte:
- ✅ **Fase 1 — papel marketing e e-mail marketing** (migração 39):
  - **Papel `marketing`** (`PAPEIS` em escopo.js): ALLOWLIST em `server.js`
    (`PAGINAS_MARKETING` = `/`, `/trocar-senha`, `/marketing`;
    `APIS_MARKETING` = `/api/marketing`, sessão, senha, logout). Todo o resto
    responde 403, então tela ou API nova do comercial nasce fechada para eles.
    `/api/marketing` e `/marketing` só para admin e marketing. Usuário de
    marketing não tem consultor ligado (`pessoa_id` NULL). Página inicial
    `/marketing`; `js/nav.js` mostra só Marketing e Senha (admin ganha o link
    📣 Marketing).
  - **Envios** (`marketing.js`, `marketing_envios`): 3 por turma futura
    (`unyflex = 0`, ainda na origem, data > hoje), "Divulgação inicial",
    "Intermediário" e "Últimas vagas". Antecedência = a regra do DIA EM QUE O
    ENVIO NASCE, gravada nele e nunca recalculada (decisão do usuário): 30/15/7
    até a véspera da virada, 60/30/15 desde ela (`marketing_email_virada`,
    padrão **01/01/2027** — ⚠ o usuário deixou "[PREENCHER]" e sugeriu essa data;
    editável pelo admin na tela). Prazo = data da turma − antecedência,
    derivado na leitura (turma adiada leva o prazo junto); fim de semana ou
    feriado → dia útil anterior. Gerados no boot, a cada 10 min e ao fim de
    cada sync; nunca apagados.
  - **Atraso** em dias corridos: enviar no dia do prazo = 0. Pendente vencido
    fica vermelho e continua cobrando até ser enviado ou a turma começar.
    **Retroativo** (decisão do usuário): prazo anterior à ativação
    (`marketing_ativado_em` = dia da migração). Fica na lista, à parte e
    tracejado, porque ainda precisa sair, mas fica fora do indicador: o
    atraso do Gustavo começa limpo. **Nasceu atrasado**: depois da ativação, a
    turma chegou ao sistema com o prazo vencido. Conta no indicador, mas o
    atraso conta a partir do dia em que o envio nasceu.
  - **Check** = carimbo do servidor (`enviado_em`, `enviado_por`) + trilha em
    `marketing_eventos` (enviado/desfeito). Dois cliques na tela. Desfazer: só
    admin. Turma que começou ou saiu da origem: sai das pendências e o envio
    sem check vira "não enviado" no histórico.
  - **Turmas**: `vista_em` (1º sync que viu a turma) e `fora_da_origem_em`
    (o sync marca a turma local que não veio no filtro `status = 'able'`;
    volta a NULL se ela reaparecer). Antes, uma turma cancelada na origem era
    indistinguível de uma ativa na cópia local.
  - **Sync diário automático da Unyflex** (decisão do usuário; só com
    `NODE_ENV=production` desde 2026-11-19 — ver "Agendadores só em produção"): depois das
    06:00 de Brasília, se não houver sync concluído hoje depois desse horário
    (tique de 10 min + boot +1 min). Usa o mesmo caminho do botão e grava a
    auditoria com o 1º admin ativo, porque `importacoes.usuario_id` é NOT
    NULL. Falha → nova tentativa em 1 h. Sem MYSQL_* no .env, não faz nada.
  - Medido no banco local (sync de 09/09) em 12/11: 15 turmas futuras, 45
    envios, **22 retroativos** e 23 no prazo. O número de produção sai de
    `scripts/diagnostico-emails-marketing.js` (depois de um sync).
  - **Medido em PRODUÇÃO** (12/11, depois do sync): 48 turmas futuras, 144
    envios, **28 retroativos** com 30/15/7 (seriam 41 com 60/30/15). Virada
    em **01/01/2027 confirmada pelo usuário**.
- 🚧 **Fase 2** (migração 40):
  - ✅ **Exclusão de turma do e-mail** (`marketing_turmas_excluidas`, só
    ADMIN): para produtos de assinatura recorrente, como Monitoramento
    ProLegis/ProGov (turmas 2364–2367, 12 envios em produção). O admin liga
    caso a caso em "Por turma (histórico)", com motivo. A turma sai das
    pendências e do indicador; os envios já gerados ficam no banco como
    "excluída". Turma excluída antes de gerar não ganha envios. Reincluir
    gera o que falta, com a regra do dia. A exclusão é só do admin porque
    tira a turma do indicador do Gustavo.
  - ✅ **ADS — 5 slots fixos** (`marketing_ads`): Licitação, Comunicação,
    Reforma Tributária, Finanças, Portal. Cada campanha tem turma (futura,
    da cópia da Unyflex), início, data do curso (vem da turma e é editável)
    e orçamento diário. Ativa = `encerrada_em NULL`, uma por setor (índice
    parcial). "Trocar curso" encerra a anterior HOJE com motivo "troca de
    curso". "Editar" ajusta a ativa sem trocar o curso (fica na trilha).
    "Encerrar" deixa o slot vazio. **Dois problemas diferentes, com avisos
    diferentes** (decisão do usuário, 2026-11-12: a cobrança é ter 5
    campanhas VIVAS, não 5 preenchidas): slot VAZIO (vermelho, "SLOT VAZIO")
    e slot com o curso JÁ OCORRIDO (laranja, "curso já ocorreu em dd/mm" e
    "a campanha ainda está no ar para um curso que já ocorreu"; turma
    cancelada na origem também em laranja). Nenhum dos dois conta no "N de 5
    campanhas vivas"; o topo mostra a quebra (N vazios · N com curso já
    ocorrido). Mostra o orçamento diário total dos slots com campanha. Admin
    e marketing editam.
  - ✅ **WhatsApp — check semanal** (`marketing_whatsapp`): um check por
    semana (segunda ISO), devido no 1º dia útil da semana (feriado na segunda
    → terça; Finados de 2026 caiu em 03/11). **Só a semana corrente pode ser
    marcada** (confirmado pelo usuário): semana que passou sem check fica
    "NÃO FEITO". Atraso = dias corridos do devido ao dia em que foi feito.
    Cobrança a partir de `marketing_whatsapp_desde` (dia da migração): a
    primeira semana cobrada é a primeira com dia devido ≥ essa data.
    Desfazer só admin. **Exceção do admin (migração 42, decisão do
    usuário):** numa semana passada "NÃO FEITO", o admin registra como feita
    (ele fez e esqueceu de marcar), informando a data em que foi feito
    (padrão = o dia devido; entre a segunda da semana e hoje). Essa data
    conta para o atraso; `registrado_em`/`registrado_por` guardam quem marcou
    e quando (`informado_admin = 1`), e a tela mostra os dois. No check
    normal, registrado = feito.
  - Trilha comum em `marketing_log` (ADS, WhatsApp, exclusões).
  - ✅ **Planner da Kesley** (migração 41, `planner.js` + `js/planner.js`,
    aba "Planner de conteúdo" em `/marketing`): migra o artifact "Funil de
    Conteúdo Unyflex" (HTML salvo em `dados/`, fora do git; o banco do
    artifact é de outra organização e NÃO é legível pelo Claude).
    - **Origem do plano**: as planilhas mensais (.xlsx, aba "Planner…" ou a
      1ª; cabeçalho com data e canal), importadas pelo ADMIN na própria aba.
      O exceljs falha nelas (comentários de célula: "reading 'comments'"),
      então a leitura é do XML com jszip, com entidades decodificadas. Chave
      do post = a MESMA do artifact (`AAAAMMDD-canal-curso`, slug ASCII), o
      que casou os 12 status de novembro (`dados/planner_status_migrados.json`,
      tirados da tela salva) — entram como "migrado", SEM carimbo.
    - **Decisões do usuário (2026-11-12)**: META 5 é de CONVERSAS por semana
      (não é cadência de posts; o ritmo é o próprio plano). Indicador da
      Kesley = % publicado no prazo + atraso médio sobre o planejado da
      semana. O atraso conta da data do post, que reimportar NUNCA muda; só o
      admin replaneja, com motivo (`planner_replanejamentos`). "Não vai
      sair" exige motivo e conta como não feito. Link obrigatório (http/https)
      ao publicar e no feito extra. Atraso de QUEM PUBLICA, lido do "Dono":
      Kesley 87 posts (inclui os 5 "Gustavo (design) · Kesley publica" —
      opção (a): atraso do design vai no motivo do fechamento de sexta) e
      Gustavo 3 (Status do WhatsApp, junto com o e-mail dele). Coluna
      "status" da planilha = "situação na planilha", só informativa.
    - **Turmas**: 0, 1 ou várias por post (`planner_post_turmas`) ou tipo
      explícito institucional | setor (com o setor) | livre. Automático: data
      de INÍCIO citada no texto ("24–27/11" → 24/11; "19–22/01/27"; mês bem
      antes do post = ano seguinte) + palavra em comum no nome (≥ 4 letras,
      sem palavras genéricas); toda data citada precisa casar, senão
      pendente. Manual (admin, "Turmas dos posts"): por TEXTO, vale para
      todos os posts com o texto e é reaplicado a cada importação
      (`planner_vinculos_texto`). A tela lista também os automáticos para
      conferir. Medido nas planilhas de 12/11 (v3_4 e v5), banco local:
      35 com turma, 29 com tipo, 26 pendentes (9 textos — turmas de jan/27
      ainda não sincronizadas, "Semana", "Ex-alunos…", e "Portal, LGPD e
      Ouvidoria · 01/12", que no banco local começa 16/11).
    - **Indicador** (`indicador()`): posts do responsável no período, sem
      retroativos (data < `marketing_planner_desde`) e sem os que saíram do
      plano. Devidos = data passada, ou hoje já resolvido (o de hoje pendente
      não reprova antes do fim do dia). Atraso médio = publicados (carimbo) +
      pendentes vencidos (dias até hoje); "não vai sair" fora da média.
    - **Reimportar**: atualiza os textos; post que sumiu da planilha só sai
      do plano (`fora_do_plano_em`) se ainda estava planejado e a data é
      FUTURA — vencido e pendente continua cobrando.
    - Tela: calendário mensal (formas por formato, cores por etapa, ponto de
      estado, vermelho = atrasado, feriados da tabela, anel de conversas ×
      meta por semana, filtros), janela do post (estado, link, métricas,
      carimbos, não vai sair, replanejar, histórico), rotina semanal com
      checks carimbados (texto do cronograma do Bruno), fechamento de sexta
      (motivo e próxima ação), padrão de captação + checklist, desempenho por
      formato ("poucos dados" < 5), turmas dos posts e importação (admin).
- ✅ **Fase 3 — TV do marketing** (2026-11-12, sem migração;
  `painelTvMarketing()` em marketing.js, `renderMarketing()` em js/tv.js).
  ⚠ **Interruptor nasce DESLIGADO** (`configuracoes.marketing_tv`, admin na
  barra "📺 Tela do marketing na TV" da `/marketing`; `GET/PUT
  /api/marketing/tv`): o usuário quer uma semana de uso real da Kesley e do
  Gustavo antes de pôr o desempenho deles na parede. Desligado, o payload
  público da TV não leva nada do marketing. **Prévia**: `/tv?token=…&fixo=
  marketing&previa=1` mostra a tela desligada só para ADMIN logado no mesmo
  navegador (o servidor confere a sessão; a sala nunca recebe).
  - Uma tela "MARKETING" na rotação, **depois de todas as telas do comercial
    (os parados incluídos) e antes do PATRIMÔNIO** desde 2026-11-18 (antes:
    depois do MÊS e antes dos parados) (cartão da meta a cada duas telas, `?fixo=marketing`, navegação manual), Kesley ×
    Gustavo lado a lado, nomes curtos.
  - **Retroativos FORA da TV** (decisão do usuário: "dívida do sistema não vai
    para a parede"): só entra o que venceu depois do início do controle; nada
    de nota sobre retroativos. Turma excluída do e-mail e post que saiu do
    plano também ficam fora. Post "publicado" migrado do artifact sem
    carimbo conta como retroativo (atraso desconhecido).
  - **Zero positivo**: quem não tem nada atrasado aparece com borda verde e
    placar "✓ TUDO EM DIA" (mesma lógica do "0 ✓" das rotas). Ficar em dia
    dá um brilho discreto (sem festa nem som).
  - Kesley: placar de posts atrasados (todos os vencidos agora, com o maior
    atraso), % no prazo NESTA SEMANA e atraso médio (`indicador()` do
    planner), N de M publicados, até 4 pendentes com o título curto e os dias
    ("+ N outro(s)"), conversas × meta. Gustavo: pendências (atrasados +
    slots não vivos), ADS "N de 5 campanhas vivas" com chips (vazio vermelho,
    curso já ocorrido laranja), e-mail (atrasados de agora em vermelho com o
    máximo; enviados × pendentes da semana), WhatsApp da semana, posts dele
    no Status do WhatsApp.
  - Payload público: nomes, números e títulos curtos — nunca link, motivo ou
    observação (conferido). Toda escrita bem-sucedida em `/api/marketing`
    emite SSE `config` (refetch silencioso) com a tela ligada.

### 🚧 Patrimônio (2026-11-18, migrações 43–45) — Fase 1 de 3
A Emanuelle (financeiro) passa a controlar os bens da Unyflex no jonIAs
(`patrimonio.js`, tela `/patrimonio`, **zero IA**). Fase 1 = só patrimônio;
**Fase 2 = estoque de consumo; Fase 3 = compras e checklist de salas — não
construídas**. Decisões do usuário (2026-11-18):
- **Renumeração total**: 218 itens, códigos 0001–0218 (4 dígitos, CHECK no
  banco) pelo caminho de colagem (4º, 5º, 6º, 7º, itens de mesa). Itens
  pessoais dos funcionários ficam FORA. Nada estava etiquetado — **nem os
  celulares** (confirmado pelo usuário em 18/11/2026): os números antigos
  0002–0018 da planilha "controle Patrimonial" não existem nos aparelhos,
  então não colidem com a série nova, e a renumeração 0001–0218 vale para
  eles também.
- **Pessoas**: tipo novo `administrativo` em `pessoas` (Emanuelle, Emily,
  Juliana, Marly, Caetano, Pablo; `entra_painel/tv/feedback = 0`, sem ramal
  nem wallet). É a primeira vez que gente fora das vendas entra em `pessoas`:
  o comercial lista só `tipo = 'consultor'` (ranking, meta, prêmio, rota, TV,
  feedback) e os TRÊS casamentos por nome (vendedor do Omie em
  `importacao.js`, wallet em `sincronizacao.js`, consultor da planilha em
  `prospeccao.js`) passaram a olhar só `tipo IN ('consultor','canal')` —
  sem isso, as 5 oportunidades com vendedor "Marly" iriam para a Marly
  administrativa (medido numa cópia). Conferido: retrato completo do
  comercial (métricas, TV, metas, saúde, Rota, fim de ano, carteiras, CDR,
  feedback, atribuições) IDÊNTICO byte a byte antes e depois da migração,
  com controle positivo (Emanuelle como consultor muda 9 blocos).
- **Responsável** = pessoa ATIVA do tipo consultor ou administrativo (canal
  nunca); só muda por TERMO assinado, nunca pela edição da tabela.
- **Papéis** (allowlist `ALLOWLIST` em `server.js`, como o marketing):
  `patrimonio` (Emanuelle: `/patrimonio`, `/meu-painel`, senha) e
  `colaborador` (só `/meu-painel` com os próprios itens, a via do próprio
  termo e a senha — criado já na Fase 1 porque o Caetano vai precisar dele na
  Fase 3). `/usuarios`: vendedor exige consultor; colaborador exige pessoa
  consultor/administrativo; admin/patrimonio, opcional; marketing, nenhuma.
  Usuário da Emanuelle é criado pela `/usuarios` (senha inicial nunca no log).
- **Modelo**: `locais(andar, nome, ordem, ativo, UNIQUE(andar, nome))` com 16
  de seed; `patrimonio_itens` (estado ATUAL; `codigo_antigo`, `origem`,
  `extras_json` com o "posto na planilha antiga", `importacao_id`);
  `patrimonio_movimentos` (histórico; `status_de/para`, `importacao_id`;
  **gatilhos recusam UPDATE e DELETE**); `patrimonio_termos` (`tipo` entrega
  | devolução, número `NNNN/AAAA` por `UNIQUE(ano, seq)`, assinatura PNG
  base64, `relacionado_id` no par da transferência; **gatilho: só o
  cancelamento muda, uma vez, com motivo**; nunca apagado);
  `patrimonio_termo_itens(aberto, fechado_por_termo, conservacao)` com
  **índice único parcial `(item_id) WHERE aberto = 1`** — o mesmo item em
  dois termos abertos é recusado pelo banco (conferido com INSERT direto e
  com duas entregas simultâneas). Toda mudança de pessoa, local ou status
  grava um movimento na mesma transação.
- **Fluxos**: Entregar (vários itens, uma pessoa, andar e sala, assinatura →
  1 termo, 1 movimento por item; item da carga com responsável e sem termo
  pode ser entregue à MESMA pessoa = regularização); Devolver (itens de uma
  pessoa, assinatura, volta ao estoque) ou **transferência com duas
  assinaturas** (devolução de quem entrega + entrega de quem recebe; 1
  movimento `transferencia` por item); cancelamento só admin, com motivo
  (itens voltam ao estado anterior, entrega fechada pela devolução é
  reaberta). Baixa exige motivo e item sem pessoa; só o admin desfaz.
- **Assinatura**: canvas 600×200 (pointer events, `touch-action: none` +
  `preventDefault` no touchmove; limpar; sem traço não envia). O servidor
  também recusa PNG em branco (descomprime o IDAT e procura pixel). Medido no
  celular (Chrome headless 390×844 com toque): **~16 KB por termo** →
  ~300 termos/ano ≈ 5 MB/ano no banco, até ~50 MB/ano nos backups (7 + 4).
- **Termo impresso** (`htmlVia`, HTML com `@media print`, sem dependência de
  PDF): cabeçalho Unyflex, número, nome, **CPF em branco** (CPF não é
  guardado), local, data e hora, itens com código, nome, marca, série e
  **conservação gravada NO TERMO no ato da assinatura** (migração 45; editar
  o item depois não muda o termo), assinatura, quem coletou, rodapé jonIAs.
  **Textos aprovados pelo usuário em 18/11/2026 — não alterar sem nova
  aprovação**; sem cláusula de ressarcimento, desconto em folha ou multa
  (desconto por dano é regra do contrato de trabalho; o termo prova a
  guarda).
- **Conservação OBRIGATÓRIA, avaliada no ato, na entrega E na devolução**
  (decisão do usuário, 18/11/2026; `conservacoes: {itemId: estado}` no corpo,
  faltando qualquer item → 400 citando os códigos; a avaliação passa a ser a
  conservação do item). Na entrega, a tela traz a do item preenchida, para
  conferir; na **devolução, sempre em branco — nunca herdada da entrega**: é
  o que mostra se o item voltou pior. Na transferência, quem recebe recebe no
  estado avaliado na devolução. Na via da devolução, quando muda em relação à
  entrega que ela fechou: **"saiu BOM, voltou REGULAR"** (`celulaConservacao`;
  se a devolução for cancelada, compara com a última entrega válida
  anterior). Só termo anterior à regra sai com "—". Na carga real, 145 dos
  211 itens vieram sem conservação (todos do "Estoque físico"; os 66 do
  checklist de salas têm "bom"): são avaliados na primeira entrega.
  **Decisão do usuário (18/11/2026), não reabrir: cancelar um termo devolve
  pessoa, local e status, mas NÃO reverte a conservação do item.** A
  avaliação é uma observação real do item; o cancelamento é administrativo.
  A conservação gravada no termo cancelado também continua lá.
- **Importação** (admin e patrimonio; XML via jszip; colunas por nome, rótulo
  com 2ª linha aceito): chave = CÓDIGO NOVO; STATUS = CONSUMO ignorado e
  listado (Fase 2); responsável/sala que não casam = ressalva (nunca cria
  pessoa nem local); status fora da lista = ressalva, padrão em uso (com
  responsável) ou em estoque; conservação fora de bom/regular/ruim = ressalva
  e em branco; coluna com "senha" no nome é descartada e observação com
  "senha" não entra (**senha nunca vai ao banco**). Carga = movimento
  `ajuste` "carga inicial", sem termo. Reimportar atualiza o descritivo
  sempre e pessoa/local/status só em item nunca trabalhado no sistema (o
  resto vira "mantidos").
- **Teste 4 com a planilha real** (`inventario-patrimonio-para-etiquetar.xlsx`,
  numa cópia): 218 lidas, 211 importadas, 7 ignoradas (cabos 0067–0073,
  CONSUMO), 0 duplicadas, reimportar = 0 novos e 211 idênticos; 102 sem
  local; responsável vazio nas 218 (atribuição pelo termo, no jonIAs).
  Locais sem item NÃO são erro de importação: a carga é parcial de propósito e o
  inventário real sai da conferência física da Emanuelle (na aba Gerencial
  aparecem em ÂMBAR como "sem item — conferir", nunca em vermelho); a planilha antiga
  "controle Patrimonial" (ex-funcionários, aba Celulares com senhas) é só
  lista de conferência, nunca fonte de carga.
- **Celulares (11 linhas na planilha: 0118, 0127, 0137, 0146, 0157,
  0167, 0175, 0185, 0193, 0201, 0212)**: entram na importação como as
  demais (decisão do usuário, 18/11/2026: não têm etiqueta física; já estão
  nos 211 do teste 4). Modelo e número da linha vão em campo
  próprio/observação; **senha nunca** — a aba Celulares da planilha antiga
  continua fora.
- **Pessoa administrativa pela /usuarios (2026-11-28, sem migração; decisões do
  usuário)**: entradas e saídas do administrativo viravam migração e deploy
  (quatro entradas e três saídas depois da 44). Seção "Pessoas administrativas"
  na /usuarios, só admin: cadastrar (nome), corrigir o nome (salva ao sair do
  campo) e desativar/reativar. **Consultor continua entrando só por migração**
  (ramal, carteira, cota, faixa): a rota fixa o tipo e não lê outro campo, e o
  PATCH não acha consultor nem canal. Nome repetido em `pessoas` é recusado
  (homônimo real se resolve com sobrenome). Desativar é recusado com item de
  patrimônio no nome ou com usuário ativo, e o bloqueio vira lista de trabalho:
  itens com código e nome e o botão que abre `/patrimonio#devolver=<id>` (aba
  Itens filtrada, itens selecionados, devolução aberta; `#pessoa=<id>` só
  filtra). Inativa some dos seletores de NOVO responsável (`responsaveis()`),
  mas o filtro de consulta da aba Itens é montado pelos donos dos itens, ativos
  ou não ("Nome (inativa)"), e a devolução de item de pessoa inativa funciona.
  Corrigir o nome muda o nome da pessoa nas vias antigas (a via faz JOIN com
  `pessoas`); o nome de quem assinou (`assinante_nome`) fica como foi. Conferido
  numa cópia: retrato do comercial (14 blocos) idêntico antes × depois de quatro
  cadastros, com controle positivo (a mesma pessoa como consultor muda métricas,
  metas, painel da Rota, TV e feedback).
- **Cadastro avulso de item (2026-11-28, sem migração)**: botão "+ Novo item"
  na aba Itens (admin e patrimonio), para o que a conferência física acha fora
  da planilha (geladeira, fogão, projetor, ar-condicionado; nove locais
  zerados). Código = maior existente + 1, a partir de **0219**, 4 dígitos,
  nunca reaproveitado. A tela mostra a PRÉVIA em destaque, mas o definitivo
  sai na transação do INSERT; se diferir (duas pessoas cadastrando juntas, já
  são três com papel patrimonio), o cartão de confirmação fica vermelho com
  "escreva 0220, não 0219". Nasce sem responsável (dono só por termo),
  `origem = 'cadastro manual'`, movimento `ajuste` "cadastro manual". Nome,
  local e conservação obrigatórios; status em uso (padrão), em estoque ou em
  reparo; série já cadastrada pede confirmação. "Salvar e cadastrar outro"
  mantém andar, sala e status e limpa o resto (a conservação também: cada item
  é avaliado). Janela em tela cheia no celular. **Importação nunca reescreve
  item de cadastro manual**: linha da planilha com o código dele vai para
  `ignoradas` ("código já usado por cadastro manual"). Planilha com código
  acima dos manuais (ex.: 0300) empurra a série (o próximo vira 0301) e deixa
  buraco: é o preço de nunca reaproveitar.
- **Status "uso comum" (migração 47, 2026-11-28, decisão do usuário)**: item
  da sala, de todos (geladeira, fogão, ar-condicionado, TV, projetor), que
  nunca terá dono. **Completo com local + conservação**, sem responsável nem
  termo; "sem local" vale para em uso, uso comum e em estoque. A migração
  recria `patrimonio_itens` (SQLite não altera CHECK; `desligarFk`, ids e
  contador preservados, aborta se total/contagem por status/contador
  mudarem) com `uso_comum` no CHECK e mais um CHECK: uso comum nunca tem
  pessoa. **Nenhum item muda de status na migração**: os da planilha seguem
  como estão e a equipe corrige pela tela. Entradas: cadastro avulso (status
  "uso comum"), menu do item "🏠 Marcar como uso comum" e o botão "🏠 Uso
  comum" na seleção (aba Itens e roteiro da Gerencial — "selecionar a sala"
  no "descobrir quem usa" + uso comum marca a sala inteira). `POST
  /api/patrimonio/uso-comum {itemIds, localId, conservacoes}`: só item SEM
  pessoa e sem termo aberto, em uso ou em estoque (com pessoa → 409, devolver
  antes; reparo/baixado → 409); todos vão para a sala informada, conservação
  de cada um avaliada no ato (obrigatória); movimento `ajuste`. Sair: menu
  "📦 Tirar de uso comum" → em estoque, na mesma sala (`acao:
  sair_uso_comum`). Reparo de item de uso comum volta como uso comum (o
  retorno lê o `status_de` do último `reparo_saida`). Entregar item de uso
  comum a alguém o torna em uso, com termo. Gerencial: contagem "uso comum" e
  coluna por sala; TV e PAINEL GERAL usam a mesma conta (`contarInventario`),
  só números. Conferido numa cópia com a carga real migrada da 46 (212 itens
  idênticos byte a byte, contador, movimentos e termos abertos iguais,
  `foreign_key_check` vazio).
- Deploy: a produção está na 42, então sobem 43, 44 e 45 juntas. Backup e
  `conferir` antes (DEPLOY.md); o log tem de mostrar as três linhas de
  migração e a 43 com "antes N, depois N" de `importacoes` iguais.

### 🚧 Patrimônio — aba Gerencial e tela PATRIMÔNIO na TV (2026-11-18, sem migração)
Decisões do usuário (2026-11-18), em `patrimonio.js` (`gerencial`,
`contarInventario`, `roteiroDeColeta`, `htmlRoteiro`, `painelTvPatrimonio`):
- **Regra de "completo" por status** (base da barra, dos buracos e da TV):
  em uso = responsável + local + conservação + termo de entrega aberto; em
  estoque = local + conservação; em reparo = conservação; baixado fica FORA
  da conta. Buracos com a mesma regra: sem responsável e sem assinatura =
  itens em uso; sem local = em uso ou em estoque; sem conservação = qualquer
  não baixado. Percentual arredondado PARA BAIXO: 100% só com todos.
  Carga real no primeiro dia: 168 sem responsável, 102 sem local, 145 sem
  conservação, 168 sem assinatura, **0%**.
- **Aba Gerencial** em `/patrimonio` (admin e patrimonio; `GET
  /api/patrimonio/gerencial?mes=`): totais por status; os quatro buracos
  (clicar abre a aba Itens filtrada); a barra do inventário completo;
  **roteiro de coleta** (itens em uso sem termo) em duas partes — "Colher a
  assinatura — por pessoa" (com responsável, aberto, botão "Colher
  assinatura" que abre a entrega já com a pessoa: regularização) e
  **"Descobrir quem usa — por andar e sala"** (sem responsável, grupos
  fechados com "selecionar a sala"; no primeiro dia é o único ponto de
  partida, 168 itens); itens por andar e sala (local ativo sem item em
  âmbar); itens por responsável; em reparo há mais de 15 dias (desde o
  último `reparo_saida`); termos do mês com ‹ › (emitidos, entregas,
  devoluções, transferências = par contado uma vez, cancelados pela data do
  cancelamento). **Roteiro impresso**: `/patrimonio/roteiro` (HTML com
  `@media print`, ☐ por item, linha em branco "quem usa", rodapé jonIAs).
- **Tela PATRIMÔNIO na TV**: três números gigantes (sem responsável, sem
  local, sem assinatura) + barra "INVENTÁRIO COMPLETO N%". **Payload público
  só com números** — nenhum nome, código, sala ou descrição (testado contra
  todas as pessoas e salas); contagem por pessoa só na aba Gerencial.
  `entra_tv` não se aplica (a tela não mostra pessoas). Interruptor
  `configuracoes.patrimonio_tv`, **nasce desligado**, só o ADMIN liga na aba
  Gerencial (`GET/PUT /api/patrimonio/tv`; a Emanuelle vê o estado);
  prévia `?fixo=patrimonio&previa=1` só para admin logado. **Verde e saída
  da rotação só com a barra em 100%** (decisão do usuário: "INVENTÁRIO
  COMPLETO" ao lado de 93% seria mentira); com `?fixo=patrimonio` continua
  aparecendo, em verde. Toda escrita bem-sucedida em `/api/patrimonio` emite
  SSE `config` com a tela ligada.
- **Rotação única, agrupada por área**: o `?fixo=` só trava numa tela; sem
  ele, entra tudo o que tem dado e está ligado — STATUS → RANKING → SEMANA →
  RECEITA → MÊS → PARADOS 3–9 → PARADOS 10+ → MARKETING → PATRIMÔNIO, com o
  cartão da meta **a cada duas telas** (antes, depois de cada tela).
  Ciclo com tudo ligado: 9 telas × 20 s + 5 cartões × 12 s = **240 s (4,0
  min)**; antes da mudança seriam 288 s (4,8 min).

### ✅ TV — PAINEL GERAL (2026-11-19, sem migração)
Decisões do usuário (2026-11-19). Uma tela com as três áreas lado a lado,
COMERCIAL | MARKETING | PATRIMÔNIO (`renderGeral` em js/tv.js), **a primeira
da rotação**; as telas detalhadas continuam iguais. Por coluna: nome da área,
o que o número é, UM número grande (auto-ajustado à largura) e no máximo duas
linhas de apoio. Não leva dado novo: usa o que o payload já traz.
- **Comercial**: quanto falta para a meta da semana da equipe (batida =
  "+R$ X" em verde; sem meta = vendido na semana); **"Maior venda da
  semana"** = maior receita de matrículas da semana entre quem está no
  painel, SEM olhar elegibilidade — **nunca "líder", "prêmio" ou "1º
  lugar"**: a tela RANKING pode dizer "ainda não elegível" para a mesma
  pessoa, e as duas não podem se contradizer no telão; empate mostra todos;
  e "Rota 100% hoje: N de M".
- **Marketing**: pendências da Kesley (posts atrasados) + do Gustavo
  (`pendenciasGustavo`, o mesmo critério da tela MARKETING); "✓ EM DIA" em
  verde com zero.
- **Patrimônio**: % do inventário + itens sem responsável, **sem nome de
  pessoa**; em 100% a coluna CONTINUA, em verde (a tela PATRIMÔNIO é que sai
  da rotação).
- Interruptor próprio `configuracoes.painel_geral_tv`, **nasce desligado**,
  só o admin liga no cartão "📺 Painel geral na TV" da /central (`PUT
  /api/config/tv {painelGeral}`, corpo parcial; emite SSE `config`). Área
  desligada não aparece na coluna dela; **com marketing e patrimônio os dois
  desligados o painel sai da rotação** (só sobraria o comercial, que já tem
  as telas dele). Prévia `?fixo=geral&previa=1` só para admin logado.
- **`?fixo=` de tela fora da rotação ou inexistente mostra um aviso**
  ("TELA X FORA DA ROTAÇÃO" + o motivo, ou a lista de telas válidas) em vez
  de cair em silêncio na rotação inteira — foi assim que um
  `?fixo=marketing` esquecido na TV da sala pareceu, por uma semana, "o
  marketing substituiu o comercial" (`aplicarVisoes` sempre foi aditivo:
  ligar uma área acrescenta uma tela, conferido contando o ciclo).

### ✅ Imersão Executiva e Agenda do 1º trimestre na Rota (2026-11-30, migração 48)
Mudança no plano de fim de ano, decidida pelo usuário em 30/11. Produto novo: a
Imersão Executiva Unyflex (in company, 100% online, 22 h, R$ 14.990 para até 10
participantes, 1 CNPJ por turma). De **02/12 a 15/12**, a rota passa a ter **50
obrigatórias**, em dois blocos de 25, e os dois contam para o "rota 100%" e para
o prêmio. A Rota Extra sai. Os órgãos novos continuam como bloco opcional a
favor, até 20 por dia, oferecendo a Imersão; não entram no bloco 1. As faixas
alfabéticas valem nos dois blocos. Medição: `scripts/diagnostico-imersao.js`
(só leitura).
- **Bloco 1 — Imersão Executiva (prefeituras)**, na ordem do playbook. ⚠ **O 1º
  degrau do playbook, FINANÇAS PM, NÃO tem lista na base**: não há aba com esse
  nome nem no PR nem em SC (confirmado em produção em 30/11/2026). O bloco começa
  em TESOURARIA PM e segue com CONTABILIDADE PM, TRIBUTAÇÃO/PM TRIBUTAÇÃO,
  Controle interno/CONTROLE INTERNO PM, Gabinete PM/GABINETE PM e ASSESSOR PM.
  Quem cuida da Finanças tem de ser pedido na ligação. Uma aba de Finanças
  importada depois só entra no bloco se for posta no tipo.
- **Bloco 2 — Agenda do 1º trimestre (câmaras)**: as 24 abas CM, com Legislativo,
  Assessor e Servidores primeiro. É um tipo NOVO: o #7 não é renomeado. O número
  que aparece em aba de prefeitura fica BLOQUEADO no bloco 2, porque é o número da
  prefeitura lançado na planilha da câmara. Câmara sem número próprio fica fora da
  rota (188 em 694 na base local, 186 delas de SC). É problema de base, não
  pendência do jonIAs: a lista sai com `--camaras-csv`.
- **Bloco esgotado**: os 25 completam com Licitações com IA e Turmas 2027, nos dois
  blocos. Nunca há segunda passada no mesmo número.
- **Janela de 15 dias por TELEFONE, entre tipos, nos dois blocos** (decisão do
  usuário): o número ligado nos últimos 15 dias corridos, por qualquer tipo, não
  entra. Contam três fontes: item de rota com baixa, item de rota de hoje em
  diante (lista pronta conta como ligada) e saída no CDR. É a função
  `telefonesNaJanela` em `rota.js`. A regra antiga era só por contato, e com ela o
  número ligado em 27/11 voltava em 01/12. Com 30 dias, o bloco 1 durava só 2 a 4
  dias em produção. No complemento (Licitações com IA e Turmas 2027), a janela é
  de **7 dias** (`janelaComplementoDias`, decisão do usuário em 30/11). Essas abas
  usam quase sempre o número geral da prefeitura que o bloco 1 acabou de ligar.
  Com 15 dias também no complemento, a cópia local ficou com rotas de 52 itens em
  11/12 e vazias em 15/12; com 7 dias, todas as rotas de 01/12 a 15/12 saíram
  com 50.
- **Implementação** (migração 48): os tipos "Imersão Executiva" (12 abas) e
  "Agenda 1º trimestre" (todas as abas CM), os dois com cota 25. A configuração
  `configuracoes.fim_ano_blocos` traz `desde`, `ate`, `blocos [{nome, tipoId,
  cota, publico, semPrefeitura}]`, `complemento [tipos]`, `janelaDias` e
  `ofertaOrgaos`, e é lida por `fimdeano.blocosEm(data)`, que só vale com o plano
  publicado. Na geração, `participantes` dá ao vendedor com faixa vigente uma
  campanha com `blocos`, e `gerarRotas` cria um estado por bloco, cada um com a
  sua cota e a sua fila (tipo do bloco seguido do complemento), e grava UMA rota
  por pessoa: bloco 1 nas posições 1–25, bloco 2 depois, `cota` 50 e
  `rotas.extra = 0`. A herança e o encaixe das extras pulam essas rotas, e os
  órgãos novos vão uma vez só, com a oferta "Imersão Executiva". A migração
  descarta as rotas de 01/12 a 15/12 sem baixa, que o boot gera de novo, e não
  toca nas células do plano, que ficam no banco e não são lidas no período.
- **`/fim-de-ano` no período dos blocos (2026-12-01, sem migração)**: o
  payload do plano traz `blocos` (datas, nomes, cotas, público). No período,
  a grade do admin mostra "2 × 25" sem seletor, e o cartão do dia do vendedor
  mostra os dois blocos no lugar do curso antigo. O progresso não mostra a
  Extra quando a rota não tem. `PUT /api/fim-de-ano/plano` numa data do
  período → 400 (antes, a célula mudava e refazia a rota à toa).

### ✅ Agenda 2027 na Rota (2026-12-07, migração 50)
Decisões do usuário (07/12): os dois blocos da Imersão (migração 48) acabam em
**07/12** (`fim_ano_blocos.ate`), sem esperar 15/12. De **08/12 a 17/12** só
**Eduardo e Agnes** têm rota: campanha "Agenda 2027", **50 por dia**, tipo
NOVO "Agenda 2027" com **todas as abas da base menos a "Planilha de
Oportunidades" do PR** (o log da migração diz quantos telefones livres ela
teria), cada um na **própria faixa** (depois de 15/12, a do último dia do
plano). **Só entra telefone SEM ligação de saída no CDR de 07/11 a 07/12**,
qualquer ramal (`bloqueiosAgenda` em rota.js: janela fixa + números da rota
de 07/12 + o que já entrou em rota da agenda, em qualquer data; nenhum outro
bloqueio, nada por contato). **Rota curta é aceita** (vai até onde o estoque
der). Sem Rota Extra, sem órgãos novos, sem herança/encaixe. Bianca e
Frederico **sem rota** (faixa e cota de fim de ano continuam; no prêmio, "sem
rota" segue neutro). Config em `configuracoes.agenda_2027` (`fimDeAno.agendaEm`,
`datasDaAgenda` — gerada de uma vez pelo `garantirRotas`); `participantes(data)`
devolve só os vendedores da lista. A migração descarta as rotas de 08/12 a
17/12 sem baixa (o boot gera as da agenda); a de 07/12 fica. Tela: na rota da
agenda a coluna "Setor da fila" vira **SETOR**, com o setor (aba) do contato em
destaque, e o texto fixo explica a regra; `/fim-de-ano` mostra "Agenda 2027 ·
50" ou "sem rota" nas células do período e recusa ajuste de célula (400). A
venda da Imersão vira matrícula na Unyflex (contador e cotas normais).
Conferido numa cópia com saídas falsas no CDR (206 números da faixa dos dois
na janela): 8 dias × 2 rotas de 50, nenhum número da janela, nenhum da rota de
07/12, nenhum repetido no período, nenhum fora da faixa, nenhuma linha da
Planilha de Oportunidades, Bianca/Frederico/Renato sem rota.

### ✅ Caderno do dia na Rota (2026-12-01, migração 49; fase 2 em 2026-12-07)
Origem: o Frederico pegou 3 contatos numa ligação e não tinha onde registrar;
o playbook da Imersão pede anotar decisores e quem respondeu melhor. **Zero
IA; não toca a geração da Rota.** Decisões do usuário (2026-12-01):
- **Por vendedor + DATA** (a data da rota aberta), não por rota: rota refeita
  apagaria o caderno. Lista de anotações (a mais nova em cima), texto livre,
  salva sozinho ~0,8 s depois de parar de digitar (falha avisa, o texto fica,
  tenta de novo; aviso ao sair com pendência). Cada anotação pode levar o item
  selecionado: `rota_item_id` (SET NULL se a rota for refeita) + `contato_id`
  + CÓPIA do contexto (rótulo, órgão, setor, município, regional) — o contexto
  sobrevive à rota refeita. Painel ao lado da tabela na aba Rota, recolhível
  (lembrado no navegador); teclas A (anotação) e C (contato novo).
- **Depois do dia: só histórico, sem pendência.** A anotação ligada a um
  contato (ou que o criou) aparece na GAVETA desse contato (seção 📒 Caderno,
  Trabalho e Rota), para qualquer vendedor que veja o contato, com o nome do
  autor (como o histórico já mostra) — quem ligar em janeiro lê o que foi
  anotado em dezembro. Admin só lê o caderno.
- **Contato novo** (`caderno.criarContato` → `prospeccao.criarContato` com
  `opcoes`): UF, município e órgão do item; nome, cargo, telefone, e-mail e
  setor (lista das abas existentes, padrão = a do item: aba nova nunca entra em
  tipo de rota). **Consultor VAZIO** (com consultor, em janeiro um vendedor de
  fora da regional tiraria o contato de todas as rotas); autor no histórico de
  criação ("criado por X pelo caderno da rota de dd/mm, a partir do item N:
  Prefeitura de Y — SETOR"). **"Já falei com ele agora" vem DESMARCADO**: os
  indicados ainda não foram abordados, e marcado os seguraria 30 dias fora da
  rota. "Salvar e outro" mantém o setor. Duplicado = mesmo e-mail ou mesmo nome
  no mesmo município e setor (o telefone não: é quase sempre o geral da
  prefeitura) → aviso, "criar assim mesmo". Como todo contato manual, marca
  `editado_em` (a aba passa a ser recusada na reimportação, salvo admin).
- **O contato novo só pode cair na rota obrigatória depois das rotas já
  geradas** (01–15/12 estão todas geradas; não se mexe na geração da migração
  48): a tela diz isso e diz que ele já aparece na aba Trabalho para ligar por
  conta própria.
- Celular: só o caderno (vai para baixo da tabela) e o cadastro (tela cheia,
  uma coluna) foram ajustados; a tabela da Rota fica como está.
- Conferido numa cópia com o plano publicado (02/12): corte por vendedor (404),
  admin só lê (403 e tela só leitura), item de outro dia recusado, 3 contatos de
  uma anotação, duplicado avisado, setor inventado recusado, anotação mantida
  depois de apagar a rota, apagar some da gaveta; no Chrome: anotar, salvar
  sozinho, contato novo pela anotação, gaveta, aba Trabalho e 390 px.
- **Tela estreita** (< 1700 px): a gaveta abrindo na Rota recolhe o caderno
  sozinha, sem gravar preferência; fechando a gaveta, ele volta. Reabriu o
  caderno com a gaveta aberta (botão ou tecla A)? Vale a escolha dele até sair
  da página — não recolhe mais sozinho (decisão do usuário: ele está no
  telefone, não pode brigar com painel).
- **Texto fixo da Rota do dia** (`textoDicaRota` em js/rota.js; `rota.blocos`
  no payload, só exibição): nos dias de dois blocos explica 1–25 Imersão
  Executiva e 26–50 Agenda 1º trimestre, que as 50 contam para meta e prêmio,
  que não há Rota Extra, o complemento e que os órgãos novos são a favor; nos
  outros dias, a regra de sempre com a cota da rota. Antes dizia "as 45 do seu
  setor; a Extra só a favor" também nos dias de blocos.
- **Fase 2 — "Cadernos da semana"** (2026-12-07, sem migração): bloco 📒
  no painel da Rota do admin, só leitura (`cadernosDaSemana` em caderno.js,
  `GET /api/rota/cadernos?semana=` — prefixo em `PREFIXOS_SO_ADMIN`, vendedor
  403). Semana de segunda a domingo (‹ › e "esta semana"; sábado/domingo só
  aparecem com anotação). Grade vendedor × dia com anotações e contatos
  criados (quem tem rota na semana aparece mesmo com zero; clicar filtra),
  filtros por vendedor, dia, bloco e "só com contato criado", busca sem acento
  no texto, órgão, município, setor e contatos criados. Anotação em branco sem
  contato criado fica de fora. **Bloco** derivado do rótulo copiado do item
  (só exibição): N = Órgãos novos, E = Rota Extra, posição ≤ cota do bloco 1
  = 1º bloco, senão 2º (`fimdeano.blocosEm(data)`), fora do período = "Rota",
  sem item = "sem item". "abrir a rota" abre a rota e o caderno do vendedor
  naquele dia.

### Etapa 4 — Ideias futuras (a priorizar)
- Multiusuário completo (cadastro/gestão de usuários — a base já existe na Etapa 0)
- Glossário automático de termos-chave
- Compartilhamento de resumo por link público somente leitura
- Seleção de idioma / tamanho de bloco pela interface
- Streaming do resumo para aulas longas
