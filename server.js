"use strict";

require("dotenv").config();

const path = require("path");
const crypto = require("crypto");
const express = require("express");
const session = require("express-session");
const SqliteStore = require("better-sqlite3-session-store")(session);
const Anthropic = require("@anthropic-ai/sdk");

const db = require("./db.js");
const {
  verificarSenha,
  verificarSenhaFantasma,
  semearAdmin,
  chavesDeLogin,
  bloqueioAtivo,
  registrarFalha,
  limparFalhas,
} = require("./auth.js");
const { gerarPdf, gerarDocx, nomeDeArquivo } = require("./exportacao.js");
const { importarCdr, importarOportunidadesOmie } = require("./importacao.js");
const { sincronizarMysql, credenciaisMysql } = require("./sincronizacao.js");
const {
  calcularMetricas, diasUteis, saudeDosDados, dadosTvCompleto,
  resumoMetas, gravarMetas, INDICADORES, INDICADORES_RECEITA, configBool,
  metricasDaPessoa, resumoMetasDaPessoa, leadsSemTicket,
} = require("./metricas.js");
const { prepararFatosFeedback, gerarFeedbackMarkdown } = require("./feedback.js");
const territorio = require("./territorio.js");
const prospeccao = require("./prospeccao.js");
const cruzamento = require("./cruzamento.js");
const rota = require("./rota.js");
const caderno = require("./caderno.js");
const fimDeAno = require("./fimdeano.js"); // ROTA FINALIZAÇÃO DE ANO (migração 36)
const marketing = require("./marketing.js"); // MARKETING (migração 39)
const planner = require("./planner.js"); // planner de conteúdo (migração 41)
const patrimonio = require("./patrimonio.js"); // PATRIMÔNIO (migrações 43–44)
const feriados = require("./feriados.js");
const backup = require("./backup.js");
const { PAPEIS, escopoDe, exigirAdmin, exigirSenhaTrocada, paginaInicialDe } = require("./escopo.js");
const { hashSenha, gerarSenhaInicial, validarSenhaNova } = require("./auth.js");

const app = express();
const PORT = process.env.PORT || 8000;
const MODELO = "claude-haiku-4-5";

app.use(express.json({ limit: "2mb" }));

if (!process.env.ANTHROPIC_API_KEY) {
  console.warn(
    "\n⚠  ANTHROPIC_API_KEY não encontrada. Copie .env.example para .env e adicione sua chave.\n"
  );
}
if (!process.env.SESSION_SECRET) {
  console.error(
    "✖  SESSION_SECRET é obrigatório no .env — o servidor não sobe sem ele.\n" +
      "   Gere um valor aleatório com:\n" +
      "   node -e \"console.log(require('crypto').randomBytes(48).toString('hex'))\"\n"
  );
  process.exit(1);
}

// Atrás de proxy reverso (nginx/caddy): respeita X-Forwarded-* para req.ip
// e para o cookie `secure` funcionar.
app.set("trust proxy", 1);

app.use(
  session({
    // Sessões persistidas no mesmo SQLite (tabela sessions): sobrevivem a
    // restart e substituem o MemoryStore, que não serve para produção.
    store: new SqliteStore({
      client: db,
      expired: { clear: true, intervalMs: 15 * 60 * 1000 },
    }),
    secret: process.env.SESSION_SECRET,
    resave: false,
    saveUninitialized: false,
    cookie: {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      maxAge: 1000 * 60 * 60 * 12, // 12 horas
    },
  })
);

const anthropic = new Anthropic(); // lê ANTHROPIC_API_KEY do ambiente

// ---------- Arquivos estáticos (somente css/js — páginas passam pelo login) ----------
app.use("/css", express.static(path.join(__dirname, "css")));
app.use("/js", express.static(path.join(__dirname, "js")));

// ---------- Autenticação ----------

// Carrega o usuário da sessão; sessão órfã (usuário removido/inativo) não vale.
function usuarioDaSessao(req) {
  if (!req.session.usuarioId) return null;
  return (
    db
      .prepare("SELECT id, login, nome, papel, pessoa_id, senha_temporaria FROM usuarios WHERE id = ? AND ativo = 1")
      .get(req.session.usuarioId) || null
  );
}

// Papel marketing (migração 39): ALLOWLIST — só a área de marketing, a troca
// de senha e a sessão. Mais seguro que auditar cada rota: tela ou API nova do
// comercial nasce fechada para o marketing.
// Papéis patrimonio e colaborador (migração 44): o mesmo princípio. A via do
// termo (/patrimonio/termos/:id/via) passa pela allowlist, mas a própria rota
// confere se o termo é da pessoa da sessão (404 caso contrário).
const COMUNS_API = ["/api/sessao", "/api/senha", "/api/logout"];
const ALLOWLIST = {
  marketing: { paginas: ["/", "/trocar-senha", "/marketing"], prefixos: [], apis: ["/api/marketing", ...COMUNS_API] },
  patrimonio: { paginas: ["/", "/trocar-senha", "/patrimonio", "/patrimonio/roteiro", "/meu-painel"], prefixos: ["/patrimonio/termos/"], apis: ["/api/patrimonio", ...COMUNS_API] },
  colaborador: { paginas: ["/", "/trocar-senha", "/meu-painel"], prefixos: ["/patrimonio/termos/"], apis: ["/api/patrimonio/meus", ...COMUNS_API] },
};
const caminhoDe = (req) => req.originalUrl.split("?")[0].replace(/\/+$/, "") || "/";
const paginaLiberada = (papel, caminho) => {
  const a = ALLOWLIST[papel];
  return !a || a.paginas.includes(caminho) || a.prefixos.some((p) => caminho.startsWith(p));
};

function exigirLoginPagina(req, res, next) {
  const usuario = usuarioDaSessao(req);
  if (usuario) {
    req.usuario = usuario;
    if (!paginaLiberada(usuario.papel, caminhoDe(req))) return res.status(403).send(paginaProibidaMarketing());
    return next();
  }
  req.session.destroy(() => res.redirect("/login"));
}

function exigirLoginApi(req, res, next) {
  const usuario = usuarioDaSessao(req);
  if (usuario) {
    req.usuario = usuario;
    return next();
  }
  req.session.destroy(() =>
    res.status(401).json({ error: "Não autenticado. Faça login novamente." })
  );
}

app.get("/login", (req, res) => {
  const u = usuarioDaSessao(req);
  if (u) return res.redirect(u.senha_temporaria ? "/trocar-senha" : paginaInicialDe(u));
  res.sendFile(path.join(__dirname, "login.html"));
});

app.post("/api/login", async (req, res) => {
  const usuario = String(req.body?.usuario || "").trim();
  const senha = String(req.body?.senha || "");

  const chaves = chavesDeLogin(req.ip, usuario);
  if (bloqueioAtivo(chaves)) {
    return res.status(429).json({ error: "Muitas tentativas. Aguarde alguns minutos." });
  }

  const conta = usuario
    ? db.prepare("SELECT * FROM usuarios WHERE login = ?").get(usuario)
    : undefined;
  // Login inexistente verifica um hash de sacrifício para o tempo de resposta
  // não revelar se o usuário existe.
  const senhaOk = conta
    ? await verificarSenha(conta.senha_hash, senha)
    : await verificarSenhaFantasma(senha);

  if (!conta || !senhaOk || !conta.ativo) {
    registrarFalha(chaves);
    return res.status(401).json({ error: "Usuário ou senha incorretos." });
  }

  limparFalhas(chaves);
  db.prepare("UPDATE usuarios SET ultimo_acesso_em = ? WHERE id = ?").run(new Date().toISOString(), conta.id);
  // Sessão nova a cada login (anti-fixação): o id do cookie muda
  req.session.regenerate((err) => {
    if (err) return res.status(500).json({ error: "Falha ao iniciar a sessão." });
    req.session.usuarioId = conta.id;
    req.session.papel = conta.papel;
    res.json({
      ok: true, papel: conta.papel, trocarSenha: Boolean(conta.senha_temporaria),
      destino: conta.senha_temporaria ? "/trocar-senha" : paginaInicialDe(conta),
    });
  });
});

app.post("/api/logout", (req, res) => {
  req.session.destroy(() => res.json({ ok: true }));
});

// ---------- Modo TV (fora do auth de sessão: token de dispositivo) ----------
// A tela fica exposta numa sala — o payload é tratado como público e o corte
// do que aparece é feito no servidor (dadosTv não contém receita por
// consultor, taxa/TMA individual nem qualquer comparativo qualitativo).
function tokenTvValido(req) {
  const esperado = process.env.TV_TOKEN;
  if (!esperado) return null; // modo TV desabilitado
  const recebido = String(req.query.token || "");
  const a = Buffer.from(recebido);
  const b = Buffer.from(esperado);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

app.get("/tv", (req, res) => {
  const ok = tokenTvValido(req);
  if (ok === null) return res.status(503).send("Modo TV desabilitado — defina TV_TOKEN no .env.");
  if (!ok) return res.status(401).send("Token inválido.");
  res.sendFile(path.join(__dirname, "tv.html"));
});

// Preferência global de som das TVs (configuracoes.tv_som): alterada pelas
// telas autenticadas, lida aqui junto com o payload — a TV segue no próximo
// refetch (SSE ou polling). `?som=` na URL da TV é override por dispositivo.
const configSomTv = () =>
  db.prepare("SELECT valor FROM configuracoes WHERE chave = 'tv_som'").get()?.valor === "1";
// PAINEL GERAL (comercial | marketing | patrimônio numa tela, a primeira da
// rotação): interruptor próprio `configuracoes.painel_geral_tv`, nasce
// DESLIGADO (sem linha = desligado), só o admin liga na /central. Não leva
// dado novo: as colunas usam o que o payload já traz de cada área.
const configPainelGeralTv = () =>
  db.prepare("SELECT valor FROM configuracoes WHERE chave = 'painel_geral_tv'").get()?.valor === "1";

app.get("/api/tv/dados", (req, res) => {
  const ok = tokenTvValido(req);
  if (ok === null) return res.status(503).json({ error: "Modo TV desabilitado." });
  if (!ok) return res.status(401).json({ error: "Token inválido." });
  // Marketing (Fase 3): só com o interruptor ligado. `?previa=1` mostra a tela
  // desligada SÓ para admin logado neste navegador — a sala nunca recebe.
  const previaMarketing = req.query.previa === "1" && usuarioDaSessao(req)?.papel === "admin";
  let dadosMarketing = { ativo: false };
  try { dadosMarketing = marketing.painelTvMarketing({ previa: previaMarketing }); }
  catch (err) { console.error("[tv] marketing:", err.message || err); }
  // Patrimônio: mesmo interruptor/prévia do marketing; só números, nenhum nome
  let dadosPatrimonio = { ativo: false };
  try { dadosPatrimonio = patrimonio.painelTvPatrimonio({ previa: previaMarketing }); }
  catch (err) { console.error("[tv] patrimonio:", err.message || err); }
  const geralLigado = configPainelGeralTv();
  const painelGeral = { ativo: geralLigado || previaMarketing, previa: !geralLigado && previaMarketing };
  res.json({ ...dadosTvCompleto({ rotaSemana: rota.rotasDaSemanaTv() }), rota: rota.progressoTv(), som: configSomTv(), fimAno: fimDeAno.contador({ tv: true }), marketing: dadosMarketing, patrimonio: dadosPatrimonio, painelGeral });
});

// SSE: empurra "dados atualizados" para as TVs quando uma ingestão termina.
// A TV refaz o fetch e decide sozinha o que animar/celebrar (diff no cliente).
const conexoesTv = new Set();

app.get("/api/tv/eventos", (req, res) => {
  const ok = tokenTvValido(req);
  if (ok === null) return res.status(503).json({ error: "Modo TV desabilitado." });
  if (!ok) return res.status(401).json({ error: "Token inválido." });
  res.writeHead(200, {
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache",
    Connection: "keep-alive",
    "X-Accel-Buffering": "no", // proxies não devem bufferizar o stream
  });
  res.write(": conectado\n\n");
  conexoesTv.add(res);
  req.on("close", () => conexoesTv.delete(res));
});

// Heartbeat-comentário mantém a conexão viva através de proxies
setInterval(() => {
  for (const res of conexoesTv) res.write(": ping\n\n");
}, 25000).unref();

// tipo "dados" = ingestão concluída (a TV avisa com pulso/toast);
// tipo "config" = metas/configuração mudaram (a TV só refaz o fetch, em silêncio)
function emitirEventoTv(fonte, tipo = "dados") {
  const evento = `data: ${JSON.stringify({ tipo, fonte })}\n\n`;
  for (const res of conexoesTv) {
    try {
      res.write(evento);
    } catch (_) {
      conexoesTv.delete(res);
    }
  }
}

// Todas as demais rotas /api/* exigem login; senha temporária bloqueia tudo
// exceto a troca; rotas de gestão são só do admin (o vendedor recebe 403 —
// e as rotas que ele usa filtram por escopo na consulta, ver escopo.js)
app.use("/api", exigirLoginApi, exigirSenhaTrocada);
app.use("/api", (req, res, next) => {
  const caminho = caminhoDe(req);
  const dentro = (lista) => lista.some((p) => caminho === p || caminho.startsWith(p + "/"));
  const lista = ALLOWLIST[req.usuario.papel];
  if (lista && !dentro(lista.apis)) {
    return res.status(403).json({ error: req.usuario.papel === "marketing" ? "Acesso restrito à área de marketing." : "Acesso restrito a esta área." });
  }
  // /api/patrimonio: admin e patrimônio; /api/patrimonio/meus: qualquer usuário (corte pela pessoa da sessão)
  if (dentro(["/api/patrimonio"]) && !dentro(["/api/patrimonio/meus"]) && !["admin", "patrimonio"].includes(req.usuario.papel)) {
    return res.status(403).json({ error: "Área do patrimônio." });
  }
  if (dentro(["/api/marketing"]) && !["admin", "marketing"].includes(req.usuario.papel)) return res.status(403).json({ error: "Área do marketing." });
  next();
});
const PREFIXOS_SO_ADMIN = [
  "/api/importacoes", "/api/sincronizacoes", "/api/config", "/api/periodos", "/api/saude",
  "/api/usuarios", "/api/pessoas-administrativas", "/api/carteiras","/api/prospeccao/cobertura", "/api/prospeccao/gerencial", "/api/prospeccao/marcacoes",
  "/api/prospeccao/status", "/api/territorio/cobertura", "/api/territorio/pendencias",
  "/api/territorio/apelidos", "/api/resumo",
  "/api/rota/painel", "/api/rota/campanha", "/api/rota/gerar", "/api/rota/config", "/api/rota/tipos", "/api/feriados",
  "/api/rota/cadernos",
];
app.use("/api", (req, res, next) => {
  const caminho = req.originalUrl.split("?")[0];
  const escrita = req.method !== "GET";
  const soAdmin =
    PREFIXOS_SO_ADMIN.some((p) => caminho === p || caminho.startsWith(p + "/")) ||
    (escrita && (caminho === "/api/metas" || caminho.startsWith("/api/metas/"))) ||
    (escrita && caminho.startsWith("/api/prospeccao/cores")) ||
    (escrita && caminho.startsWith("/api/prospeccao/cdr")) ||
    (escrita && /^\/api\/territorio\/municipios\/[^/]+\/principal$/.test(caminho));
  if (soAdmin) return exigirAdmin(req, res, next);
  next();
});

// ---------- Configurações globais (só telas autenticadas) ----------

app.get("/api/config/tv", (req, res) => res.json({ som: configSomTv(), painelGeral: configPainelGeralTv() }));

// Corpo parcial: { som?, painelGeral? } — campo ausente não mexe
app.put("/api/config/tv", (req, res) => {
  const { som, painelGeral } = req.body || {};
  const valido = (v) => v === undefined || typeof v === "boolean";
  if (!valido(som) || !valido(painelGeral) || (som === undefined && painelGeral === undefined)) {
    return res.status(400).json({ error: "Informe { som: true|false } e/ou { painelGeral: true|false }." });
  }
  if (som !== undefined) db.prepare("UPDATE configuracoes SET valor = ? WHERE chave = 'tv_som'").run(som ? "1" : "0");
  if (painelGeral !== undefined) {
    db.prepare("INSERT INTO configuracoes (chave, valor) VALUES ('painel_geral_tv', ?) ON CONFLICT(chave) DO UPDATE SET valor = excluded.valor")
      .run(painelGeral ? "1" : "0");
    emitirEventoTv("painel_geral", "config"); // entra ou sai da rotação na hora
  }
  res.json({ som: configSomTv(), painelGeral: configPainelGeralTv() });
});

// ---------- Metas (painel /metas) ----------
// Editar NUNCA sobrescreve o passado: cria vigência nova a partir da data
// escolhida e fecha a anterior no dia antes (ver gravarMetas em metricas.js).

app.get("/api/metas", (req, res) => {
  const escopo = escopoDe(req.usuario);
  if (!escopo) return res.json(resumoMetas());
  res.json(escopo.pessoaId ? resumoMetasDaPessoa(escopo.pessoaId) : { minha: null });
});

app.put("/api/metas", (req, res) => {
  const { pessoaId = null, escopo, vigenteDesde, valores } = req.body || {};
  const mapa = INDICADORES[escopo];
  if (!mapa) return res.status(400).json({ error: "Escopo inválido — use dia, semana, mes, fimano ou equipe." });
  if (!RE_DATA.test(vigenteDesde || "") || isNaN(new Date(vigenteDesde + "T00:00:00Z"))) {
    return res.status(400).json({ error: "Data de vigência inválida — use YYYY-MM-DD." });
  }
  let pessoa = null;
  if (pessoaId !== null) {
    if (escopo === "equipe") {
      return res.status(400).json({ error: "A meta da equipe não é por pessoa." });
    }
    pessoa = Number.isInteger(pessoaId)
      ? db.prepare("SELECT id, nome FROM pessoas WHERE id = ? AND tipo = 'consultor' AND ativo = 1").get(pessoaId)
      : null;
    if (!pessoa) return res.status(404).json({ error: "Consultor não encontrado." });
  }
  if (!valores || typeof valores !== "object") {
    return res.status(400).json({ error: "Informe `valores` com os indicadores a alterar." });
  }
  // Campo ausente = não mexe; null/"" = sem meta (pessoa: volta a herdar o
  // padrão); número em reais vira centavos nos indicadores de receita
  const porIndicador = {};
  for (const [campo, indicador] of Object.entries(mapa)) {
    if (!(campo in valores)) continue;
    const bruto = valores[campo];
    if (bruto === null || bruto === "") {
      porIndicador[indicador] = null;
      continue;
    }
    const n = typeof bruto === "number" ? bruto : Number(String(bruto).replace(",", "."));
    if (!Number.isFinite(n) || n < 0) {
      return res.status(400).json({ error: `Valor inválido em "${campo}" — use um número ≥ 0.` });
    }
    porIndicador[indicador] = INDICADORES_RECEITA.has(indicador) ? Math.round(n * 100) : n;
  }
  if (!Object.keys(porIndicador).length) {
    return res.status(400).json({ error: "Nenhum indicador informado." });
  }
  try {
    const mudancas = gravarMetas({ pessoaId: pessoa?.id ?? null, vigenteDesde, valores: porIndicador });
    if (mudancas.length) emitirEventoTv("metas", "config");
    res.json({ mudancas, ...resumoMetas() });
  } catch (erro) {
    if (erro.status === 400) return res.status(400).json({ error: erro.message });
    throw erro;
  }
});

app.put("/api/metas/config", (req, res) => {
  const { incluiGerencial } = req.body || {};
  if (typeof incluiGerencial !== "boolean") {
    return res.status(400).json({ error: "Informe { incluiGerencial: true|false }." });
  }
  db.prepare(
    `INSERT INTO configuracoes (chave, valor) VALUES ('meta_equipe_inclui_gerencial', ?)
     ON CONFLICT(chave) DO UPDATE SET valor = excluded.valor`
  ).run(incluiGerencial ? "1" : "0");
  emitirEventoTv("metas", "config");
  res.json({ incluiGerencial: configBool("meta_equipe_inclui_gerencial") });
});

// ---------- Páginas internas ----------

// Senha temporária: qualquer página interna redireciona para a troca
app.use(["/aulas", "/aula-ao-vivo", "/aula", "/central", "/relatorios", "/saude", "/metas", "/territorio", "/prospeccao", "/usuarios", "/meu-painel", "/marketing", "/patrimonio"],
  exigirLoginPagina, exigirSenhaTrocada);

app.get("/", exigirLoginPagina, (req, res) => res.redirect(req.usuario.senha_temporaria ? "/trocar-senha" : paginaInicialDe(req.usuario)));
app.get("/trocar-senha", exigirLoginPagina, (req, res) =>
  res.sendFile(path.join(__dirname, "trocar-senha.html"))
);
app.get("/usuarios", exigirLoginPagina, exigirAdmin, (req, res) =>
  res.sendFile(path.join(__dirname, "usuarios.html"))
);
app.get("/meu-painel", exigirLoginPagina, (req, res) =>
  res.sendFile(path.join(__dirname, "meu-painel.html"))
);
app.get("/aulas", exigirLoginPagina, (req, res) =>
  res.sendFile(path.join(__dirname, "aulas.html"))
);
app.get("/aula-ao-vivo", exigirLoginPagina, (req, res) =>
  res.sendFile(path.join(__dirname, "index.html"))
);
app.get("/aula", exigirLoginPagina, (req, res) =>
  res.sendFile(path.join(__dirname, "aula-view.html"))
);
app.get("/central", exigirLoginPagina, exigirAdmin, (req, res) =>
  res.sendFile(path.join(__dirname, "central.html"))
);
app.get("/relatorios", exigirLoginPagina, exigirAdmin, (req, res) =>
  res.sendFile(path.join(__dirname, "relatorios.html"))
);
app.get("/saude", exigirLoginPagina, exigirAdmin, (req, res) =>
  res.sendFile(path.join(__dirname, "saude.html"))
);
app.get("/metas", exigirLoginPagina, exigirAdmin, (req, res) =>
  res.sendFile(path.join(__dirname, "metas.html"))
);
app.get("/territorio", exigirLoginPagina, (req, res) =>
  res.sendFile(path.join(__dirname, "territorio.html"))
);
app.get("/prospeccao", exigirLoginPagina, (req, res) =>
  res.sendFile(path.join(__dirname, "prospeccao.html"))
);
// ROTA FINALIZAÇÃO DE ANO: admin vê e ajusta o plano; vendedor, a própria linha publicada
app.get("/marketing", exigirLoginPagina, (req, res) => {
  if (!["admin", "marketing"].includes(req.usuario.papel)) return res.status(403).send(paginaProibidaMarketing());
  res.sendFile(path.join(__dirname, "marketing.html"));
});
// PATRIMÔNIO (migração 44): tela da Emanuelle (papel patrimonio) e do admin
app.get("/patrimonio", exigirLoginPagina, (req, res) => {
  if (!["admin", "patrimonio"].includes(req.usuario.papel)) return res.status(403).send(paginaProibidaMarketing());
  res.sendFile(path.join(__dirname, "patrimonio.html"));
});
// Roteiro de coleta para imprimir (aba Gerencial): admin e patrimonio
app.get("/patrimonio/roteiro", exigirLoginPagina, (req, res) => {
  if (!["admin", "patrimonio"].includes(req.usuario.papel)) return res.status(403).send(paginaProibidaMarketing());
  res.set("Cache-Control", "no-store").type("html").send(patrimonio.htmlRoteiro());
});
// Via do termo para impressão: admin, patrimônio ou a própria pessoa do termo (senão 404)
app.get("/patrimonio/termos/:id/via", exigirLoginPagina, (req, res) => {
  try {
    res.set("Cache-Control", "no-store").type("html").send(patrimonio.htmlVia(req.params.id, req.usuario));
  } catch (err) {
    if (err.status) return res.status(err.status).send(paginaProibidaMarketing());
    console.error("[/patrimonio/termos/via]", err.message || err);
    res.status(500).send("Falha ao montar a via do termo.");
  }
});
app.get("/fim-de-ano", exigirLoginPagina, (req, res) =>
  res.sendFile(path.join(__dirname, "fim-de-ano.html"))
);

// ---------- CRUD de aulas ----------

// Aula de outro usuário responde o mesmo 404 de aula inexistente — não
// revelamos que o recurso existe.
function buscarAula(id, usuarioId, res) {
  const aula = db
    .prepare("SELECT * FROM aulas WHERE id = ? AND usuario_id = ?")
    .get(id, usuarioId);
  if (!aula) {
    res.status(404).json({ error: "Aula não encontrada." });
    return null;
  }
  return aula;
}

app.get("/api/aulas", (req, res) => {
  const busca = `%${String(req.query.busca || "").trim()}%`;
  const aulas = db
    .prepare(
      `SELECT a.id, a.nome, a.data_criacao, a.status, a.duracao,
              (SELECT COUNT(*) FROM anotacoes n WHERE n.aula_id = a.id) AS total_anotacoes
       FROM aulas a
       WHERE a.usuario_id = ? AND a.nome LIKE ?
       ORDER BY a.data_criacao DESC`
    )
    .all(req.usuario.id, busca);
  res.json({ aulas });
});

app.post("/api/aulas", (req, res) => {
  const nome = String(req.body?.nome || "").trim();
  if (!nome) return res.status(400).json({ error: "Informe o nome da aula." });
  const info = db
    .prepare("INSERT INTO aulas (nome, data_criacao, usuario_id) VALUES (?, ?, ?)")
    .run(nome, new Date().toISOString(), req.usuario.id);
  res.status(201).json({ id: info.lastInsertRowid, nome });
});

app.get("/api/aulas/:id", (req, res) => {
  const aula = buscarAula(req.params.id, req.usuario.id, res);
  if (!aula) return;
  const anotacoes = db
    .prepare("SELECT id, texto, timestamp FROM anotacoes WHERE aula_id = ? ORDER BY id")
    .all(aula.id);
  res.json({ ...aula, anotacoes });
});

app.patch("/api/aulas/:id", (req, res) => {
  const aula = buscarAula(req.params.id, req.usuario.id, res);
  if (!aula) return;
  const nome = String(req.body?.nome || "").trim();
  if (!nome) return res.status(400).json({ error: "Informe o novo nome." });
  db.prepare("UPDATE aulas SET nome = ? WHERE id = ?").run(nome, aula.id);
  res.json({ ok: true });
});

app.delete("/api/aulas/:id", (req, res) => {
  const aula = buscarAula(req.params.id, req.usuario.id, res);
  if (!aula) return;
  db.prepare("DELETE FROM aulas WHERE id = ?").run(aula.id);
  res.json({ ok: true });
});

// ---------- Prompts ----------

const SYSTEM_ANOTACOES =
  'Você é um assistente que gera anotações de aula em tempo real para alunos. ' +
  'Receba o trecho transcrito e as anotações já existentes. Retorne APENAS um JSON ' +
  'no formato {"topicos": ["...", "..."]} com 2 a 5 tópicos NOVOS (não repita os ' +
  'anteriores). Ignore ruídos de transcrição e conversas irrelevantes.';

const SYSTEM_RESUMO =
  "Você é um assistente que gera resumos de aula para alunos. Receba a transcrição " +
  "completa de uma aula e retorne um resumo estruturado em Markdown, em português do Brasil, com: " +
  "um título descritivo (# ), uma seção '## Tópicos principais' em lista, uma seção " +
  "'## Conceitos-chave' com cada termo em negrito seguido de definição curta, e uma seção " +
  "'## Pontos de revisão' com itens que merecem estudo adicional ou podem cair em prova. " +
  "Retorne APENAS o Markdown, sem comentários adicionais. Ignore ruídos de transcrição.";

async function gerarResumoMarkdown(transcricao) {
  const response = await anthropic.messages.create({
    model: MODELO,
    max_tokens: 2048,
    system: SYSTEM_RESUMO,
    messages: [
      { role: "user", content: `Transcrição completa da aula:\n\n${transcricao}` },
    ],
  });
  return response.content.find((b) => b.type === "text")?.text ?? "";
}

function verificarChave(res) {
  if (process.env.ANTHROPIC_API_KEY) return true;
  res.status(500).json({
    error:
      "ANTHROPIC_API_KEY não configurada no servidor. Copie .env.example para .env, adicione sua chave e reinicie (npm start).",
  });
  return false;
}

// ---------- Anotações em tempo real ----------
// { textoNovo, anotacoesAnteriores, aulaId, transcricaoParcial } -> { topicos }
// Cada tópico é gravado no banco imediatamente. aulaId é obrigatório e precisa
// ser uma aula do usuário logado, ainda em andamento.
app.post("/api/anotacoes", async (req, res) => {
  if (!verificarChave(res)) return;
  const { textoNovo, anotacoesAnteriores, aulaId } = req.body || {};
  if (!textoNovo || !String(textoNovo).trim()) {
    return res.status(400).json({ error: "textoNovo é obrigatório" });
  }
  const idAula = Number(aulaId);
  if (!Number.isInteger(idAula) || idAula <= 0) {
    return res.status(400).json({ error: "aulaId é obrigatório" });
  }
  // Valida posse e status antes de gastar tokens com a API
  const aula = db
    .prepare("SELECT id, status FROM aulas WHERE id = ? AND usuario_id = ?")
    .get(idAula, req.usuario.id);
  if (!aula) return res.status(404).json({ error: "Aula não encontrada." });
  if (aula.status === "encerrada") {
    return res.status(409).json({ error: "A aula já foi encerrada." });
  }

  const anteriores = Array.isArray(anotacoesAnteriores) ? anotacoesAnteriores : [];
  const listaAnteriores = anteriores.length
    ? anteriores.map((t) => `- ${t}`).join("\n")
    : "(nenhuma ainda)";

  try {
    const response = await anthropic.messages.create({
      model: MODELO,
      max_tokens: 1024,
      system: SYSTEM_ANOTACOES,
      // Garante que a resposta é um JSON válido no formato esperado
      output_config: {
        format: {
          type: "json_schema",
          schema: {
            type: "object",
            properties: {
              topicos: { type: "array", items: { type: "string" } },
            },
            required: ["topicos"],
            additionalProperties: false,
          },
        },
      },
      messages: [
        {
          role: "user",
          content:
            `Anotações já existentes:\n${listaAnteriores}\n\n` +
            `Trecho transcrito da aula:\n${textoNovo}`,
        },
      ],
    });

    const texto = response.content.find((b) => b.type === "text")?.text ?? "{}";
    const dados = JSON.parse(texto);
    const topicos = Array.isArray(dados.topicos) ? dados.topicos : [];

    // Recheca o status na hora de gravar: a aula pode ter sido encerrada
    // enquanto a chamada à API estava em voo — gravar aqui sobrescreveria a
    // transcrição completa com uma parcial mais antiga.
    const statusAtual = db
      .prepare("SELECT status FROM aulas WHERE id = ? AND usuario_id = ?")
      .get(idAula, req.usuario.id)?.status;
    if (statusAtual !== "em_andamento") {
      return res.status(409).json({ error: "A aula já foi encerrada." });
    }

    // Persistência em tempo real: anotações e transcrição parcial vão para o
    // banco a cada bloco — se o navegador cair, perde-se no máximo o texto
    // pendente desde o último bloco.
    const { transcricaoParcial } = req.body;
    const inserir = db.prepare(
      "INSERT INTO anotacoes (aula_id, texto, timestamp) VALUES (?, ?, ?)"
    );
    const agora = new Date().toISOString();
    db.transaction(() => {
      for (const t of topicos) inserir.run(idAula, t, agora);
      if (typeof transcricaoParcial === "string" && transcricaoParcial.trim()) {
        db.prepare("UPDATE aulas SET transcricao_completa = ? WHERE id = ?").run(
          transcricaoParcial,
          idAula
        );
      }
    })();

    res.json({ topicos });
  } catch (err) {
    tratarErro("anotacoes", err, res);
  }
});

// ---------- Encerramento da aula ----------
// { transcricao, duracao } -> salva tudo e gera o resumo.
// A transcrição/duração são salvas mesmo se o resumo falhar.
app.post("/api/aulas/:id/encerrar", async (req, res) => {
  const aula = buscarAula(req.params.id, req.usuario.id, res);
  if (!aula) return;

  const transcricao = String(req.body?.transcricao || "").trim();
  const duracao = Math.max(0, Math.round(Number(req.body?.duracao) || 0));

  db.prepare(
    "UPDATE aulas SET status = 'encerrada', duracao = ?, transcricao_completa = ? WHERE id = ?"
  ).run(duracao, transcricao, aula.id);

  const palavras = transcricao.split(/\s+/).filter(Boolean).length;
  if (!process.env.ANTHROPIC_API_KEY || palavras < 20) {
    return res.json({ resumo: "", erroResumo: palavras < 20 ? null : "Chave da API não configurada." });
  }

  try {
    const resumo = await gerarResumoMarkdown(transcricao);
    db.prepare("UPDATE aulas SET resumo_md = ? WHERE id = ?").run(resumo, aula.id);
    res.json({ resumo });
  } catch (err) {
    console.error("[/api/aulas/:id/encerrar]", err.message || err);
    res.json({
      resumo: "",
      erroResumo: "A aula foi salva, mas o resumo não pôde ser gerado.",
    });
  }
});

// Rota da Etapa 2 mantida por compatibilidade
app.post("/api/resumo", async (req, res) => {
  if (!verificarChave(res)) return;
  const { transcricao } = req.body || {};
  if (!transcricao || !String(transcricao).trim()) {
    return res.status(400).json({ error: "transcricao é obrigatória" });
  }
  try {
    res.json({ resumo: await gerarResumoMarkdown(transcricao) });
  } catch (err) {
    tratarErro("resumo", err, res);
  }
});

// ---------- Exportação ----------

app.get("/api/aulas/:id/pdf", async (req, res) => {
  const aula = buscarAula(req.params.id, req.usuario.id, res);
  if (!aula) return;
  const anotacoes = db
    .prepare("SELECT texto, timestamp FROM anotacoes WHERE aula_id = ? ORDER BY id")
    .all(aula.id);
  try {
    const pdf = await gerarPdf(aula, anotacoes);
    res
      .set({
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${nomeDeArquivo(aula.nome, "pdf")}"`,
      })
      .send(Buffer.from(pdf));
  } catch (err) {
    console.error("[/api/aulas/:id/pdf]", err.message || err);
    res.status(500).json({ error: "Falha ao gerar o PDF. Verifique se o Google Chrome está instalado." });
  }
});

app.get("/api/aulas/:id/docx", async (req, res) => {
  const aula = buscarAula(req.params.id, req.usuario.id, res);
  if (!aula) return;
  const anotacoes = db
    .prepare("SELECT texto, timestamp FROM anotacoes WHERE aula_id = ? ORDER BY id")
    .all(aula.id);
  try {
    const docx = await gerarDocx(aula, anotacoes);
    res
      .set({
        "Content-Type":
          "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "Content-Disposition": `attachment; filename="${nomeDeArquivo(aula.nome, "docx")}"`,
      })
      .send(docx);
  } catch (err) {
    console.error("[/api/aulas/:id/docx]", err.message || err);
    res.status(500).json({ error: "Falha ao gerar o documento Word." });
  }
});

// ---------- Central de dados: importações ----------

// Uploads chegam com o conteúdo do arquivo no corpo (nome na query string):
// CDR como text/plain (o navegador lê com file.text()); planilha do Omie como
// binário (arrayBuffer() + application/octet-stream).
const corpoCsv = express.text({ type: ["text/plain", "text/csv"], limit: "25mb" });
const corpoXlsx = express.raw({
  type: [
    "application/octet-stream",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ],
  limit: "50mb", // planilhas de prospecção têm dezenas de abas (PR: 2,6 MB) — folga
});

app.post("/api/importacoes/cdr", corpoCsv, (req, res) => {
  if (typeof req.body !== "string" || !req.body.trim()) {
    return res
      .status(400)
      .json({ error: "Corpo vazio — envie o conteúdo do CSV como text/plain." });
  }
  const arquivo = String(req.query.arquivo || "cdr.csv").slice(0, 200);
  const resultado = importarCdr(req.body, arquivo, req.usuario.id);
  if (resultado.status !== "erro") emitirEventoTv("cdr");
  res.status(resultado.status === "erro" ? 422 : 200).json(resultado);
});

app.post("/api/importacoes/oportunidades", corpoXlsx, async (req, res) => {
  if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
    return res.status(400).json({
      error: "Corpo vazio — envie o .xlsx do Omie como application/octet-stream.",
    });
  }
  const arquivo = String(req.query.arquivo || "oportunidades.xlsx").slice(0, 200);
  const resultado = await importarOportunidadesOmie(req.body, arquivo, req.usuario.id);
  if (resultado.status !== "erro") emitirEventoTv("oportunidades");
  res.status(resultado.status === "erro" ? 422 : 200).json(resultado);
});

// Prospecção ativa: planilha de carteiras por setor (uma aba por setor); a UF
// é escolhida no upload — nunca deduzida do nome do arquivo.
app.post("/api/importacoes/prospeccao", corpoXlsx, async (req, res) => {
  if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
    return res.status(400).json({ error: "Corpo vazio — envie a planilha .xlsx como application/octet-stream." });
  }
  const uf = String(req.query.uf || "").toUpperCase();
  if (!prospeccao.UFS_ACEITAS.includes(uf)) {
    return res.status(400).json({ error: `Informe a UF da planilha em ?uf= (${prospeccao.UFS_ACEITAS.join(", ")}).` });
  }
  const arquivo = String(req.query.arquivo || "prospeccao.xlsx").slice(0, 200);
  // ?sobrescrever={"ABA": "assinatura da prévia"} — sobrescrever aba editada
  // no sistema é decisão SÓ de admin (a rota já é de gestão; conferido de novo)
  let sobrescrever = {};
  if (req.query.sobrescrever) {
    if (req.usuario.papel !== "admin") {
      return res.status(403).json({ error: "Só o admin pode sobrescrever abas editadas no sistema." });
    }
    try {
      sobrescrever = JSON.parse(String(req.query.sobrescrever));
    } catch {
      sobrescrever = null;
    }
    if (!sobrescrever || typeof sobrescrever !== "object" || Array.isArray(sobrescrever) ||
        Object.values(sobrescrever).some((v) => typeof v !== "string")) {
      return res.status(400).json({ error: "Parâmetro sobrescrever inválido (esperado {aba: assinatura})." });
    }
  }
  const resultado = await prospeccao.importarProspeccao(req.body, arquivo, uf, req.usuario.id, { sobrescrever });
  if (resultado.status === "erro") {
    console.error(`importação de prospecção recusada (${arquivo}, ${uf}, ${req.body.length} B): ${resultado.erro}`);
  }
  res.status(resultado.status === "erro" ? 422 : 200).json(resultado);
});

app.get("/api/prospeccao/cobertura", (req, res) => res.json(prospeccao.coberturaProspeccao()));

// ---------- Prospecção, Fase 2: tela de trabalho ----------
function responderErroProspeccao(rota, err, res) {
  if (err.validacao) return res.status(400).json({ error: err.message });
  if (err.naoEncontrado) return res.status(404).json({ error: err.message });
  tratarErro(rota, err, res);
}

// Todas recebem o escopo do usuário (null = admin): vendedor só alcança as
// linhas das regionais dele — linha fora do escopo responde 404
app.get("/api/prospeccao/contatos", (req, res) => {
  try {
    res.json(prospeccao.payloadTrabalho(req.query.uf, req.usuario, escopoDe(req.usuario)));
  } catch (err) {
    responderErroProspeccao("prospeccao/contatos", err, res);
  }
});

app.post("/api/prospeccao/contatos", (req, res) => {
  try {
    res.status(201).json({ linha: prospeccao.criarContato(req.body || {}, req.usuario.id, escopoDe(req.usuario)) });
  } catch (err) {
    responderErroProspeccao("prospeccao/contatos", err, res);
  }
});

app.patch("/api/prospeccao/contatos/:id", (req, res) => {
  try {
    res.json(prospeccao.atualizarContato(req.params.id, req.body || {}, req.usuario.id, escopoDe(req.usuario)));
  } catch (err) {
    responderErroProspeccao("prospeccao/contatos/:id", err, res);
  }
});

app.post("/api/prospeccao/contatos/:id/contatos", (req, res) => {
  try {
    // dia do registro no horário de Brasília (o container roda em UTC)
    const corpo = { ...(req.body || {}) };
    if (!corpo.data) corpo.data = rota.agoraBrasilia().data;
    const r = prospeccao.registrarContato(req.params.id, corpo, req.usuario.id, escopoDe(req.usuario));
    // Rota: registrar contato num contato da rota do dia é a baixa manual
    r.baixaRota = rota.baixarPorRegistro(req.params.id, corpo.data, req.usuario.id);
    res.status(201).json(r);
  } catch (err) {
    responderErroProspeccao("prospeccao/contatos/:id/contatos", err, res);
  }
});

app.get("/api/prospeccao/contatos/:id/historico", (req, res) => {
  try {
    res.json({ historico: prospeccao.historicoDoContato(req.params.id, escopoDe(req.usuario)) });
  } catch (err) {
    responderErroProspeccao("prospeccao/contatos/:id/historico", err, res);
  }
});

// Marcação pessoal verde/vermelho/amarelo (migrações 25 e 27): sempre do usuário da sessão;
// vendedor só marca contatos do escopo (404 fora)
app.put("/api/prospeccao/contatos/:id/marcacao", (req, res) => {
  try {
    res.json(prospeccao.marcarContato(req.params.id, (req.body || {}).cor ?? null, req.usuario.id, escopoDe(req.usuario)));
  } catch (err) {
    responderErroProspeccao("prospeccao/contatos/:id/marcacao", err, res);
  }
});

// Admin: marcações de outro usuário (só leitura) — prefixo em PREFIXOS_SO_ADMIN
app.get("/api/prospeccao/marcacoes", (req, res) => {
  try {
    res.json(prospeccao.marcacoesDeOutro(req.query.uf, req.query.usuario));
  } catch (err) {
    responderErroProspeccao("prospeccao/marcacoes", err, res);
  }
});

// Fase 4 — CDR × prospecção (só leitura). Ligações do número do contato e do
// município dele; vendedor vê terceiros como "outro consultor".
app.get("/api/prospeccao/contatos/:id/ligacoes", (req, res) => {
  try {
    res.json(prospeccao.ligacoesDoContato(req.params.id, escopoDe(req.usuario)));
  } catch (err) {
    responderErroProspeccao("prospeccao/contatos/:id/ligacoes", err, res);
  }
});

// Painel do CDR por regional no período: admin vê tudo (+ ambíguas para
// revisão, desconhecidas por DDD, por consultor); vendedor só as regionais e
// ligações dele (filtrado no SQL)
app.get("/api/prospeccao/cdr", (req, res) => {
  try {
    res.json(cruzamento.painelCdr(req.query.de, req.query.ate, escopoDe(req.usuario)));
  } catch (err) {
    responderErroProspeccao("prospeccao/cdr", err, res);
  }
});

// Recalcular o cruzamento inteiro (admin) — derivado, idempotente
app.post("/api/prospeccao/cdr/recruzar", (req, res) => {
  const r = cruzamento.cruzarLigacoes();
  r.rota = rota.baixarPeloCdr();
  res.json(r);
});

// ---------- Rota (migração 28, rota.js) ----------
// Vendedor: só a própria rota (corte no servidor, outra pessoa = 404).
// Admin: rotas de todos, painel da campanha, troca de setor e tipos de rota
// (prefixos em PREFIXOS_SO_ADMIN).
function responderErroRota(nome, err, res) {
  if (err.status && err.status < 500) return res.status(err.status).json({ error: err.message });
  responderErroProspeccao(nome, err, res);
}

// ---------- ROTA FINALIZAÇÃO DE ANO (migração 36, fimdeano.js) ----------
// GET plano e contador: todos (vendedor vê só a própria linha, e só depois
// de publicado; o contador só depois de ligado). Escritas: só admin.
const soAdminAqui = (req, res) => (req.usuario.papel === "admin" ? false : (res.status(403).json({ error: "Só o administrador." }), true));
app.get("/api/fim-de-ano", (req, res) => {
  try {
    const admin = req.usuario.papel === "admin";
    res.json(fimDeAno.planoCompleto(admin, admin ? null : req.usuario.pessoa_id ?? -1));
  } catch (err) {
    responderErroRota("fim-de-ano", err, res);
  }
});
app.post("/api/fim-de-ano/rascunho", (req, res) => {
  if (soAdminAqui(req, res)) return;
  try { res.json(fimDeAno.gerarRascunho(req.usuario.id)); } catch (err) { responderErroRota("fim-de-ano/rascunho", err, res); }
});
app.put("/api/fim-de-ano/plano", (req, res) => {
  if (soAdminAqui(req, res)) return;
  try { res.json(fimDeAno.ajustarCelula(req.body || {}, req.usuario.id)); } catch (err) { responderErroRota("fim-de-ano/plano", err, res); }
});
app.post("/api/fim-de-ano/publicar", (req, res) => {
  if (soAdminAqui(req, res)) return;
  try {
    const r = fimDeAno.publicar(req.usuario.id);
    emitirEventoTv("rota", "config");
    res.json(r);
  } catch (err) { responderErroRota("fim-de-ano/publicar", err, res); }
});
app.post("/api/fim-de-ano/refazer", (req, res) => {
  if (soAdminAqui(req, res)) return;
  try {
    const r = fimDeAno.refazerFuturas((req.body || {}).desde, req.usuario.id);
    emitirEventoTv("rota", "config");
    res.json(r);
  } catch (err) { responderErroRota("fim-de-ano/refazer", err, res); }
});
app.post("/api/fim-de-ano/orgaos", corpoXlsx, async (req, res) => {
  if (soAdminAqui(req, res)) return;
  if (!Buffer.isBuffer(req.body) || req.body.length === 0) return res.status(400).json({ error: "Corpo vazio — envie a planilha .xlsx." });
  try {
    res.json(await prospeccao.importarOrgaosNovos(req.body, String(req.query.arquivo || "orgaos-novos.xlsx").slice(0, 200), req.usuario.id));
  } catch (err) {
    responderErroRota("fim-de-ano/orgaos", err, res);
  }
});
app.get("/api/fim-de-ano/contador", (req, res) => {
  try {
    const admin = req.usuario.papel === "admin";
    res.json(fimDeAno.contador({ admin, pessoaId: admin ? null : req.usuario.pessoa_id ?? null }));
  } catch (err) { responderErroRota("fim-de-ano/contador", err, res); }
});
app.put("/api/fim-de-ano/contador", (req, res) => {
  if (soAdminAqui(req, res)) return;
  try {
    const corpo = req.body || {};
    const r = "cotas" in corpo ? fimDeAno.ligarCotas(!!corpo.cotas) : fimDeAno.ligarContador(!!corpo.ativo);
    emitirEventoTv("contador", "config");
    res.json(r);
  } catch (err) { responderErroRota("fim-de-ano/contador", err, res); }
});

app.get("/api/rota", (req, res) => {
  try {
    res.json(rota.rotaDoDia({ data: req.query.data, pessoaId: req.query.pessoa }, req.usuario, escopoDe(req.usuario)));
  } catch (err) {
    responderErroRota("rota", err, res);
  }
});

// CADERNO DO DIA (migração 49, caderno.js): vendedor lê e escreve o próprio
// caderno (de qualquer dia); admin só lê, de qualquer vendedor. Contato novo
// a partir do item da rota: 409 com `duplicados` quando parece repetido.
function responderErroCaderno(nome, err, res) {
  if (err.status && err.status < 500) return res.status(err.status).json({ error: err.message, ...(err.duplicados ? { duplicados: err.duplicados } : {}) });
  responderErroRota(nome, err, res);
}
app.get("/api/rota/caderno", (req, res) => {
  try { res.json(caderno.caderno({ pessoaId: req.query.pessoa, data: req.query.data }, escopoDe(req.usuario))); }
  catch (err) { responderErroCaderno("rota/caderno", err, res); }
});
app.post("/api/rota/caderno/notas", (req, res) => {
  try { res.status(201).json(caderno.criarNota(req.body || {}, req.usuario, escopoDe(req.usuario))); }
  catch (err) { responderErroCaderno("rota/caderno/notas", err, res); }
});
app.patch("/api/rota/caderno/notas/:id", (req, res) => {
  try { res.json(caderno.atualizarNota(req.params.id, req.body || {}, req.usuario, escopoDe(req.usuario))); }
  catch (err) { responderErroCaderno("rota/caderno/notas/:id", err, res); }
});
app.delete("/api/rota/caderno/notas/:id", (req, res) => {
  try { res.json(caderno.apagarNota(req.params.id, escopoDe(req.usuario))); }
  catch (err) { responderErroCaderno("rota/caderno/notas/:id", err, res); }
});
// Fase 2: "Cadernos da semana" no painel da Rota — só admin (PREFIXOS_SO_ADMIN)
app.get("/api/rota/cadernos", (req, res) => {
  try { res.json(caderno.cadernosDaSemana(req.query.semana, rota.agoraBrasilia().data)); }
  catch (err) { responderErroCaderno("rota/cadernos", err, res); }
});
app.get("/api/rota/caderno/setores", (req, res) => {
  try { res.json({ setores: caderno.setoresDaUf(req.query.uf, req.query.item) }); }
  catch (err) { responderErroCaderno("rota/caderno/setores", err, res); }
});
app.post("/api/rota/caderno/contatos", (req, res) => {
  try { res.status(201).json(caderno.criarContato(req.body || {}, req.usuario, escopoDe(req.usuario))); }
  catch (err) { responderErroCaderno("rota/caderno/contatos", err, res); }
});
app.get("/api/rota/caderno/contato/:id", (req, res) => {
  try { res.json({ notas: caderno.notasDoContato(req.params.id, escopoDe(req.usuario)) }); }
  catch (err) { responderErroCaderno("rota/caderno/contato/:id", err, res); }
});

app.delete("/api/rota/itens/:id/baixa", (req, res) => {
  try {
    res.json(rota.desfazerBaixa(req.params.id, escopoDe(req.usuario)));
  } catch (err) {
    responderErroRota("rota/itens/:id/baixa", err, res);
  }
});

app.get("/api/rota/painel", (req, res) => {
  try {
    res.json(rota.painel(req.query.data));
  } catch (err) {
    responderErroRota("rota/painel", err, res);
  }
});

app.post("/api/rota/campanha", (req, res) => {
  try {
    // { fila: [ids na ordem] } (vazia = encerrar); { tipoId } sozinho = fila de um;
    // pessoaId = campanha PRÓPRIA do vendedor (migração 34; ausente = a geral)
    const { fila, tipoId = null, refazerFuturas = false, pessoaId = null } = req.body || {};
    res.json(rota.trocarCampanha({ fila, tipoId, refazerFuturas: refazerFuturas === true, pessoaId }, req.usuario.id));
  } catch (err) {
    responderErroRota("rota/campanha", err, res);
  }
});

app.post("/api/rota/gerar", (req, res) => {
  try {
    res.json({ geradas: rota.garantirRotas() });
  } catch (err) {
    responderErroRota("rota/gerar", err, res);
  }
});

// Antecedência da geração em dias úteis (configuracoes.rota_antecedencia_dias);
// gravar já gera o que passou a ser devido
app.put("/api/rota/config", (req, res) => {
  try {
    res.json(rota.gravarAntecedencia((req.body || {}).antecedencia));
  } catch (err) {
    responderErroRota("rota/config", err, res);
  }
});

app.get("/api/rota/tipos", (req, res) => {
  res.json({ tipos: rota.listarTipos(), setores: rota.setoresDisponiveis() });
});

app.post("/api/rota/tipos", (req, res) => {
  try {
    res.status(201).json(rota.gravarTipo({ ...(req.body || {}), id: undefined }, req.usuario.id));
  } catch (err) {
    responderErroRota("rota/tipos", err, res);
  }
});

app.put("/api/rota/tipos/:id", (req, res) => {
  try {
    res.json(rota.gravarTipo({ ...(req.body || {}), id: Number(req.params.id) }, req.usuario.id));
  } catch (err) {
    responderErroRota("rota/tipos/:id", err, res);
  }
});

// Feriados (migração 33): sem rota e fora dos dias úteis das metas. Admin.
app.get("/api/feriados", (req, res) => {
  res.json({ feriados: feriados.listar() });
});

app.post("/api/feriados", (req, res) => {
  try {
    const r = feriados.adicionar(req.body || {}, req.usuario.id);
    emitirEventoTv("feriados", "config"); // a TV refaz o fetch: meta da semana e "dia N de M" mudam
    res.status(201).json({ ...r, feriados: feriados.listar() });
  } catch (err) {
    responderErroRota("feriados", err, res);
  }
});

app.delete("/api/feriados/:data", (req, res) => {
  try {
    const r = feriados.remover(req.params.data);
    emitirEventoTv("feriados", "config");
    res.json({ ...r, geradas: rota.garantirRotas(), feriados: feriados.listar() });
  } catch (err) {
    responderErroRota("feriados/:data", err, res);
  }
});

app.post("/api/prospeccao/status", (req, res) => {
  try {
    res.status(201).json(prospeccao.criarStatus(req.body || {}, req.usuario.id));
  } catch (err) {
    responderErroProspeccao("prospeccao/status", err, res);
  }
});

// Exportação .xlsx (POST porque a lista de ids do filtro não cabe na URL)
app.post("/api/prospeccao/exportar", async (req, res) => {
  try {
    const { uf, ids } = req.body || {};
    const buffer = await prospeccao.exportarXlsx(uf, ids, escopoDe(req.usuario));
    const nome = `prospeccao_${String(uf || "").toUpperCase()}_${new Date().toISOString().slice(0, 10)}.xlsx`;
    res.set({
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${nome}"`,
    }).send(buffer);
  } catch (err) {
    responderErroProspeccao("prospeccao/exportar", err, res);
  }
});
// Vendedor recebe a lista enxuta (hex, nome, significado): os exemplos e as abas
// da lista completa trazem contatos de outras regionais
app.get("/api/prospeccao/cores", (req, res) =>
  res.json({ cores: req.usuario.papel === "admin" ? prospeccao.listarCores() : prospeccao.listarCoresEnxuto() })
);
app.put("/api/prospeccao/cores/:hex", (req, res) => {
  try {
    res.json(prospeccao.definirStatusCor(req.params.hex, req.body || {}, req.usuario.id));
  } catch (err) {
    if (err.validacao) return res.status(400).json({ error: err.message });
    tratarErro("prospeccao/cores", err, res);
  }
});

app.post("/api/sincronizacoes/mysql", async (req, res) => {
  try {
    const resultado = await sincronizarMysql(req.usuario.id);
    emitirEventoTv("mysql");
    res.json(resultado);
  } catch (err) {
    if (err.semCredenciais) return res.status(503).json({ error: err.message });
    console.error("[/api/sincronizacoes/mysql]", err.message || err);
    res.status(502).json({ error: `Falha na sincronização: ${err.message}` });
  }
});

// Estado da central: última sincronização e se o MySQL está configurado
app.get("/api/sincronizacoes/status", (req, res) => {
  const ultima = db
    .prepare(
      `SELECT id, status, erro, iniciado_em, concluido_em
       FROM importacoes WHERE tipo = 'mysql' ORDER BY id DESC LIMIT 1`
    )
    .get();
  res.json({
    mysqlConfigurado: Boolean(credenciaisMysql()),
    ultimaSincronizacao: ultima || null,
    turmas: db.prepare("SELECT COUNT(*) n FROM turmas").get().n,
    matriculas: db.prepare("SELECT COUNT(*) n FROM matriculas").get().n,
  });
});

app.get("/api/importacoes", (req, res) => {
  const importacoes = db
    .prepare(
      `SELECT i.id, i.tipo, i.arquivo_nome, i.linhas_lidas, i.linhas_validas,
              i.linhas_ignoradas, i.registros_novos, i.registros_atualizados,
              i.registros_identicos, i.status, i.erro, i.iniciado_em,
              i.concluido_em, u.login AS usuario
       FROM importacoes i JOIN usuarios u ON u.id = i.usuario_id
       ORDER BY i.id DESC LIMIT 50`
    )
    .all();
  res.json({ importacoes });
});

app.get("/api/importacoes/:id", (req, res) => {
  const importacao = db
    .prepare(
      `SELECT i.*, u.login AS usuario
       FROM importacoes i JOIN usuarios u ON u.id = i.usuario_id
       WHERE i.id = ?`
    )
    .get(req.params.id);
  if (!importacao) return res.status(404).json({ error: "Importação não encontrada." });
  let detalhes = {};
  try {
    detalhes = JSON.parse(importacao.detalhes_json || "{}");
  } catch (_) {}
  res.json({ ...importacao, detalhes });
});

// ---------- Etapa 2: métricas, períodos congelados e saúde ----------

const RE_DATA = /^\d{4}-\d{2}-\d{2}$/;
function validarIntervalo(de, ate, res) {
  if (!RE_DATA.test(de || "") || !RE_DATA.test(ate || "")) {
    res.status(400).json({ error: "Datas inválidas — use YYYY-MM-DD em `de` e `ate`." });
    return false;
  }
  if (ate < de) {
    res.status(400).json({ error: "`ate` não pode ser anterior a `de`." });
    return false;
  }
  return true;
}

// Cálculo ao vivo (preview). Os números defensáveis vêm dos períodos congelados.
app.get("/api/metricas", (req, res) => {
  const { de, ate } = req.query;
  if (!validarIntervalo(de, ate, res)) return;
  const escopo = escopoDe(req.usuario);
  if (!escopo) return res.json(calcularMetricas(de, ate));
  // Vendedor: só o bloco dele (filtrado no SQL); sem pessoa ligada → nada
  if (!escopo.pessoaId) return res.json({ de, ate, minha: null });
  res.json(metricasDaPessoa(de, ate, escopo.pessoaId));
});

app.get("/api/periodos", (req, res) => {
  const periodos = db
    .prepare(
      `SELECT p.id, p.nome, p.data_inicio, p.data_fim, p.criado_em,
              COUNT(s.id) AS versoes, MAX(s.criado_em) AS congelado_em
       FROM periodos p LEFT JOIN periodo_snapshots s ON s.periodo_id = p.id
       GROUP BY p.id ORDER BY p.data_inicio DESC`
    )
    .all();
  res.json({ periodos });
});

function congelarPeriodo(periodo, usuarioId) {
  const dados = calcularMetricas(periodo.data_inicio, periodo.data_fim);
  const info = db
    .prepare(
      `INSERT INTO periodo_snapshots (periodo_id, criado_em, usuario_id, dias_uteis, dados_json)
       VALUES (?, ?, ?, ?, ?)`
    )
    .run(periodo.id, new Date().toISOString(), usuarioId, dados.diasUteis, JSON.stringify(dados));
  return info.lastInsertRowid;
}

// Criar um período congela imediatamente (snapshot v1): consultar depois
// devolve sempre os mesmos números, mesmo que novos dados tenham entrado.
app.post("/api/periodos", (req, res) => {
  const nome = String(req.body?.nome || "").trim().slice(0, 120);
  const de = String(req.body?.de || "");
  const ate = String(req.body?.ate || "");
  if (!nome) return res.status(400).json({ error: "Informe o nome do período." });
  if (!validarIntervalo(de, ate, res)) return;
  try {
    const resultado = db.transaction(() => {
      const info = db
        .prepare("INSERT INTO periodos (nome, data_inicio, data_fim, criado_em) VALUES (?, ?, ?, ?)")
        .run(nome, de, ate, new Date().toISOString());
      const periodo = { id: info.lastInsertRowid, data_inicio: de, data_fim: ate };
      congelarPeriodo(periodo, req.usuario.id);
      return periodo.id;
    })();
    res.status(201).json({ id: resultado });
  } catch (err) {
    if (String(err.message).includes("UNIQUE")) {
      return res.status(409).json({ error: "Já existe um período com essas datas." });
    }
    console.error("[/api/periodos]", err.message);
    res.status(500).json({ error: "Falha ao criar o período." });
  }
});

// Snapshot vigente (ou uma versão específica via ?versao=) + trilha de versões
app.get("/api/periodos/:id", (req, res) => {
  const periodo = db.prepare("SELECT * FROM periodos WHERE id = ?").get(req.params.id);
  if (!periodo) return res.status(404).json({ error: "Período não encontrado." });
  const versoes = db
    .prepare(
      `SELECT s.id, s.criado_em, s.dias_uteis, u.login AS usuario
       FROM periodo_snapshots s JOIN usuarios u ON u.id = s.usuario_id
       WHERE s.periodo_id = ? ORDER BY s.id`
    )
    .all(periodo.id);
  const versaoId = req.query.versao ? Number(req.query.versao) : versoes.at(-1)?.id;
  const snapshot = db
    .prepare("SELECT * FROM periodo_snapshots WHERE id = ? AND periodo_id = ?")
    .get(versaoId, periodo.id);
  if (!snapshot) return res.status(404).json({ error: "Versão não encontrada." });
  res.json({
    periodo,
    versoes,
    versaoAtual: snapshot.id,
    congeladoEm: snapshot.criado_em,
    dados: JSON.parse(snapshot.dados_json),
  });
});

// Recongelar: recalcula e grava NOVA versão — as anteriores ficam guardadas
app.post("/api/periodos/:id/recongelar", (req, res) => {
  const periodo = db.prepare("SELECT * FROM periodos WHERE id = ?").get(req.params.id);
  if (!periodo) return res.status(404).json({ error: "Período não encontrado." });
  const snapshotId = congelarPeriodo(periodo, req.usuario.id);
  res.json({ ok: true, snapshotId });
});

app.delete("/api/periodos/:id", (req, res) => {
  const info = db.prepare("DELETE FROM periodos WHERE id = ?").run(req.params.id);
  if (!info.changes) return res.status(404).json({ error: "Período não encontrado." });
  res.json({ ok: true });
});

// ---------- Feedback individual com IA (Etapa 3) ----------
// A IA consome as métricas prontas do snapshot congelado — nunca produz
// números. Cada geração vira uma nova linha em `feedbacks` (trilha, como nos
// snapshots), com o dossiê de fatos exato gravado em fatos_json.

app.get("/api/periodos/:id/feedbacks", (req, res) => {
  const periodo = db.prepare("SELECT id FROM periodos WHERE id = ?").get(req.params.id);
  if (!periodo) return res.status(404).json({ error: "Período não encontrado." });
  const feedbacks = db
    .prepare(
      `SELECT f.id, f.pessoa_id, p.nome AS pessoa, f.snapshot_id, f.modelo,
              f.texto_md, f.criado_em, u.login AS usuario
       FROM feedbacks f
       JOIN pessoas p ON p.id = f.pessoa_id
       JOIN usuarios u ON u.id = f.usuario_id
       WHERE f.periodo_id = ? ORDER BY f.id DESC`
    )
    .all(periodo.id);
  const elegiveis = db
    .prepare(
      `SELECT id, nome FROM pessoas
       WHERE tipo = 'consultor' AND ativo = 1 AND entra_feedback = 1 ORDER BY nome`
    )
    .all();
  res.json({ feedbacks, elegiveis });
});

app.post("/api/periodos/:id/feedbacks", async (req, res) => {
  if (!verificarChave(res)) return;
  const periodo = db.prepare("SELECT * FROM periodos WHERE id = ?").get(req.params.id);
  if (!periodo) return res.status(404).json({ error: "Período não encontrado." });

  const pessoaId = Number(req.body?.pessoaId);
  const pessoa = Number.isInteger(pessoaId)
    ? db.prepare("SELECT * FROM pessoas WHERE id = ? AND tipo = 'consultor' AND ativo = 1").get(pessoaId)
    : null;
  if (!pessoa) return res.status(404).json({ error: "Consultor não encontrado." });
  if (!pessoa.entra_feedback) {
    return res.status(403).json({
      error: `${pessoa.nome} está fora do feedback individual (entra_feedback desativado).`,
    });
  }

  // Sempre a versão mais recente do congelamento: o texto nasce amarrado a
  // números defensáveis, nunca ao cálculo ao vivo.
  const snapshot = db
    .prepare("SELECT * FROM periodo_snapshots WHERE periodo_id = ? ORDER BY id DESC LIMIT 1")
    .get(periodo.id);
  if (!snapshot) return res.status(404).json({ error: "Período sem snapshot congelado." });

  const fatos = prepararFatosFeedback(periodo, JSON.parse(snapshot.dados_json), pessoaId);
  if (!fatos) {
    return res.status(404).json({ error: "Consultor não aparece no snapshot deste período." });
  }

  try {
    const textoMd = await gerarFeedbackMarkdown(anthropic, MODELO, fatos);
    const criadoEm = new Date().toISOString();
    const info = db
      .prepare(
        `INSERT INTO feedbacks (periodo_id, snapshot_id, pessoa_id, modelo, fatos_json,
                                texto_md, criado_em, usuario_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(periodo.id, snapshot.id, pessoaId, MODELO, JSON.stringify(fatos), textoMd,
        criadoEm, req.usuario.id);
    res.status(201).json({ id: info.lastInsertRowid, textoMd, criadoEm, modelo: MODELO });
  } catch (err) {
    tratarErro("periodos/:id/feedbacks", err, res);
  }
});

app.get("/api/saude", (req, res) => {
  res.json({ ...saudeDosDados(), backup: backup.resumo() });
});

// Backup agora (admin — /api/saude é só admin): mesmo caminho do automático
// (checkpoint → backup online → integrity_check → retenção)
app.post("/api/saude/backup", async (req, res) => {
  const info = await backup.fazerBackup("manual");
  res.status(info.ok ? 201 : 500).json({ ...info, resumo: backup.resumo() });
});

// Leads ativos com ticket zero (não somam pipeline): admin vê todos os
// consultores; vendedor, só os dele (filtrado no SQL)
app.get("/api/oportunidades/sem-ticket", (req, res) => {
  const escopo = escopoDe(req.usuario);
  if (!escopo) return res.json(leadsSemTicket());
  if (!escopo.pessoaId) return res.json({ total: 0, porPessoa: [], ultimaImportacao: null });
  res.json(leadsSemTicket(escopo.pessoaId));
});

// ---------- Sessão, senha, usuários e carteiras (Fase 3 da prospecção) ----------

app.get("/api/sessao", (req, res) => {
  const u = req.usuario;
  const escopo = escopoDe(u);
  const pessoa = u.pessoa_id ? db.prepare("SELECT id, nome FROM pessoas WHERE id = ?").get(u.pessoa_id) : null;
  const regionais = escopo
    ? db.prepare(`SELECT id, uf, sigla, nome FROM regionais WHERE id IN (${escopo.regionais.map(() => "?").join(",") || "NULL"}) ORDER BY uf, sigla`).all(...escopo.regionais)
    : null;
  res.json({
    id: u.id, login: u.login, nome: u.nome || u.login, papel: u.papel, pessoa, trocarSenha: Boolean(u.senha_temporaria),
    escopo: escopo ? { regionais, ufs: escopo.ufs, municipios: escopo.municipios.size, vazio: escopo.vazio } : null,
  });
});

app.post("/api/senha", async (req, res) => {
  const senhaAtual = String(req.body?.senhaAtual || "");
  const senhaNova = String(req.body?.senhaNova || "");
  const conta = db.prepare("SELECT * FROM usuarios WHERE id = ?").get(req.usuario.id);
  if (!(await verificarSenha(conta.senha_hash, senhaAtual))) {
    registrarFalha(chavesDeLogin(req.ip, conta.login)); // troca de senha também conta no rate limit
    return res.status(401).json({ error: "Senha atual incorreta." });
  }
  const problema = validarSenhaNova(senhaNova, conta.login);
  if (problema) return res.status(400).json({ error: problema });
  if (senhaNova === senhaAtual) return res.status(400).json({ error: "A senha nova precisa ser diferente da atual." });
  db.prepare("UPDATE usuarios SET senha_hash = ?, senha_temporaria = 0, senha_trocada_em = ? WHERE id = ?")
    .run(await hashSenha(senhaNova), new Date().toISOString(), conta.id);
  req.session.regenerate((err) => {
    if (err) return res.status(500).json({ error: "Senha trocada, mas a sessão precisa ser refeita — faça login de novo." });
    req.session.usuarioId = conta.id;
    req.session.papel = conta.papel;
    res.json({ ok: true, destino: paginaInicialDe(conta) });
  });
});

const listarUsuarios = () =>
  db.prepare(
    `SELECT u.id, u.login, u.nome, u.papel, u.ativo, u.pessoa_id pessoaId, p.nome pessoa, u.senha_temporaria senhaTemporaria,
            u.criado_em criadoEm, u.ultimo_acesso_em ultimoAcessoEm, u.senha_trocada_em senhaTrocadaEm
     FROM usuarios u LEFT JOIN pessoas p ON p.id = u.pessoa_id ORDER BY u.papel, u.login`
  ).all();

app.get("/api/usuarios", (req, res) => {
  // consultor (vendedor) e administrativo (patrimônio/colaborador, migração 44); canal nunca tem login
  const pessoas = db.prepare("SELECT id, nome, ativo, tipo FROM pessoas WHERE tipo IN ('consultor', 'administrativo') ORDER BY tipo DESC, nome").all();
  res.json({ usuarios: listarUsuarios(), pessoas });
});

const MSG_PAPEIS = "Papel deve ser admin, vendedor, marketing, patrimonio ou colaborador.";
// Pessoa ligada ao usuário, por papel (migração 44):
//   vendedor    → obrigatória, consultor
//   colaborador → obrigatória, consultor ou administrativo (vê só os próprios itens)
//   admin, patrimonio → opcional, consultor ou administrativo
//   marketing   → nenhuma (Gustavo segue na Gerencial pelo nome no Omie)
function validarPessoaDoUsuario(papel, pessoaId, usuarioId) {
  if (papel === "marketing") return null;
  const falha = (msg) => Object.assign(new Error(msg), { status: 400 });
  if (pessoaId === null || pessoaId === undefined || pessoaId === "") {
    if (papel === "vendedor") throw falha("Vendedor precisa estar ligado a um consultor de `pessoas`.");
    if (papel === "colaborador") throw falha("Colaborador precisa estar ligado a uma pessoa (consultor ou administrativo).");
    return null;
  }
  const id = Number(pessoaId);
  const tipos = papel === "vendedor" ? ["consultor"] : ["consultor", "administrativo"];
  const p = Number.isInteger(id) ? db.prepare("SELECT tipo FROM pessoas WHERE id = ?").get(id) : null;
  if (!p || !tipos.includes(p.tipo)) {
    throw falha(papel === "vendedor" ? "Vendedor precisa estar ligado a um consultor de `pessoas`." : "A pessoa precisa ser consultor ou administrativo.");
  }
  const dono = db.prepare("SELECT id, login FROM usuarios WHERE pessoa_id = ? AND id != COALESCE(?, -1)").get(id, usuarioId ?? null);
  if (dono) throw falha(`Essa pessoa já está ligada ao usuário "${dono.login}".`);
  return id;
}

app.post("/api/usuarios", async (req, res) => {
  try {
    const login = String(req.body?.login || "").trim().toLowerCase();
    const nome = String(req.body?.nome || "").trim();
    const papel = String(req.body?.papel || "");
    if (!/^[a-z0-9._-]{3,40}$/.test(login)) return res.status(400).json({ error: "Login: 3–40 caracteres, letras minúsculas, números, ponto, hífen ou sublinhado." });
    if (!PAPEIS.includes(papel)) return res.status(400).json({ error: MSG_PAPEIS });
    if (db.prepare("SELECT 1 FROM usuarios WHERE lower(login) = ?").get(login)) return res.status(400).json({ error: "Login já existe." });
    const pessoaId = validarPessoaDoUsuario(papel, req.body?.pessoaId, null);
    const senhaInicial = gerarSenhaInicial();
    const info = db.prepare(
      `INSERT INTO usuarios (login, senha_hash, nome, papel, ativo, criado_em, pessoa_id, senha_temporaria)
       VALUES (?, ?, ?, ?, 1, ?, ?, 1)`
    ).run(login, await hashSenha(senhaInicial), nome || login, papel, new Date().toISOString(), pessoaId);
    res.status(201).json({ usuario: listarUsuarios().find((u) => u.id === info.lastInsertRowid), senhaInicial });
  } catch (err) {
    if (err.status) return res.status(err.status).json({ error: err.message });
    tratarErro("usuarios", err, res);
  }
});

app.patch("/api/usuarios/:id", (req, res) => {
  try {
    const alvo = db.prepare("SELECT * FROM usuarios WHERE id = ?").get(Number(req.params.id));
    if (!alvo) return res.status(404).json({ error: "Usuário não encontrado." });
    const { nome, ativo, pessoaId, papel } = req.body || {};
    const novoPapel = papel === undefined ? alvo.papel : String(papel);
    if (!PAPEIS.includes(novoPapel)) return res.status(400).json({ error: MSG_PAPEIS });
    if (alvo.id === req.usuario.id && (ativo === false || ativo === 0 || novoPapel !== "admin")) {
      return res.status(400).json({ error: "Você não pode desativar ou rebaixar o próprio usuário." });
    }
    const novaPessoa = validarPessoaDoUsuario(novoPapel, pessoaId === undefined ? alvo.pessoa_id : pessoaId, alvo.id);
    db.prepare("UPDATE usuarios SET nome = ?, ativo = ?, pessoa_id = ?, papel = ? WHERE id = ?")
      .run(nome === undefined ? alvo.nome : String(nome).trim() || alvo.login, ativo === undefined ? alvo.ativo : (ativo ? 1 : 0), novaPessoa, novoPapel, alvo.id);
    if (ativo === false || ativo === 0) db.prepare("DELETE FROM sessions WHERE sess LIKE ?").run(`%"usuarioId":${alvo.id}%`); // derruba sessões abertas
    res.json({ usuario: listarUsuarios().find((u) => u.id === alvo.id) });
  } catch (err) {
    if (err.status) return res.status(err.status).json({ error: err.message });
    tratarErro("usuarios/:id", err, res);
  }
});

app.post("/api/usuarios/:id/senha-inicial", async (req, res) => {
  const alvo = db.prepare("SELECT id, login FROM usuarios WHERE id = ?").get(Number(req.params.id));
  if (!alvo) return res.status(404).json({ error: "Usuário não encontrado." });
  const senhaInicial = gerarSenhaInicial();
  db.prepare("UPDATE usuarios SET senha_hash = ?, senha_temporaria = 1 WHERE id = ?").run(await hashSenha(senhaInicial), alvo.id);
  db.prepare("DELETE FROM sessions WHERE sess LIKE ?").run(`%"usuarioId":${alvo.id}%`);
  res.json({ login: alvo.login, senhaInicial });
});

// ---------- Pessoas administrativas (2026-11-28, decisões do usuário) ----------
// Cadastro pela /usuarios, só admin (prefixo em PREFIXOS_SO_ADMIN): entradas e
// saídas do administrativo deixam de virar migração/deploy. NUNCA cria nem
// altera consultor ou canal: o INSERT fixa tipo = 'administrativo', flags em 0,
// sem ramal/wallet/crm, e não lê nenhum outro campo do corpo; o PATCH só acha
// pessoa administrativa (consultor/canal = o mesmo 404 de inexistente) e não
// muda o tipo. Vendedor continua entrando por migração (ramal, carteira, cota,
// faixa). Nome repetido é recusado contra a tabela INTEIRA, sem acento/caixa.
const normNomePessoa = (s) => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
function validarNomePessoa(valor, excetoId) {
  const nome = String(valor ?? "").replace(/\s+/g, " ").trim();
  if (nome.length < 2 || nome.length > 80) throw Object.assign(new Error("Nome: de 2 a 80 caracteres."), { status: 400 });
  const chave = normNomePessoa(nome);
  const igual = db.prepare("SELECT id, nome, tipo FROM pessoas WHERE id != COALESCE(?, -1)").all(excetoId ?? null)
    .find((p) => normNomePessoa(p.nome) === chave);
  if (igual) {
    throw Object.assign(new Error(`Já existe "${igual.nome}" (${igual.tipo}) em pessoas. Use o sobrenome para diferenciar.`), { status: 400 });
  }
  return nome;
}
function listarPessoasAdministrativas() {
  return db.prepare(
    `SELECT p.id, p.nome, p.ativo,
            (SELECT u.login FROM usuarios u WHERE u.pessoa_id = p.id) usuario,
            (SELECT u.ativo FROM usuarios u WHERE u.pessoa_id = p.id) usuarioAtivo,
            (SELECT COUNT(*) FROM patrimonio_itens i WHERE i.pessoa_id = p.id) itens
     FROM pessoas p WHERE p.tipo = 'administrativo' ORDER BY p.ativo DESC, p.nome`
  ).all();
}
const pessoaAdministrativa = (id) =>
  db.prepare("SELECT * FROM pessoas WHERE id = ? AND tipo = 'administrativo'").get(Number(id));

app.get("/api/pessoas-administrativas", (req, res) => res.json({ pessoas: listarPessoasAdministrativas() }));

app.post("/api/pessoas-administrativas", (req, res) => {
  try {
    const nome = validarNomePessoa(req.body?.nome, null);
    const info = db.prepare(
      `INSERT INTO pessoas (nome, ativo, entra_feedback, tipo, entra_painel, entra_tv, nomes_alternativos)
       VALUES (?, 1, 0, 'administrativo', 0, 0, '[]')`
    ).run(nome);
    console.log(`👤 Pessoa administrativa cadastrada: "${nome}" (#${info.lastInsertRowid}) por ${req.usuario.login}`);
    res.status(201).json({ pessoa: listarPessoasAdministrativas().find((p) => p.id === info.lastInsertRowid) });
  } catch (err) {
    if (err.status) return res.status(err.status).json({ error: err.message });
    tratarErro("pessoas-administrativas", err, res);
  }
});

app.patch("/api/pessoas-administrativas/:id", (req, res) => {
  try {
    const alvo = pessoaAdministrativa(req.params.id);
    if (!alvo) return res.status(404).json({ error: "Pessoa administrativa não encontrada." });
    const { nome, ativo } = req.body || {};
    const novoNome = nome === undefined ? alvo.nome : validarNomePessoa(nome, alvo.id);
    const novoAtivo = ativo === undefined ? alvo.ativo : (ativo ? 1 : 0);
    if (alvo.ativo && !novoAtivo) {
      // Desativar: bloqueado com item em mãos (lista de trabalho → devolução) ou usuário ativo
      const itens = db.prepare(
        `SELECT i.id, i.codigo, i.nome, i.status, l.andar, l.nome local_nome,
                EXISTS (SELECT 1 FROM patrimonio_termo_itens ti WHERE ti.item_id = i.id AND ti.aberto = 1) comTermo
         FROM patrimonio_itens i LEFT JOIN locais l ON l.id = i.local_id
         WHERE i.pessoa_id = ? ORDER BY i.codigo`
      ).all(alvo.id).map((i) => ({
        id: i.id, codigo: i.codigo, nome: i.nome, status: i.status, comTermo: Boolean(i.comTermo),
        local: i.local_nome ? `${i.andar}º · ${i.local_nome}` : null,
      }));
      const usuario = db.prepare("SELECT id, login FROM usuarios WHERE pessoa_id = ? AND ativo = 1").get(alvo.id);
      if (itens.length || usuario) {
        const motivos = [];
        if (itens.length) motivos.push(`${itens.length} item(ns) de patrimônio ainda nesse nome — faça a devolução antes`);
        if (usuario) motivos.push(`o usuário "${usuario.login}" está ativo — desative-o antes`);
        return res.status(409).json({
          error: `Não dá para desativar ${alvo.nome}: ${motivos.join("; ")}.`,
          itens, usuario: usuario || null,
          devolucao: itens.length ? `/patrimonio#devolver=${alvo.id}` : null,
        });
      }
    }
    db.prepare("UPDATE pessoas SET nome = ?, ativo = ? WHERE id = ? AND tipo = 'administrativo'").run(novoNome, novoAtivo, alvo.id);
    if (novoNome !== alvo.nome || novoAtivo !== alvo.ativo) {
      console.log(`👤 Pessoa administrativa #${alvo.id}: ${novoNome !== alvo.nome ? `nome "${alvo.nome}" → "${novoNome}" ` : ""}${novoAtivo !== alvo.ativo ? (novoAtivo ? "reativada " : "desativada ") : ""}por ${req.usuario.login}`);
    }
    res.json({ pessoa: listarPessoasAdministrativas().find((p) => p.id === alvo.id) });
  } catch (err) {
    if (err.status) return res.status(err.status).json({ error: err.message });
    tratarErro("pessoas-administrativas/:id", err, res);
  }
});

app.get("/api/carteiras", (req, res) => res.json(prospeccao.listarCarteiras()));

app.put("/api/carteiras/:regionalId", (req, res) => {
  try {
    res.json(prospeccao.gravarCarteira(req.params.regionalId, req.body || {}, req.usuario.id));
  } catch (err) {
    responderErroProspeccao("carteiras", err, res);
  }
});

app.get("/api/prospeccao/gerencial", (req, res) => res.json(prospeccao.gerencial()));

// ---------- Território: casamento cidade → município, cobertura e revisão ----------

// Período opcional: sem `de`/`ate` = base inteira; com um deles, valida os dois.
function periodoOpcional(req, res) {
  const { de, ate } = req.query;
  if (!de && !ate) return {};
  return validarIntervalo(de, ate, res) ? { de, ate } : null;
}

function responderErroTerritorio(rota, err, res) {
  if (err.validacao) return res.status(400).json({ error: err.message });
  tratarErro(rota, err, res);
}

app.get("/api/territorio/cobertura", (req, res) => {
  const p = periodoOpcional(req, res);
  if (!p) return;
  res.json(territorio.coberturaTerritorio(p.de, p.ate));
});

app.get("/api/territorio/pendencias", (req, res) => {
  res.json({ ...territorio.pendencias(), compartilhados: territorio.compartilhados() });
});

app.post("/api/territorio/apelidos", (req, res) => {
  try {
    const cruzamento = territorio.resolverApelido(req.body || {}, req.usuario.id);
    res.json({ cruzamento, cobertura: territorio.coberturaTerritorio() });
  } catch (err) {
    responderErroTerritorio("territorio/apelidos", err, res);
  }
});

// Confirmação em lote da revisão: valida tudo antes de gravar; reprocessa uma vez
app.post("/api/territorio/apelidos/lote", (req, res) => {
  try {
    const itens = Array.isArray(req.body?.itens) ? req.body.itens : null;
    if (!itens || !itens.length) return res.status(400).json({ error: "Informe { itens: [...] }." });
    const cruzamento = territorio.resolverApelidosLote(itens, req.usuario.id);
    res.json({ cruzamento, aplicados: itens.length, cobertura: territorio.coberturaTerritorio() });
  } catch (err) {
    responderErroTerritorio("territorio/apelidos/lote", err, res);
  }
});

app.get("/api/territorio/municipios", (req, res) => {
  res.json(territorio.listarMunicipiosERegionais());
});

// Fase 3: malha municipal de PR + SC (SVG do IBGE, versionada em dados/ — sem CDN)
app.get("/api/territorio/mapa", (req, res) => {
  const svg = territorio.lerMapaSvg();
  if (!svg) return res.status(503).json({ error: "dados/mapa_PR_SC.svg não encontrado — rode scripts/gerar-referencias-territorio.js." });
  res.set({ "Content-Type": "image/svg+xml; charset=utf-8", "Cache-Control": "private, max-age=86400" }).send(svg);
});

// Fase 2: agregação por estado/regional/município com conferência contra o total
app.get("/api/territorio/agregado", (req, res) => {
  const p = periodoOpcional(req, res);
  if (!p) return;
  res.json(territorio.agregarTerritorio(p.de, p.ate, escopoDe(req.usuario)));
});

app.get("/api/territorio/municipios/:codigo", (req, res) => {
  const p = periodoOpcional(req, res);
  if (!p) return;
  const detalhe = territorio.detalheMunicipio(req.params.codigo, p.de, p.ate, escopoDe(req.usuario));
  if (!detalhe) return res.status(404).json({ error: "Município não encontrado." });
  res.json(detalhe);
});

app.put("/api/territorio/municipios/:codigo/principal", (req, res) => {
  try {
    territorio.definirRegionalPrincipal(req.params.codigo, req.body?.regionalId);
    res.json({ compartilhados: territorio.compartilhados() });
  } catch (err) {
    responderErroTerritorio("territorio/municipios/principal", err, res);
  }
});

// ---------- Erros ----------

// ---------- Marketing (migração 39; marketing.js) ----------

// TV do marketing (Fase 3): toda escrita bem-sucedida na área de marketing
// avisa as TVs por SSE (tipo "config" = refaz o fetch em silêncio, sem pulso),
// só com a tela ligada
app.use("/api/marketing", (req, res, next) => {
  if (req.method !== "GET") {
    res.on("finish", () => { if (res.statusCode < 400 && marketing.tvLigada()) emitirEventoTv("marketing", "config"); });
  }
  next();
});
app.get("/api/marketing/tv", (req, res) => res.json({ ativo: marketing.tvLigada() }));
app.put("/api/marketing/tv", (req, res) => {
  if (req.usuario.papel !== "admin") return res.status(403).json({ error: "Só o administrador liga a tela na TV." });
  if (typeof req.body?.ativo !== "boolean") return res.status(400).json({ error: "Informe { ativo: true|false }." });
  const r = marketing.definirTv(req.body.ativo);
  emitirEventoTv("marketing", "config"); // ligar/desligar entra ou sai da rotação na hora
  res.json(r);
});

app.get("/api/marketing/emails", (req, res) => res.json(marketing.listarEmails()));

app.post("/api/marketing/emails/:id/enviado", (req, res) => {
  try {
    res.json({ envio: marketing.marcarEnviado(req.params.id, req.usuario.id) });
  } catch (err) {
    if (err.status) return res.status(err.status).json({ error: err.message });
    tratarErro("marketing/emails/enviado", err, res);
  }
});

// Desfazer check: só admin (fica na trilha marketing_eventos)
app.delete("/api/marketing/emails/:id/enviado", (req, res) => {
  if (req.usuario.papel !== "admin") return res.status(403).json({ error: "Só o administrador desfaz um envio marcado." });
  try {
    res.json({ envio: marketing.desfazerEnviado(req.params.id, req.usuario.id, req.body?.observacao) });
  } catch (err) {
    if (err.status) return res.status(err.status).json({ error: err.message });
    tratarErro("marketing/emails/desfazer", err, res);
  }
});

app.get("/api/marketing/emails/:id/eventos", (req, res) => {
  try {
    res.json({ eventos: marketing.eventosDoEnvio(req.params.id) });
  } catch (err) {
    if (err.status) return res.status(err.status).json({ error: err.message });
    tratarErro("marketing/emails/eventos", err, res);
  }
});

// Fase 2 (migração 40). `rotaMkt` trata os erros com status de marketing.js;
// `soAdmin` = ação que só o administrador faz (exclusão de turma, desfazer check).
const rotaMkt = (nome, fn, soAdmin = false) => (req, res) => {
  if (soAdmin && req.usuario.papel !== "admin") return res.status(403).json({ error: "Só o administrador." });
  try {
    res.json(fn(req));
  } catch (err) {
    if (err.status) return res.status(err.status).json({ error: err.message });
    tratarErro(`marketing/${nome}`, err, res);
  }
};
// Turma que não gera e-mail (assinatura recorrente): só admin, caso a caso
app.post("/api/marketing/turmas/:id/excluir", rotaMkt("turmas/excluir", (req) => marketing.excluirTurma(req.params.id, req.body?.motivo, req.usuario.id), true));
app.delete("/api/marketing/turmas/:id/excluir", rotaMkt("turmas/reincluir", (req) => marketing.reincluirTurma(req.params.id, req.usuario.id), true));
// ADS: 5 slots fixos
app.get("/api/marketing/ads", rotaMkt("ads", () => marketing.painelAds()));
app.put("/api/marketing/ads/:setor", rotaMkt("ads/definir", (req) => marketing.definirCampanhaAds(req.params.setor, req.body, req.usuario.id)));
app.patch("/api/marketing/ads/:setor", rotaMkt("ads/editar", (req) => marketing.editarCampanhaAds(req.params.setor, req.body, req.usuario.id)));
app.post("/api/marketing/ads/:setor/encerrar", rotaMkt("ads/encerrar", (req) => marketing.encerrarCampanhaAds(req.params.setor, req.body?.motivo, req.usuario.id)));
// Grupos de WhatsApp: check semanal
app.get("/api/marketing/whatsapp", rotaMkt("whatsapp", () => marketing.painelWhatsapp()));
// Semana corrente: admin e marketing. Semana passada (`semana` + `feitoEm`): só admin (marketing.js confere)
app.post("/api/marketing/whatsapp", rotaMkt("whatsapp/check", (req) => marketing.marcarWhatsapp(req.usuario, req.body || {})));
app.delete("/api/marketing/whatsapp/:semana", rotaMkt("whatsapp/desfazer", (req) => marketing.desfazerWhatsapp(req.params.semana, req.usuario.id), true));

// Planner de conteúdo (migração 41; planner.js). Importar, replanejar e ligar
// turma por texto são só do admin; o resto, admin e marketing.
app.get("/api/marketing/planner", rotaMkt("planner", () => planner.payload()));
app.post("/api/marketing/planner/importar", corpoXlsx, async (req, res) => {
  if (req.usuario.papel !== "admin") return res.status(403).json({ error: "Só o administrador importa o plano." });
  if (!Buffer.isBuffer(req.body) || !req.body.length) return res.status(400).json({ error: "Corpo vazio — envie o .xlsx do planner." });
  try {
    res.json(await planner.importar(req.body, String(req.query.arquivo || "planner.xlsx").slice(0, 200), req.usuario.id));
  } catch (err) {
    if (err.status) return res.status(err.status).json({ error: err.message });
    tratarErro("marketing/planner/importar", err, res);
  }
});
app.post("/api/marketing/planner/posts/:id/estado", rotaMkt("planner/estado", (req) => ({ post: planner.definirEstado(req.params.id, req.body || {}, req.usuario) })));
app.patch("/api/marketing/planner/posts/:id", rotaMkt("planner/post", (req) => ({ post: planner.salvarPost(req.params.id, req.body, req.usuario) })));
app.post("/api/marketing/planner/posts/:id/nao-vai-sair", rotaMkt("planner/nao-vai-sair", (req) => ({ post: planner.naoVaiSair(req.params.id, req.body?.motivo, req.usuario) })));
app.post("/api/marketing/planner/posts/:id/replanejar", rotaMkt("planner/replanejar", (req) => ({ post: planner.replanejar(req.params.id, req.body || {}, req.usuario.id) }), true));
app.get("/api/marketing/planner/posts/:id/historico", rotaMkt("planner/historico", (req) => planner.historicoDoPost(req.params.id)));
app.put("/api/marketing/planner/vinculos", rotaMkt("planner/vinculos", (req) => planner.definirVinculo(req.body || {}, req.usuario.id), true));
app.post("/api/marketing/planner/extras", rotaMkt("planner/extras", (req) => ({ extra: planner.criarExtra(req.body, req.usuario.id) })));
app.put("/api/marketing/planner/extras/:id", rotaMkt("planner/extras/editar", (req) => ({ extra: planner.editarExtra(req.params.id, req.body, req.usuario.id) })));
app.delete("/api/marketing/planner/extras/:id", rotaMkt("planner/extras/excluir", (req) => planner.excluirExtra(req.params.id, req.usuario.id)));
app.put("/api/marketing/planner/rotina", rotaMkt("planner/rotina", (req) => ({ checks: planner.marcarRotina(req.body || {}, req.usuario.id) })));
app.put("/api/marketing/planner/meta", rotaMkt("planner/meta", (req) => planner.definirMetaConversas(req.body?.conversas), true));

app.put("/api/marketing/config", (req, res) => {
  if (req.usuario.papel !== "admin") return res.status(403).json({ error: "Só o administrador." });
  try {
    res.json({ config: marketing.definirVirada(req.body?.virada) });
  } catch (err) {
    if (err.status) return res.status(err.status).json({ error: err.message });
    tratarErro("marketing/config", err, res);
  }
});

// SYNC DIÁRIO AUTOMÁTICO DA UNYFLEX (decisão do usuário, 2026-11-12): depois
// das 06:00 de Brasília, se ainda não há sync concluído hoje depois desse
// horário, roda um — pelo mesmo caminho do botão da /central (auditoria em
// importacoes, com o primeiro admin ativo como usuário, porque a coluna é NOT
// NULL). Falha: nova tentativa em 1 h. Sem MYSQL_* no .env: não faz nada.
const HORA_SYNC_AUTOMATICO = 6;
let syncAutomaticoRodando = false;
let proximaTentativaSync = 0;
async function syncAutomatico() {
  if (syncAutomaticoRodando || !credenciaisMysql() || Date.now() < proximaTentativaSync) return;
  const hoje = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());
  const corte = new Date(`${hoje}T${String(HORA_SYNC_AUTOMATICO).padStart(2, "0")}:00:00-03:00`).toISOString();
  if (new Date().toISOString() < corte) return;
  const ultima = db.prepare("SELECT concluido_em FROM importacoes WHERE tipo = 'mysql' AND status = 'concluida' ORDER BY id DESC LIMIT 1").get();
  if (ultima?.concluido_em && ultima.concluido_em >= corte) return;
  const admin = db.prepare("SELECT id FROM usuarios WHERE papel = 'admin' AND ativo = 1 ORDER BY id LIMIT 1").get();
  if (!admin) return;
  syncAutomaticoRodando = true;
  try {
    const r = await sincronizarMysql(admin.id);
    console.log(`sync automático da Unyflex: ${r.turmas} turma(s), ${r.matriculasNoLote} matrícula(s) no lote (importação #${r.importacaoId}).`);
    emitirEventoTv("mysql");
  } catch (err) {
    proximaTentativaSync = Date.now() + 60 * 60 * 1000;
    console.error("✖ sync automático da Unyflex falhou (nova tentativa em 1 h):", err.message || err);
  } finally {
    syncAutomaticoRodando = false;
  }
}

function tiqueMarketing() {
  try {
    marketing.gerarEnvios(); // turma futura nova / virada do dia
  } catch (err) {
    console.error("✖ marketing: falha ao gerar envios:", err.message || err);
  }
  syncAutomatico().catch((err) => console.error("✖ sync automático:", err.message || err));
}

// ---------- PATRIMÔNIO (migrações 43–44) ----------
// /api/patrimonio/* só admin e patrimonio (middleware de /api); /meus é de
// qualquer usuário e corta pela pessoa da sessão — nunca recebe id de fora.
const rotaPat = (nome, fn, status = 200) => (req, res) => {
  try {
    res.status(status).json(fn(req));
  } catch (err) {
    if (err.status) return res.status(err.status).json({ error: err.message });
    if (/UNIQUE constraint failed: patrimonio_termo_itens\.item_id|idx_patrimonio_um_termo_aberto/.test(err.message || "")) {
      return res.status(409).json({ error: "Um dos itens já está em outro termo aberto." });
    }
    tratarErro(`patrimonio/${nome}`, err, res);
  }
};
// TV do patrimônio: toda escrita bem-sucedida avisa as TVs (refetch silencioso),
// só com a tela ligada — mesmo princípio do marketing
app.use("/api/patrimonio", (req, res, next) => {
  if (req.method !== "GET") {
    res.on("finish", () => { if (res.statusCode < 400 && patrimonio.tvLigada()) emitirEventoTv("patrimonio", "config"); });
  }
  next();
});
app.get("/api/patrimonio/meus", rotaPat("meus", (req) => patrimonio.meusItens(req.usuario)));
app.get("/api/patrimonio/gerencial", rotaPat("gerencial", (req) => patrimonio.gerencial({ mes: String(req.query.mes || "") })));
app.get("/api/patrimonio/tv", rotaPat("tv", () => ({ ativo: patrimonio.tvLigada() })));
app.put("/api/patrimonio/tv", (req, res) => {
  if (req.usuario.papel !== "admin") return res.status(403).json({ error: "Só o administrador liga a tela na TV." });
  if (typeof req.body?.ativo !== "boolean") return res.status(400).json({ error: "Informe { ativo: true|false }." });
  const r = patrimonio.definirTv(req.body.ativo);
  emitirEventoTv("patrimonio", "config"); // ligar/desligar entra ou sai da rotação na hora
  res.json(r);
});
app.get("/api/patrimonio", rotaPat("payload", (req) => patrimonio.payload(req.usuario)));
app.get("/api/patrimonio/itens/proximo-codigo", rotaPat("itens/proximo-codigo", () => ({ codigo: patrimonio.proximoCodigo() })));
app.post("/api/patrimonio/itens", (req, res) => {
  try {
    res.status(201).json(patrimonio.criarItem(req.body || {}, req.usuario));
  } catch (err) {
    if (err.serieRepetida) return res.status(409).json({ error: err.message, serieRepetida: err.serieRepetida });
    if (err.status) return res.status(err.status).json({ error: err.message });
    tratarErro("patrimonio/itens", err, res);
  }
});
app.patch("/api/patrimonio/itens/:id", rotaPat("itens", (req) => ({ item: patrimonio.atualizarItem(req.params.id, req.body || {}, req.usuario) })));
app.post("/api/patrimonio/itens/:id/status", rotaPat("itens/status", (req) => ({ item: patrimonio.mudarStatus(req.params.id, req.body || {}, req.usuario) })));
app.get("/api/patrimonio/itens/:id/historico", rotaPat("itens/historico", (req) => patrimonio.historicoDoItem(req.params.id)));
app.post("/api/patrimonio/uso-comum", rotaPat("uso-comum", (req) => patrimonio.marcarUsoComum(req.body || {}, req.usuario)));
app.post("/api/patrimonio/entregas", rotaPat("entregas", (req) => patrimonio.entregar(req.body || {}, req.usuario), 201));
app.post("/api/patrimonio/devolucoes", rotaPat("devolucoes", (req) => patrimonio.devolver(req.body || {}, req.usuario), 201));
app.post("/api/patrimonio/termos/:id/cancelar", rotaPat("termos/cancelar", (req) => patrimonio.cancelarTermo(req.params.id, req.body?.motivo, req.usuario)));
app.post("/api/patrimonio/locais", rotaPat("locais", (req) => ({ local: patrimonio.criarLocal(req.body || {}) }), 201));
app.patch("/api/patrimonio/locais/:id", rotaPat("locais/:id", (req) => ({ local: patrimonio.editarLocal(req.params.id, req.body || {}) })));
app.get("/api/patrimonio/importacoes/:id", rotaPat("importacoes/:id", (req) => patrimonio.detalheImportacao(req.params.id)));
app.post("/api/patrimonio/importar", corpoXlsx, async (req, res) => {
  if (!Buffer.isBuffer(req.body) || !req.body.length) return res.status(400).json({ error: "Corpo vazio — envie a planilha .xlsx do patrimônio." });
  try {
    res.json(await patrimonio.importar(req.body, String(req.query.arquivo || "patrimonio.xlsx").slice(0, 200), req.usuario.id));
  } catch (err) {
    if (err.status) return res.status(err.status).json({ error: err.message });
    tratarErro("patrimonio/importar", err, res);
  }
});

function paginaProibidaMarketing() {
  return `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="UTF-8"><title>Acesso restrito — jonIAs</title>
<link rel="stylesheet" href="/css/style.css"></head><body class="pagina-login"><main class="login-caixa">
<h1>jon<span class="grad">IA</span>s</h1><p class="login-subtitulo">Você não tem acesso a esta tela.</p>
<a class="btn btn-primario btn-largo" href="/">Voltar ao início</a></main></body></html>`;
}

function tratarErro(rota, err, res) {
  console.error(`[/api/${rota}]`, err.message || err);
  if (err instanceof Anthropic.AuthenticationError) {
    return res.status(500).json({
      error: "Chave da API inválida ou ausente. Verifique o arquivo .env (ANTHROPIC_API_KEY).",
    });
  }
  if (err instanceof Anthropic.RateLimitError) {
    return res.status(429).json({
      error: "Limite de requisições atingido. Aguarde alguns instantes.",
    });
  }
  if (err instanceof Anthropic.APIConnectionError) {
    return res.status(502).json({ error: "Falha de conexão com a API da Anthropic." });
  }
  if (err instanceof Anthropic.APIError) {
    return res.status(502).json({ error: `Erro da API da Anthropic (${err.status}).` });
  }
  return res.status(500).json({ error: "Erro interno ao processar a solicitação." });
}

// Erros que escapam das rotas (corpo acima do limite do body-parser, exceção
// em rota async) respondem JSON com o motivo em /api — sem isto o Express
// devolve uma página HTML e a tela só consegue dizer "erro 413/500".
app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  const status = err.status || err.statusCode || 500;
  if (status === 413 || err.type === "entity.too.large") {
    const mb = (n) => `${(n / 1024 / 1024).toFixed(1)} MB`;
    return res.status(413).json({
      error: `Arquivo grande demais para o servidor: ${err.length ? mb(err.length) : "?"} (limite ${err.limit ? mb(err.limit) : "?"}).`,
    });
  }
  if (status >= 400 && status < 500) {
    return res.status(status).json({ error: err.expose ? err.message : `Requisição recusada (${status}).` });
  }
  console.error(`erro não tratado em ${req.method} ${req.path}:`, err);
  if (!req.path.startsWith("/api/")) return res.status(500).send("Erro interno.");
  res.status(500).json({ error: `Erro interno: ${err.message || err}` });
});

(async () => {
  await semearAdmin(); // garante o primeiro admin e adota aulas sem dono
  // Referência territorial (dados/): idempotente, roda em todo boot
  const ref = territorio.carregarReferencias();
  console.log(
    `território: ${ref.municipios} municípios, ${ref.regionais} regionais, ${ref.vinculos} vínculos ` +
      `(${ref.compartilhados} municípios em 2 regionais${ref.principaisDefinidas ? `, ${ref.principaisDefinidas} principal(is) definida(s)` : ""}` +
      `${ref.vinculosRemovidos ? `, ${ref.vinculosRemovidos} vínculo(s) removido(s)` : ""}).`
  );
  for (const aviso of ref.avisos) console.warn("⚠  território:", aviso);
  const recruzado = territorio.recruzarSePendente();
  if (recruzado) console.log(`território: casamento reprocessado no boot (migração pendente) — ${recruzado.matriculas} matrícula(s).`);
  const cdrCruzado = cruzamento.cruzarSePendente();
  if (cdrCruzado) {
    console.log(`prospecção: CDR cruzado no boot (migração pendente) — ${cdrCruzado.ligacoes} ligação(ões): ` +
      `${cdrCruzado.prospeccao} prospecção, ${cdrCruzado.ambigua} ambígua(s), ${cdrCruzado.cliente} cliente, ${cdrCruzado.lead} lead, ` +
      `${cdrCruzado.desconhecida} desconhecida(s), ${cdrCruzado.interna} interna(s) em ${cdrCruzado.ms} ms.`);
  }
  // Rota: gera a de hoje (se faltar) e, a partir das 17h, a do próximo dia útil
  rota.garantirRotas();
  // Marketing (migração 39): envios das turmas futuras
  marketing.gerarEnvios();
  // AGENDADORES (decisão do usuário, 2026-11-19): só sobem em PRODUÇÃO
  // (NODE_ENV=production). Instância de teste ou de desenvolvimento — inclusive
  // a que sobe com DB_PATH numa cópia — nunca dispara sozinha nada que fale com
  // sistema de produção (o sync diário bateu no MySQL da Unyflex a partir de
  // um servidor de teste). AGENDADORES=1 liga de propósito fora de produção.
  // Os botões (sincronizar, backup, gerar rotas) continuam funcionando.
  if (process.env.NODE_ENV === "production" || process.env.AGENDADORES === "1") {
    // Rota: a de hoje (se faltar) e, a partir das 17h, os próximos dias úteis
    setInterval(() => rota.garantirRotas(), 5 * 60 * 1000).unref();
    // Backup diário do banco (03:00 Brasília, com recuperação após reinício)
    backup.iniciarAgendamento();
    // Marketing: envios + sync diário da Unyflex (06:00 Brasília)
    setTimeout(tiqueMarketing, 60 * 1000).unref();
    setInterval(tiqueMarketing, 10 * 60 * 1000).unref();
    console.log("⏱  Agendadores LIGADOS: rota (5 min), backup diário, marketing + sync diário da Unyflex (10 min).");
  } else {
    console.warn("⏸  Agendadores DESLIGADOS (NODE_ENV não é production): sem tique da rota, backup automático " +
      "nem sync diário da Unyflex. AGENDADORES=1 liga de propósito.");
  }
  app.listen(PORT, () => {
    console.log(`jonIAs — Assistente de Aulas rodando em http://localhost:${PORT}`);
  });
})().catch((err) => {
  console.error("✖  Falha ao iniciar o servidor:", err.message || err);
  process.exit(1);
});
