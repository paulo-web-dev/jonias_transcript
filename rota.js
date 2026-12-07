"use strict";

// ROTA — lista diária de ligações por consultor (migração 28; decisões do
// usuário em 2026-09-30). Zero IA: seleção determinística + SQL.
//
// - CAMPANHA = FILA ORDENADA de tipos de rota (decisão do usuário,
//   2026-10-05, migração 31; antes era um setor só): ex. Licitação →
//   Tesouraria → Pregoeiro. Cada consultor começa no primeiro tipo da fila em
//   que ainda tem estoque e, se ele não enche a cota, COMPLETA no mesmo dia
//   com o próximo da fila; cada item guarda o tipo de onde veio. Cada um anda
//   sozinho: todo dia vale de novo o primeiro tipo com estoque (quando o
//   bloqueio de um tipo anterior vence, ele volta para ele). Rota curta só
//   quando a fila inteira acabou para ele. Cota = a do tipo em que a rota
//   começa.
// - Mesma base da aba Trabalho: a rota guarda só contato_id (+ o telefone no
//   momento da geração, para a baixa pelo CDR) — editar na Rota é editar o
//   contato.
// - Entra: contato das regionais da carteira do consultor (regional
//   principal do município), sem consultor ou do próprio consultor, telefone
//   válido, não inexistente, não oculto. UM item por telefone NO DIA, mesmo
//   entre tipos diferentes da fila (a baixa pelo CDR é pelo número: uma
//   ligação não diria qual dos dois itens foi feito).
// - BLOQUEIO (opção B do usuário, 2026-09-30): por TELEFONE dentro da mesma
//   tipo de rota, por CONTATO entre tipos diferentes — 30 dias com baixa,
//   7 dias para item que entrou na rota e não foi ligado; fora da rota, por
//   contato (registro manual ou ligação atribuível a ele). Ver bloqueiosPara.
// - Ordem: municípios inteiros, andando pelos vizinhos (dados/vizinhos_PR_SC
//   .json) para o consultor ligar para cidades próximas em sequência; dentro
//   do município, PM → CM → Autarquia, depois a ordem dos setores do tipo.
// - ANTECEDÊNCIA (decisão do usuário, 2026-10-28; antes era 1): às 17h
//   (Brasília) gera os N próximos dias úteis (`configuracoes.
//   rota_antecedencia_dias`, padrão 2, ajustável no painel); antes das 17h, os
//   N−1 próximos. A de hoje, se faltar, no primeiro tique. Datas geradas em
//   ordem: o bloqueio de cada dia já vê os itens dos dias anteriores. Uma vez
//   gerada, a rota NÃO muda — exceto o ENCAIXE das extras (abaixo).
// - Baixa: pelo CDR (ligação DAQUELE consultor para o número, no dia da rota;
//   atendida ou não) ou manual (registrar contato no dia). Só leitura sobre o
//   contato: a baixa pelo CDR não mexe em último contato nem no histórico.
// - ROTA POR SETOR DE VENDEDOR (migração 34, decisões do usuário 2026-10-27):
//   campanha PRÓPRIA por vendedor (rota_campanhas.pessoa_id), sem regionais —
//   ele recebe os setores da fila dele em todo o PR e SC, e o consultor
//   gravado no contato é ignorado (o setor manda). Modo 'prioridade': todo dia
//   começa no 1º tipo da fila (o setor principal) e só completa a cota com o
//   seguinte (o complemento) quando falta estoque — sem ponteiro, sem volta.
//   Quem tem campanha própria (mesmo encerrada) sai da campanha geral; a geral
//   (pessoa_id NULL, carteiras regionais, fila cíclica) continua para os outros.
//   Bloqueio: regra T de sempre (telefone dentro do tipo, contato entre tipos).
//   Cada tipo leva as TURMAS (curso + data) que o vendedor oferece, mostradas
//   na tela da rota.
// - ROTA EXTRA (migração 35): toda rota gerada leva a cota + EXTRA_POR_DIA
//   itens; os últimos 15 são `extra = 1` (opcionais, fora do progresso, da TV
//   e do prêmio). Extra que ainda não teve baixa quando a rota seguinte do
//   vendedor é gerada vai para as PRIMEIRAS posições dela, dentro da cota
//   (opção a do usuário), com `origem_item_id` — se só for do mesmo tipo de
//   rota da fila atual e o contato continuar apto. A ligação no dia da extra
//   (CDR importado depois das 17h) dá baixa nas duas.
//   Com antecedência > 1 a rota seguinte já existe quando o dia da extra
//   acaba: às 17h as extras sem baixa do dia são ENCAIXADAS por cima nela
//   (decisão do usuário, 2026-10-28) — entram nas primeiras posições, os itens
//   dela descem (o que passa da cota vira extra) e as últimas extras sem baixa
//   saem. Ver encaixarExtras. A geração só herda de uma rota cujo dia já
//   acabou (data < hoje, ou hoje depois das 17h).

const fs = require("fs");
const path = require("path");
const db = require("./db.js");
const { normalizarNumero, variantes } = require("./cruzamento.js");
const fimDeAno = require("./fimdeano.js"); // ROTA FINALIZAÇÃO DE ANO (migração 36)

// Rota Extra (migração 35): itens opcionais além da cota, no fim da rota
const EXTRA_POR_DIA = 15;
const BLOQUEIO_DIAS = 30;
const BLOQUEIO_SEM_LIGACAO_DIAS = 7;
const HORA_GERACAO = 17;
const ANTECEDENCIA_PADRAO = 2;
const ANTECEDENCIA_MAX = 5;
const FUSO = "America/Sao_Paulo";
const ORDEM_ORGAO = { PM: 0, CM: 1, Autarquia: 2 };

// ---------- datas (sempre no horário de Brasília: o container roda em UTC) ----------

const formatoBrasilia = new Intl.DateTimeFormat("en-CA", {
  timeZone: FUSO, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23",
});
function agoraBrasilia(d = new Date()) {
  const p = Object.fromEntries(formatoBrasilia.formatToParts(d).map((x) => [x.type, x.value]));
  return { data: `${p.year}-${p.month}-${p.day}`, hora: Number(p.hour) };
}
const RE_DATA = /^\d{4}-\d{2}-\d{2}$/;
function somarDias(iso, n) {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
const { diaUtil } = require("./feriados.js"); // seg–sex fora da tabela de feriados (migração 33)
function proximoDiaUtil(iso) {
  let d = somarDias(iso, 1);
  while (!diaUtil(d)) d = somarDias(d, 1);
  return d;
}
const temRotas = (data, pessoaId = null) =>
  !!db.prepare("SELECT 1 FROM rotas WHERE data = ? AND (? IS NULL OR pessoa_id = ?) LIMIT 1").get(data, pessoaId, pessoaId);
// Primeira data útil ≥ hoje que ainda não tem rota (de ninguém, ou do vendedor):
// é onde uma troca de campanha passa a valer
function proximaDataSemRota(hoje = agoraBrasilia().data, pessoaId = null) {
  let d = diaUtil(hoje) ? hoje : proximoDiaUtil(hoje);
  while (temRotas(d, pessoaId)) d = proximoDiaUtil(d);
  return d;
}

function erro(msg, status = 400) {
  return Object.assign(new Error(msg), { status });
}

// Antecedência da geração em dias úteis (configuracoes.rota_antecedencia_dias)
function antecedencia() {
  const n = Number(db.prepare("SELECT valor FROM configuracoes WHERE chave = 'rota_antecedencia_dias'").get()?.valor);
  return Number.isInteger(n) && n >= 1 && n <= ANTECEDENCIA_MAX ? n : ANTECEDENCIA_PADRAO;
}
function gravarAntecedencia(valor) {
  const n = Number(valor);
  if (!Number.isInteger(n) || n < 1 || n > ANTECEDENCIA_MAX) throw erro(`Antecedência inválida — de 1 a ${ANTECEDENCIA_MAX} dias úteis.`);
  db.prepare(
    `INSERT INTO configuracoes (chave, valor) VALUES ('rota_antecedencia_dias', ?)
     ON CONFLICT(chave) DO UPDATE SET valor = excluded.valor`
  ).run(String(n));
  console.log(`rota: antecedência da geração = ${n} dia(s) útil(eis)`);
  return { antecedencia: n, geracao: garantirRotas() };
}
// Datas que já devem ter rota agora: hoje (se dia útil) e os próximos N dias
// úteis a partir das 17h (N−1 antes) — feriado e fim de semana pulados
function datasDevidas({ data: hoje, hora } = agoraBrasilia(), n = antecedencia()) {
  const datas = diaUtil(hoje) ? [hoje] : [];
  let d = hoje;
  for (let i = 0; i < (hora >= HORA_GERACAO ? n : n - 1); i++) datas.push((d = proximoDiaUtil(d)));
  return datas;
}
// Último dia cujas extras já podem ser herdadas: hoje depois das 17h, senão ontem
function diaEncerrado({ data: hoje, hora } = agoraBrasilia()) {
  return hora >= HORA_GERACAO ? hoje : somarDias(hoje, -1);
}

// ---------- telefone ----------

// Chave única do número: a variante mais longa (celular com o nono dígito),
// para "44 9 9721-1407" e "44 9721-1407" serem o mesmo telefone
function chaveTelefone(t) {
  const n = normalizarNumero(t);
  if (n.length < 10) return null;
  return variantes(n).sort((a, b) => b.length - a.length || a.localeCompare(b))[0];
}

// ---------- vizinhança ----------

let vizinhosCache = null;
function vizinhos() {
  if (vizinhosCache) return vizinhosCache;
  vizinhosCache = new Map();
  const arq = path.join(__dirname, "dados", "vizinhos_PR_SC.json");
  if (fs.existsSync(arq)) {
    for (const [c, lista] of Object.entries(JSON.parse(fs.readFileSync(arq, "utf8")))) vizinhosCache.set(Number(c), lista.map(Number));
  }
  return vizinhosCache;
}

// ---------- tipos de rota (setores da campanha) ----------

function tipoDe(r) {
  return r && {
    id: r.id, nome: r.nome, setores: JSON.parse(r.setores_json), cota: r.cota, ativo: !!r.ativo,
    turmas: r.turmas_json ? JSON.parse(r.turmas_json) : [], criadoEm: r.criado_em, atualizadoEm: r.atualizado_em,
  };
}

// Turmas oferecidas pelo tipo (migração 34): [{curso, data}] em ordem de data
function normalizarTurmas(lista) {
  if (!Array.isArray(lista)) throw erro("Turmas inválidas.");
  if (lista.length > 12) throw erro("No máximo 12 turmas por tipo.");
  return lista.map((t) => {
    const curso = String(t?.curso || "").trim().slice(0, 120);
    const data = String(t?.data || "");
    if (!curso) throw erro("Cada turma precisa do nome do curso.");
    if (!RE_DATA.test(data)) throw erro(`Data da turma "${curso}" inválida — use AAAA-MM-DD.`);
    return { curso, data };
  }).sort((a, b) => a.data.localeCompare(b.data));
}
const lerTipo = (id) => tipoDe(db.prepare("SELECT * FROM rota_tipos WHERE id = ?").get(Number(id)));
const listarTipos = () => db.prepare("SELECT * FROM rota_tipos ORDER BY ativo DESC, nome").all().map(tipoDe);

// Setores que existem na base (para montar um tipo): por UF + aba, com quantas linhas estão aptas
function setoresDisponiveis() {
  return db.prepare(
    `SELECT uf, setor, COUNT(*) linhas,
       SUM(telefone_valido = 1 AND telefone IS NOT NULL AND COALESCE(contato_inexistente, 0) = 0 AND COALESCE(linha_oculta, 0) = 0) aptas
     FROM contatos_ativo GROUP BY uf, setor ORDER BY uf, setor`
  ).all();
}

function gravarTipo(dados, usuarioId) {
  const nome = String(dados.nome || "").trim().slice(0, 80);
  if (!nome) throw erro("Dê um nome ao tipo de rota.");
  const cota = Number(dados.cota ?? 45);
  if (!Number.isInteger(cota) || cota < 1 || cota > 500) throw erro("Cota inválida — de 1 a 500 por dia.");
  if (!Array.isArray(dados.setores) || !dados.setores.length) throw erro("Escolha ao menos um setor.");
  const existentes = new Set(setoresDisponiveis().map((s) => `${s.uf}|${s.setor}`));
  const setores = [];
  const vistos = new Set();
  for (const s of dados.setores) {
    const uf = String(s?.uf || "").toUpperCase(), setor = String(s?.setor ?? "");
    const k = `${uf}|${setor}`;
    if (!existentes.has(k)) throw erro(`Setor inexistente na base: ${uf} "${setor}".`);
    if (!vistos.has(k)) { vistos.add(k); setores.push({ uf, setor }); }
  }
  const ativo = dados.ativo === undefined ? 1 : dados.ativo ? 1 : 0;
  const agora = new Date().toISOString();
  const outro = db.prepare("SELECT id FROM rota_tipos WHERE nome = ? AND id <> ?").get(nome, Number(dados.id) || 0);
  if (outro) throw erro("Já existe um tipo com esse nome.");
  if (dados.id) {
    const atual = lerTipo(dados.id);
    if (!atual) throw erro("Tipo de rota não encontrado.", 404);
    const turmas = dados.turmas === undefined ? atual.turmas : normalizarTurmas(dados.turmas);
    db.prepare("UPDATE rota_tipos SET nome = ?, setores_json = ?, cota = ?, ativo = ?, turmas_json = ?, atualizado_em = ?, usuario_id = ? WHERE id = ?")
      .run(nome, JSON.stringify(setores), cota, ativo, JSON.stringify(turmas), agora, usuarioId, atual.id);
    return lerTipo(atual.id);
  }
  const turmas = normalizarTurmas(dados.turmas ?? []);
  const id = db.prepare("INSERT INTO rota_tipos (nome, setores_json, cota, ativo, turmas_json, criado_em, usuario_id) VALUES (?, ?, ?, ?, ?, ?, ?)")
    .run(nome, JSON.stringify(setores), cota, ativo, JSON.stringify(turmas), agora, usuarioId).lastInsertRowid;
  return lerTipo(id);
}

// ---------- campanhas ----------

// Fila da campanha: ids dos tipos na ordem (fila_json; campanha anterior à
// migração 31 tem o tipo único). `nome` = "Licitação → Tesouraria"; `tipoId` =
// primeiro da fila (NULL = campanha encerrada).
function comFila(c) {
  if (!c) return null;
  const ids = c.fila_json ? JSON.parse(c.fila_json) : c.tipoId ? [c.tipoId] : [];
  delete c.fila_json;
  const tipos = new Map(db.prepare("SELECT id, nome, turmas_json FROM rota_tipos").all().map((t) => [t.id, t]));
  c.fila = ids.map((id) => ({ id, nome: tipos.get(id)?.nome ?? `tipo ${id}`, turmas: JSON.parse(tipos.get(id)?.turmas_json || "[]") }));
  c.nome = c.fila.length ? c.fila.map((t) => t.nome).join(" → ") : null;
  c.pessoaId = c.pessoaId ?? null;
  c.modo = c.modo || "ciclica";
  return c;
}
const SQL_CAMPANHA = `SELECT c.id, c.tipo_id tipoId, c.fila_json, c.vale_desde valeDesde, c.criada_em criadaEm, c.pessoa_id pessoaId, c.modo
  FROM rota_campanhas c`;
// Campanha GERAL (pessoaId null) ou a PRÓPRIA de um vendedor vigente na data
function campanhaVigente(data, pessoaId = null) {
  return comFila(db.prepare(
    `${SQL_CAMPANHA} WHERE c.vale_desde <= ? AND c.pessoa_id IS ? ORDER BY c.vale_desde DESC, c.id DESC LIMIT 1`
  ).get(data, pessoaId === null ? null : Number(pessoaId)));
}
// Campanhas próprias vigentes na data: pessoaId → campanha (encerrada inclusive:
// quem já tem campanha própria não volta para a geral)
function campanhasProprias(data) {
  return new Map(db.prepare("SELECT DISTINCT pessoa_id p FROM rota_campanhas WHERE pessoa_id IS NOT NULL AND vale_desde <= ?")
    .all(data).map((r) => [r.p, campanhaVigente(data, r.p)]));
}
// A campanha que vale para um vendedor na data: a própria, senão a geral
const campanhaDaPessoa = (data, pessoaId) =>
  (pessoaId && db.prepare("SELECT 1 FROM rota_campanhas WHERE pessoa_id = ? AND vale_desde <= ? LIMIT 1").get(Number(pessoaId), data)
    ? campanhaVigente(data, pessoaId) : campanhaVigente(data));
// Próxima campanha AGENDADA (vale depois de `data`) — geral ou de um vendedor
const campanhaAgendada = (data, pessoaId = null) => comFila(db.prepare(
  `${SQL_CAMPANHA} WHERE c.vale_desde > ? AND c.pessoa_id IS ? ORDER BY c.vale_desde, c.id DESC LIMIT 1`
).get(data, pessoaId === null ? null : Number(pessoaId)));

// Troca a FILA da campanha (lista ordenada de tipos; vazia = encerrar). Passa
// a valer na próxima data útil que ainda não tem rota (rota gerada não muda).
// Com refazerFuturas, o admin descarta antes as rotas de datas FUTURAS que
// ninguém começou (nenhuma baixa) — a de amanhã, gerada às 17h, volta a ser
// gerada já com a fila nova. `tipoId` sozinho (cliente antigo) = fila de um.
// Com `pessoaId` (migração 34): a campanha PRÓPRIA do vendedor (modo
// prioridade, sem regional); a troca e o "refazer" valem só para as rotas dele.
function trocarCampanha({ fila, tipoId, refazerFuturas = false, pessoaId = null }, usuarioId) {
  if (pessoaId !== null && pessoaId !== undefined && pessoaId !== "") {
    pessoaId = Number(pessoaId);
    if (!db.prepare("SELECT 1 FROM pessoas WHERE id = ? AND tipo = 'consultor' AND ativo = 1").get(pessoaId)) throw erro("Consultor não encontrado.", 404);
  } else {
    pessoaId = null;
  }
  if (fila === undefined) fila = tipoId === null || tipoId === undefined || tipoId === "" ? [] : [tipoId];
  if (!Array.isArray(fila)) throw erro("Fila inválida.");
  if (fila.length > 20) throw erro("Fila longa demais — no máximo 20 tipos.");
  const tipos = [];
  for (const id of fila) {
    const t = lerTipo(id);
    if (!t) throw erro(`Tipo de rota ${id} não encontrado.`, 404);
    if (!t.ativo) throw erro(`O tipo "${t.nome}" está inativo.`);
    if (tipos.some((x) => x.id === t.id)) throw erro(`O tipo "${t.nome}" aparece duas vezes na fila.`);
    tipos.push(t);
  }
  const tipo = tipos[0] || null;
  const { data: hoje } = agoraBrasilia();
  const resultado = db.transaction(() => {
    let descartadas = 0;
    if (refazerFuturas) {
      descartadas = db.prepare(
        `DELETE FROM rotas WHERE data > ? AND (? IS NULL OR pessoa_id = ?)
           AND NOT EXISTS (SELECT 1 FROM rota_itens i WHERE i.rota_id = rotas.id AND i.baixa_metodo IS NOT NULL)`
      ).run(hoje, pessoaId, pessoaId).changes;
    }
    const valeDesde = proximaDataSemRota(hoje, pessoaId);
    // agendamentos anteriores (do mesmo dono) que ainda não geraram rota são substituídos por este
    db.prepare(
      `DELETE FROM rota_campanhas WHERE vale_desde >= ? AND pessoa_id IS ? AND NOT EXISTS (SELECT 1 FROM rotas r WHERE r.campanha_id = rota_campanhas.id)`
    ).run(valeDesde, pessoaId);
    const id = db.prepare("INSERT INTO rota_campanhas (tipo_id, fila_json, vale_desde, criada_em, usuario_id, pessoa_id, modo) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .run(tipo ? tipo.id : null, JSON.stringify(tipos.map((t) => t.id)), valeDesde, new Date().toISOString(), usuarioId,
        pessoaId, pessoaId ? "prioridade" : "ciclica").lastInsertRowid;
    return { id, valeDesde, descartadas };
  })();
  const nome = tipos.map((t) => t.nome).join(" → ");
  const dono = pessoaId ? ` de ${db.prepare("SELECT nome FROM pessoas WHERE id = ?").get(pessoaId).nome}` : "";
  console.log(`rota: campanha${dono} ${tipo ? `"${nome}"` : "encerrada"} a partir de ${resultado.valeDesde}` +
    (resultado.descartadas ? ` — ${resultado.descartadas} rota(s) futura(s) descartada(s)` : ""));
  const geracao = garantirRotas();
  return { ...resultado, tipo, fila: tipos, nome, pessoaId, geracao };
}

// ---------- elegibilidade ----------

function consultoresComCarteira() {
  const linhas = db.prepare(
    `SELECT p.id, p.nome, c.regional_id regional, c.papel FROM pessoas p JOIN carteiras c ON c.pessoa_id = p.id
     WHERE p.tipo = 'consultor' AND p.ativo = 1 ORDER BY p.id`
  ).all();
  const porId = new Map();
  for (const l of linhas) {
    const p = porId.get(l.id) ?? porId.set(l.id, { id: l.id, nome: l.nome, regionais: new Set() }).get(l.id);
    p.regionais.add(l.regional);
  }
  return [...porId.values()];
}

// Quem recebe rota na data, cada um com a campanha que vale para ele: quem tem
// campanha PRÓPRIA vigente com fila (sem regional: `regionais` null) e, se a
// campanha geral tem fila, os consultores com carteira SEM campanha própria
function participantes(data) {
  const ativos = new Map(db.prepare("SELECT id, nome FROM pessoas WHERE tipo = 'consultor' AND ativo = 1").all().map((p) => [p.id, p]));
  const proprias = campanhasProprias(data);
  const lista = [];
  // AGENDA 2027 (migração 50): só os vendedores da lista, com a campanha
  // própria deles (o id da campanha vai na rota), fila = o tipo da agenda, a
  // faixa do vendedor (depois de 15/12, a do último dia do plano), sem órgãos
  // novos nem Rota Extra. Ninguém mais tem rota nesses dias.
  const agenda = fimDeAno.agendaEm(data);
  if (agenda) {
    const diaFaixa = data > fimDeAno.FIM ? fimDeAno.FIM : data;
    for (const pid of agenda.pessoas) {
      const p = ativos.get(pid), c = proprias.get(pid);
      const municipios = p && fimDeAno.municipiosDaFaixa(pid, diaFaixa);
      if (!p || !c || !municipios?.size) { console.warn(`rota ${data}: agenda 2027 — vendedor ${p?.nome || pid} sem ${!p ? "cadastro ativo" : !c ? "campanha própria" : "faixa"}, sem rota`); continue; }
      lista.push({
        pessoa: { id: p.id, nome: p.nome, regionais: null, municipios, orgaosNovos: false },
        campanha: { ...c, tipoId: agenda.tipoId, fila: [{ id: agenda.tipoId }], nome: "Agenda 2027", modo: "prioridade", plano: true, agenda },
      });
    }
    return lista;
  }
  for (const [pid, c] of proprias) {
    const p = ativos.get(pid);
    if (!p || !c?.tipoId) continue;
    // ROTA FINALIZAÇÃO DE ANO (migração 36): a fila do DIA sai do plano
    // publicado (curso do dia + os outros cursos abertos como complemento), os
    // contatos só da FAIXA ALFABÉTICA de municípios do vendedor, e a rota leva
    // o bloco de órgãos novos. Sem célula no plano = sem rota no dia.
    if (c.modo === "plano") {
      // DOIS BLOCOS DE 25 (migração 48, 01/12–15/12): no lugar do curso do dia,
      // Imersão Executiva + Agenda do 1º trimestre, cada um com o complemento
      const blocos = fimDeAno.blocosEm(data);
      if (blocos) {
        if (!fimDeAno.temFaixa(pid, data)) continue;
        const ids = [...new Set([...blocos.blocos.map((b) => b.tipoId), ...blocos.complemento])];
        lista.push({
          pessoa: { id: p.id, nome: p.nome, regionais: null, municipios: fimDeAno.municipiosDaFaixa(pid, data), orgaosNovos: true },
          campanha: {
            ...c, tipoId: blocos.blocos[0].tipoId, fila: ids.map((id) => ({ id })), nome: blocos.blocos.map((b) => b.nome).join(" + "),
            modo: "prioridade", plano: true, janelaDias: blocos.janelaDias || 0, janelaComplementoDias: blocos.janelaComplementoDias,
            blocos: blocos.blocos.map((b) => ({ ...b, fila: [b.tipoId, ...blocos.complemento.filter((id) => id !== b.tipoId)].map((id) => ({ id })) })),
          },
        });
        continue;
      }
      const dia = fimDeAno.planoDoDia(pid, data);
      if (!dia) continue;
      lista.push({
        pessoa: { id: p.id, nome: p.nome, regionais: null, municipios: fimDeAno.municipiosDaFaixa(pid, data), orgaosNovos: true },
        campanha: { ...c, tipoId: dia.tipoId, fila: dia.fila.map((id) => ({ id })), nome: dia.curso?.curso || c.nome, modo: "prioridade", plano: true },
      });
      continue;
    }
    lista.push({ pessoa: { id: p.id, nome: p.nome, regionais: null }, campanha: c });
  }
  const geral = campanhaVigente(data);
  if (geral?.tipoId) for (const p of consultoresComCarteira()) if (!proprias.has(p.id)) lista.push({ pessoa: p, campanha: geral });
  return lista;
}

// Bloqueios para o tipo `tipoId` na data D (decisão do usuário, 2026-09-30,
// opção B): POR TELEFONE só dentro do mesmo tipo de rota (o do ITEM — numa
// fila, a rota mistura tipos); entre tipos diferentes, POR CONTATO. ~84% dos telefones de
// qualquer setor são o número geral da prefeitura: bloquear o número entre
// campanhas esvaziaria toda campanha depois da primeira — ligar de novo para a
// prefeitura pedindo outro setor é a conversa normal.
// - item de rota: 30 dias com baixa (CDR ou manual), 7 dias sem baixa;
// - fora da rota, sempre por contato (30 dias): registro manual (histórico ou
//   último contato) e ligação do CDR atribuível ao contato (número que só ele
//   tem — ligacoes.contato_id do cruzamento). Ligação para número
//   compartilhado não diz de qual setor era e não bloqueia ninguém.
// Devolve { telefones: variante → motivo, contatos: id → motivo }.
function bloqueiosPara(data, tipoId) {
  const d30 = somarDias(data, -BLOQUEIO_DIAS);
  const d7 = somarDias(data, -BLOQUEIO_SEM_LIGACAO_DIAS);
  const telefones = new Map();
  const contatos = new Map();
  const bloquearTelefone = (t, motivo) => {
    const n = normalizarNumero(t);
    if (n.length < 10) return;
    for (const v of variantes(n)) if (!telefones.has(v)) telefones.set(v, motivo);
  };
  const bloquearContato = (id, motivo) => { if (id && !contatos.has(id)) contatos.set(id, motivo); };
  // rota: 7 dias para item sem baixa de dia que já passou, 30 com baixa — e 30
  // para item de dia que AINDA NÃO ACONTECEU (hoje ou à frente): com o período
  // de fim de ano gerado de uma vez (2026-11-10), um dia futuro conta como
  // ligado, senão o mesmo telefone voltaria 8 dias depois numa lista já pronta
  const hoje = agoraBrasilia().data;
  for (const r of db.prepare(
    `SELECT i.telefone, i.contato_id, i.baixa_metodo, COALESCE(i.tipo_id, r.tipo_id) tipo_id, r.data >= ? futuro FROM rota_itens i JOIN rotas r ON r.id = i.rota_id
     WHERE r.data >= ? AND (i.baixa_metodo IS NOT NULL OR r.data >= ? OR r.data >= ?)`).all(hoje, d30, d7, hoje)) {
    const motivo = r.baixa_metodo ? "rota_baixa" : r.futuro ? "rota_futura" : "rota_7d";
    if (r.tipo_id === tipoId) bloquearTelefone(r.telefone, motivo);
    else bloquearContato(r.contato_id, motivo);
  }
  // ROTA FINALIZAÇÃO DE ANO: dentro do período (11/11–15/12), telefone não se
  // repete NO MESMO TIPO em nenhum dia do período (não só por 30 dias)
  if (data >= fimDeAno.INICIO && data <= fimDeAno.FIM) {
    for (const r of db.prepare(
      `SELECT i.telefone FROM rota_itens i JOIN rotas r ON r.id = i.rota_id
       WHERE r.data BETWEEN ? AND ? AND COALESCE(i.tipo_id, r.tipo_id) = ? AND i.telefone <> ''`).all(fimDeAno.INICIO, fimDeAno.FIM, tipoId)) {
      bloquearTelefone(r.telefone, "periodo_fim_de_ano");
    }
  }
  // CDR atribuível a um contato: saída (atendida ou não) ou entrada atendida
  for (const r of db.prepare(
    `SELECT DISTINCT contato_id FROM ligacoes WHERE data_hora >= ? AND contato_id IS NOT NULL AND (sentido = 'S' OR atendida = 1)`).all(`${d30}T00:00:00`)) {
    bloquearContato(r.contato_id, "cdr");
  }
  // registro manual: último contato preenchido ou histórico de contato nos últimos 30 dias
  for (const r of db.prepare(
    `SELECT id FROM contatos_ativo WHERE data_ultimo_contato >= ? AND data_ultimo_contato <= ?`).all(d30, data)) {
    bloquearContato(r.id, "registro");
  }
  for (const r of db.prepare(
    `SELECT DISTINCT contato_id FROM contatos_ativo_historico WHERE tipo = 'contato' AND registrado_em >= ?`).all(d30)) {
    bloquearContato(r.contato_id, "registro");
  }
  return { telefones, contatos };
}
const bloqueado = (b, c) => b.contatos.has(c.id) || variantes(normalizarNumero(c.telefone)).some((v) => b.telefones.has(v));

// Contatos aptos dos setores do tipo, com a regional principal do município
function carregarCandidatos(setores) {
  if (!setores.length) return [];
  const valores = setores.map(() => "(?, ?)").join(", ");
  return db.prepare(
    `SELECT a.id, a.telefone, a.pessoa_id pessoaId, a.uf, a.setor, a.orgao, a.codigo_ibge codigo, a.data_ultimo_contato ultimo,
            a.responsavel, m.regional_principal_id regional
     FROM contatos_ativo a JOIN municipios m ON m.codigo_ibge = a.codigo_ibge
     WHERE (a.uf, a.setor) IN (VALUES ${valores})
       AND a.telefone_valido = 1 AND a.telefone IS NOT NULL
       AND COALESCE(a.contato_inexistente, 0) = 0 AND COALESCE(a.linha_oculta, 0) = 0`
  ).all(...setores.flatMap((s) => [s.uf, s.setor]))
    .map((c) => ({ ...c, chave: chaveTelefone(c.telefone), ordemSetor: setores.findIndex((s) => s.uf === c.uf && s.setor === c.setor) }))
    .filter((c) => c.chave);
}

// Elegíveis de um consultor: um contato por telefone (o do próprio consultor,
// depois a ordem dos setores, depois o que tem responsável, depois o id).
// Campanha própria (pessoa.regionais null): todo o PR e SC, e o consultor
// gravado no contato não conta — o setor manda.
function elegiveisDe(pessoa, candidatos, bloqueados) {
  const porChave = new Map();
  for (const c of candidatos) {
    if (pessoa.municipios && !pessoa.municipios.has(c.codigo)) continue; // faixa alfabética (fim de ano)
    if (pessoa.regionais) {
      if (!pessoa.regionais.has(c.regional)) continue;
      if (c.pessoaId !== null && c.pessoaId !== pessoa.id) continue;
    }
    if (bloqueado(bloqueados, c)) continue;
    const atual = porChave.get(c.chave);
    if (!atual || preferir(c, atual, pessoa.id) < 0) porChave.set(c.chave, c);
  }
  return [...porChave.values()];
}
const preferir = (a, b, pessoaId) =>
  (b.pessoaId === pessoaId) - (a.pessoaId === pessoaId) || a.ordemSetor - b.ordemSetor || !!b.responsavel - !!a.responsavel || a.id - b.id;

const ordemNoMunicipio = (a, b) =>
  (ORDEM_ORGAO[a.orgao] ?? 3) - (ORDEM_ORGAO[b.orgao] ?? 3) || a.ordemSetor - b.ordemSetor ||
  (a.ultimo ? 1 : 0) - (b.ultimo ? 1 : 0) || String(a.ultimo || "").localeCompare(String(b.ultimo || "")) || a.id - b.id;

// ---------- geração ----------

// Tipos ativos da fila de uma campanha, cada um com bloqueios e candidatos
// (tipo inativado depois de entrar na fila é pulado, com aviso no log). `cache`
// (tipo id → fase) evita recalcular o mesmo tipo para vários vendedores.
// `bloco` (dois blocos de 25, migração 48): soma a janela de bloqueio por
// TELEFONE entre tipos (`janelaDias`) e, no bloco de câmaras (`semPrefeitura`,
// só no tipo do próprio bloco — o complemento não), tira os números que
// aparecem em aba de prefeitura.
function fasesDaFila(campanha, data, cache = new Map(), bloco = null) {
  const fases = [];
  for (const { id } of campanha.fila) {
    const semPref = !!(bloco?.semPrefeitura && id === bloco.tipoId);
    // janela do complemento (tipo que não é o do bloco): `janelaComplementoDias`, se definida
    const janela = bloco ? (id === bloco.tipoId ? bloco.janelaDias : bloco.janelaComplementoDias ?? bloco.janelaDias) || 0 : 0;
    const k = campanha.agenda ? `agenda|${id}` : bloco ? `${id}|j${janela}|${semPref ? "sp" : ""}` : id;
    if (!cache.has(k)) {
      const tipo = lerTipo(id);
      if (!tipo || !tipo.ativo) console.warn(`rota: tipo ${tipo ? `"${tipo.nome}"` : id} da fila está inativo/inexistente — pulado`);
      let fase = null;
      if (tipo && tipo.ativo) {
        const bloqueados = campanha.agenda ? bloqueiosAgenda(campanha.agenda, tipo.id) : bloqueiosPara(data, tipo.id);
        if (janela) for (const [v, m] of telefonesNaJanela(data, janela)) if (!bloqueados.telefones.has(v)) bloqueados.telefones.set(v, m);
        let candidatos = carregarCandidatos(tipo.setores);
        if (semPref) { const pm = chavesDePrefeitura(); candidatos = candidatos.filter((c) => !pm.has(c.chave)); }
        fase = { tipo, bloqueados, candidatos };
      }
      cache.set(k, fase);
    }
    if (cache.get(k)) fases.push(cache.get(k));
  }
  return fases;
}

// Telefones ligados nos últimos `dias` corridos antes de `data`, em QUALQUER
// tipo (migração 48, decisão do usuário: 15 dias): item de rota com baixa, item
// de rota de hoje em diante (lista pronta conta como ligada — mesma regra de
// bloqueiosPara) e saída no CDR para o número. Ligado em L bloqueia enquanto
// L >= data − dias (a mesma conta dos bloqueios de 30 e 7 dias).
function telefonesNaJanela(data, dias) {
  const de = somarDias(data, -dias);
  const hoje = agoraBrasilia().data;
  const mapa = new Map();
  const marcar = (t) => {
    const n = normalizarNumero(t);
    if (n.length < 10) return;
    for (const v of variantes(n)) if (!mapa.has(v)) mapa.set(v, `janela_${dias}d`);
  };
  for (const r of db.prepare(
    `SELECT i.telefone FROM rota_itens i JOIN rotas r ON r.id = i.rota_id
     WHERE r.data >= ? AND r.data < ? AND i.telefone <> '' AND (i.baixa_metodo IS NOT NULL OR r.data >= ?)`).all(de, data, hoje)) marcar(r.telefone);
  for (const r of db.prepare(
    `SELECT DISTINCT COALESCE(numero_externo, numero_b) n FROM ligacoes WHERE sentido = 'S' AND data_hora >= ? AND data_hora < ?`
  ).all(`${de}T00:00:00`, `${data}T00:00:00`)) marcar(r.n);
  return mapa;
}

// AGENDA 2027 (migração 50, decisão do usuário, 2026-12-07): bloqueado = o
// telefone com ligação de SAÍDA no CDR da janela fixa (cdrDe–cdrAte, qualquer
// ramal), o que está na rota do último dia da janela (a lista de hoje, cujo
// CDR pode não ter chegado) e o que já entrou em rota da própria agenda, em
// qualquer data (o mesmo número não volta). Nada por contato: o resto das
// regras de bloqueio não vale aqui.
function bloqueiosAgenda(ag, tipoId) {
  const telefones = new Map();
  const marcar = (t, motivo) => {
    const n = normalizarNumero(t);
    if (n.length < 10) return;
    for (const v of variantes(n)) if (!telefones.has(v)) telefones.set(v, motivo);
  };
  for (const r of db.prepare(
    `SELECT DISTINCT COALESCE(numero_externo, numero_b) n FROM ligacoes WHERE sentido = 'S' AND data_hora BETWEEN ? AND ?`
  ).all(`${ag.cdrDe}T00:00:00`, `${ag.cdrAte}T23:59:59`)) marcar(r.n, "cdr_janela");
  for (const r of db.prepare(
    `SELECT i.telefone FROM rota_itens i JOIN rotas r ON r.id = i.rota_id
     WHERE (r.data = ? OR COALESCE(i.tipo_id, r.tipo_id) = ?) AND i.telefone <> ''`).all(ag.cdrAte, tipoId)) marcar(r.telefone, "rota_agenda");
  return { telefones, contatos: new Map() };
}

// Números (chave) que aparecem em alguma aba de PREFEITURA (qualquer aba sem
// "CM" no nome; órgãos novos fora): no bloco de câmaras, número assim é o da
// prefeitura lançado na planilha da câmara (decisão do usuário, 2026-11-30)
const ehAbaDeCamara = (setor) => / CM( |$)/.test(` ${fimDeAno.normNome(setor)} `);
function chavesDePrefeitura() {
  const s = new Set();
  for (const c of db.prepare(
    `SELECT setor, telefone FROM contatos_ativo WHERE telefone_valido = 1 AND telefone IS NOT NULL
       AND COALESCE(contato_inexistente, 0) = 0 AND COALESCE(linha_oculta, 0) = 0 AND COALESCE(origem, 'planilha') <> 'orgaos_novos'`).all()) {
    if (ehAbaDeCamara(c.setor)) continue;
    const k = chaveTelefone(c.telefone);
    if (k) s.add(k);
  }
  return s;
}

// Estoque de um consultor em cada tipo da fila (elegíveis, um por telefone)
const elegiveisNaFila = (pessoa, fases) => fases.map((f) => elegiveisDe(pessoa, f.candidatos, f.bloqueados));

// FILA CÍCLICA (migração 32): ponto do ciclo do consultor para gerar a data —
// a rota mais recente ANTES dela que gravou o ponteiro. `inicio` = índice em
// `fases` do tipo em que o dia começa; `ciclo` = número da volta. Sem rota
// anterior da fila cíclica: volta 1, primeiro tipo. Tipo do ponteiro que saiu
// da fila → primeiro da fila (decisão do usuário); inativado → o próximo
// ativo depois dele.
function pontoDoCiclo(pessoaId, data, campanha, fases) {
  const r = db.prepare(
    `SELECT ciclo, ciclo_concluido concluido, ponteiro_tipo_id ponteiro FROM rotas
     WHERE pessoa_id = ? AND data < ? AND ciclo IS NOT NULL ORDER BY data DESC LIMIT 1`
  ).get(pessoaId, data);
  if (!r) return { ciclo: 1, inicio: 0 };
  let inicio = fases.findIndex((f) => f.tipo.id === r.ponteiro);
  if (inicio < 0) {
    const ordem = campanha.fila.map((t) => t.id);
    const p = ordem.indexOf(r.ponteiro);
    inicio = p < 0 ? 0 : Math.max(0, fases.findIndex((f) => ordem.indexOf(f.tipo.id) > p));
  }
  return { ciclo: r.ciclo + r.concluido, inicio };
}

// Uma volta pela fila a partir do ponteiro: [k, k+1, …, último, 0, …, k−1]
const voltaDesde = (inicio, n) => Array.from({ length: n }, (_, j) => (inicio + j) % n);

// Gera as rotas que faltam na data (consultor com carteira e sem rota no dia).
// Tudo numa transação: dois consultores da mesma regional nunca recebem o
// mesmo telefone, e uma rota já gerada nunca é tocada.
// FILA CÍCLICA (migração 32, decisão do usuário 2026-10-06; antes, migração
// 31, cada um voltava ao primeiro tipo com estoque e os últimos da fila nunca
// eram alcançados): cada consultor tem um PONTEIRO e anda pela fila a partir
// dele, completando a cota com os tipos seguintes no mesmo dia (dando a volta
// se preciso). No fim, o ponteiro vai para o primeiro tipo da volta que ainda
// tem estoque — elegíveis menos os telefones postos hoje em rota NAQUELE tipo
// e os contatos usados hoje (telefone que um colega pegou hoje em OUTRO tipo
// só está indisponível hoje: não empurra o ponteiro). Passar do último para o
// primeiro = volta concluída (`rotas.ciclo_concluido`). Sem estoque na volta
// inteira, o ponteiro fica e nenhuma volta é registrada. Um telefone por dia
// em todas as rotas; consultores em tipos diferentes intercalam no rodízio.
// Campanha PRÓPRIA (modo prioridade, migração 34): sem ponteiro — todo dia
// começa no 1º tipo da fila e completa com os seguintes só se faltar estoque.
function gerarRotas(data, { usuarioId = null } = {}) {
  if (!RE_DATA.test(String(data || ""))) throw erro("Data inválida — use AAAA-MM-DD.");
  if (!diaUtil(data)) return { data, geradas: 0, itens: 0, motivo: "não é dia útil (fim de semana ou feriado)" };
  return db.transaction(() => {
    const todos = participantes(data);
    if (!todos.length) return { data, geradas: 0, itens: 0, motivo: "sem campanha vigente" };
    const comRota = new Set(db.prepare("SELECT pessoa_id FROM rotas WHERE data = ?").all(data).map((r) => r.pessoa_id));
    const faltam = todos.filter((x) => !comRota.has(x.pessoa.id));
    if (!faltam.length) return { data, geradas: 0, itens: 0, motivo: "nenhuma rota faltando" };
    const viz = vizinhos();
    const cache = new Map();            // tipo id → fase (bloqueios e candidatos calculados uma vez)
    const tomados = new Set();          // telefones (chave) já em alguma rota do dia
    const contatosTomados = new Set();  // tipos com abas em comum não repetem o contato
    const tomadosNoTipo = new Map();    // tipo id → telefones postos hoje em rota naquele tipo
    const noTipo = (id) => tomadosNoTipo.get(id) ?? tomadosNoTipo.set(id, new Set()).get(id);
    // rotas que JÁ existem na data (dia refeito só para um vendedor): um telefone por dia vale com elas também
    for (const i of db.prepare("SELECT i.telefone, i.contato_id c FROM rota_itens i JOIN rotas r ON r.id = i.rota_id WHERE r.data = ?").all(data)) {
      const k = chaveTelefone(i.telefone);
      if (k) tomados.add(k);
      contatosTomados.add(i.c);
    }

    // dois blocos (migração 48): um estado por bloco, mesma pessoa — cada um
    // com a sua cota e a sua fila (tipo do bloco + complemento); a rota junta os
    // dois na gravação, bloco 1 primeiro
    const estados = faltam.flatMap(({ pessoa: p, campanha }) => (campanha.blocos
      ? campanha.blocos.map((b, i) => ({ p, campanha: { ...campanha, fila: b.fila }, bloco: { ...b, indice: i, janelaDias: campanha.janelaDias, janelaComplementoDias: campanha.janelaComplementoDias } }))
      : [{ p, campanha, bloco: null }])
    ).map(({ p, campanha, bloco }) => {
      const fases = fasesDaFila(campanha, data, cache, bloco);
      if (!fases.length) { console.warn(`rota ${data}: ${p.nome} — nenhum tipo ativo na fila "${campanha.nome}"`); return null; }
      const porFase = elegiveisNaFila(p, fases).map((elegiveis) => {
        const pool = new Map();
        for (const c of elegiveis) (pool.get(c.codigo) ?? pool.set(c.codigo, []).get(c.codigo)).push(c);
        for (const lista of pool.values()) lista.sort(ordemNoMunicipio);
        return { pool, elegiveis, n: elegiveis.length };
      });
      const prioridade = campanha.modo === "prioridade";
      const ponto = prioridade ? { ciclo: null, inicio: 0 } : pontoDoCiclo(p.id, data, campanha, fases);
      const volta = voltaDesde(ponto.inicio, fases.length);
      const primeira = volta.find((k) => porFase[k].n > 0) ?? ponto.inicio;
      const tipoRota = fases[primeira].tipo;
      const cota = bloco ? bloco.cota : tipoRota.cota;
      return { pessoa: p, campanha, bloco, cota, fases, prioridade, porFase, ponto, volta, passo: 0, tipoRota, elegiveis: porFase.reduce((t, f) => t + f.n, 0),
        itens: [], ultimo: null, restante: cota + (bloco || campanha.agenda ? 0 : EXTRA_POR_DIA), visitados: new Set(), pool: porFase[ponto.inicio].pool };
    }).filter(Boolean);
    if (!estados.length) return { data, geradas: 0, itens: 0, motivo: "nenhum tipo ativo na fila" };

    // Rota Extra: as extras sem baixa da rota anterior de cada um entram
    // primeiro, dentro da cota — antes de qualquer escolha nova, para nenhum
    // colega pegar o telefone no dia
    const herdaveis = db.prepare(
      `SELECT i.id origem, i.contato_id id, i.tipo_id tipoId, a.telefone, a.setor, a.codigo_ibge codigo
       FROM rota_itens i JOIN contatos_ativo a ON a.id = i.contato_id
       WHERE i.rota_id = (SELECT id FROM rotas WHERE pessoa_id = ? AND data < ? ORDER BY data DESC LIMIT 1)
         AND (SELECT data FROM rotas WHERE id = i.rota_id) <= ?
         AND i.extra = 1 AND i.baixa_metodo IS NULL
         AND NOT EXISTS (SELECT 1 FROM rota_itens x WHERE x.origem_item_id = i.id)
         AND a.telefone_valido = 1 AND a.telefone IS NOT NULL AND COALESCE(a.contato_inexistente, 0) = 0 AND COALESCE(a.linha_oculta, 0) = 0
       ORDER BY i.posicao`
    );
    const encerrado = diaEncerrado();
    for (const s of estados) {
      if (s.bloco || s.campanha.agenda) continue; // dois blocos (migração 48) e agenda 2027 (50): sem Rota Extra, nada a herdar
      const tiposDaFila = new Set(s.fases.map((f) => f.tipo.id));
      for (const c of herdaveis.all(s.pessoa.id, data, encerrado)) {
        const chave = chaveTelefone(c.telefone);
        if (!chave || !tiposDaFila.has(c.tipoId) || tomados.has(chave) || contatosTomados.has(c.id) || s.itens.length >= s.cota) continue;
        tomados.add(chave);
        noTipo(c.tipoId).add(chave);
        contatosTomados.add(c.id);
        s.itens.push({ ...c, chave });
        s.restante--;
        s.ultimo = c.codigo;
      }
    }
    // rodízio: cada um escolhe um município por vez; a ordem gira a cada dia
    const giro = Math.round(new Date(`${data}T12:00:00Z`).getTime() / 864e5) % estados.length;
    const ordem = [...estados.slice(giro), ...estados.slice(0, giro)];

    const livres = (s, m) => s.pool.get(m).filter((c) => !tomados.has(c.chave) && !contatosTomados.has(c.id));
    const pontuar = (s, m) => {
      const l = livres(s, m);
      return [l.filter((c) => !c.ultimo).length, l.length];
    };
    function proximoMunicipio(s) {
      const disponiveis = [...s.pool.keys()].filter((m) => !s.visitados.has(m) && livres(s, m).length);
      if (!disponiveis.length) return null;
      let cands = s.ultimo !== null ? disponiveis.filter((m) => (viz.get(s.ultimo) || []).includes(m)) : [];
      if (!cands.length && s.visitados.size) {
        const fronteira = new Set([...s.visitados].flatMap((v) => viz.get(v) || []));
        cands = disponiveis.filter((m) => fronteira.has(m));
      }
      if (!cands.length) cands = disponiveis;
      return cands
        .map((m) => [m, pontuar(s, m)])
        .sort((a, b) => b[1][0] - a[1][0] || b[1][1] - a[1][1] || a[0] - b[0])[0][0];
    }
    // cada um anda na própria volta; ao esgotar o tipo, passa ao seguinte (o
    // último município continua valendo: o tipo seguinte começa perto de onde
    // o consultor parou)
    let andou = true;
    while (andou) {
      andou = false;
      for (const s of ordem) {
        if (s.restante <= 0 || s.passo >= s.volta.length) continue;
        const k = s.volta[s.passo];
        s.pool = s.porFase[k].pool;
        const m = proximoMunicipio(s);
        andou = true;
        if (m === null) { s.passo++; s.visitados = new Set(); continue; }
        s.visitados.add(m);
        s.ultimo = m;
        for (const c of livres(s, m)) {
          if (s.restante <= 0) break;
          tomados.add(c.chave);
          noTipo(s.fases[k].tipo.id).add(c.chave);
          contatosTomados.add(c.id);
          s.itens.push({ ...c, tipoId: s.fases[k].tipo.id });
          s.restante--;
        }
      }
    }
    // ÓRGÃOS NOVOS (migração 36): bloco separado de NOVOS_POR_DIA itens, todo
    // dia, dos órgãos atribuídos ao vendedor (com ou sem telefone — sem número,
    // a baixa é manual). Bloqueio por CONTATO (30 dias com baixa, 7 sem), mais o
    // telefone dentro do tipo; um telefone por dia em todas as rotas.
    const tipoN = estados.some((s) => s.pessoa.orgaosNovos) ? fimDeAno.tipoNovos() : null;
    if (tipoN) {
      const bN = bloqueiosPara(data, tipoN.tipoId);
      for (const r of db.prepare(
        `SELECT i.contato_id c FROM rota_itens i JOIN rotas r ON r.id = i.rota_id
         WHERE i.extra = 2 AND r.data <> ? AND r.data >= ? AND (i.baixa_metodo IS NOT NULL OR r.data >= ? OR r.data >= ?)`
      ).all(data, somarDias(data, -BLOQUEIO_DIAS), somarDias(data, -BLOQUEIO_SEM_LIGACAO_DIAS), agoraBrasilia().data)) bN.contatos.set(r.c, "rota_novos");
      const candN = db.prepare(
        `SELECT id, telefone, setor, codigo_ibge codigo FROM contatos_ativo
         WHERE origem = 'orgaos_novos' AND pessoa_id = ? AND COALESCE(contato_inexistente, 0) = 0 AND COALESCE(linha_oculta, 0) = 0
         ORDER BY (telefone_valido = 1) DESC, confirmar_antes, uf, municipio_texto, id`);
      for (const s of estados) {
        s.novos = [];
        if (!s.pessoa.orgaosNovos || s.bloco?.indice > 0) continue; // dois blocos: os órgãos novos vão uma vez, no estado do bloco 1
        for (const c of candN.all(s.pessoa.id)) {
          if (s.novos.length >= fimDeAno.NOVOS_POR_DIA) break;
          if (contatosTomados.has(c.id) || bloqueado(bN, c)) continue;
          const chave = c.telefone ? chaveTelefone(c.telefone) : null;
          if (chave && tomados.has(chave)) continue;
          if (chave) tomados.add(chave);
          contatosTomados.add(c.id);
          s.novos.push({ ...c, tipoId: tipoN.tipoId });
        }
      }
    }
    // ponteiro para o próximo dia e volta concluída (só fila cíclica)
    for (const s of estados) {
      if (s.prioridade) { s.ponteiro = null; s.concluiu = 0; continue; }
      const resta = (k) => s.porFase[k].elegiveis.some((c) => !noTipo(s.fases[k].tipo.id).has(c.chave) && !contatosTomados.has(c.id));
      const proximo = s.volta.find(resta);
      s.ponteiro = s.fases[proximo ?? s.ponto.inicio].tipo.id;
      s.concluiu = proximo !== undefined && proximo < s.ponto.inicio ? 1 : 0;
    }

    const agora = new Date().toISOString();
    const insRota = db.prepare(
      `INSERT INTO rotas (pessoa_id, data, campanha_id, tipo_id, setores_json, cota, elegiveis, gerada_em, gerada_por, ciclo, ponteiro_tipo_id, ciclo_concluido, extra)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    const insItem = db.prepare(
      "INSERT INTO rota_itens (rota_id, contato_id, posicao, telefone, setor, codigo_ibge, tipo_id, extra, origem_item_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
    );
    // setores_json = a fila NA geração (cada setor com o tipo de onde vem)
    const setoresFila = (s) => JSON.stringify(s.fases.flatMap((f) => f.tipo.setores.map((x) => ({ ...x, tipoId: f.tipo.id, tipo: f.tipo.nome }))));
    let itens = 0;
    const curtas = [];
    const complementos = [];
    // uma rota por pessoa: com dois blocos (migração 48), os estados da mesma
    // pessoa viram UMA rota — bloco 1 nas posições 1–25, bloco 2 depois, cota =
    // soma (50, todas obrigatórias), sem Rota Extra (rotas.extra = 0)
    const grupos = new Map();
    for (const s of estados) (grupos.get(s.pessoa.id) ?? grupos.set(s.pessoa.id, []).get(s.pessoa.id)).push(s);
    for (const grupo of grupos.values()) {
      const s = grupo[0];
      const blocos = !!s.bloco;
      const semExtra = blocos || !!s.campanha.agenda;
      const cota = grupo.reduce((t, x) => t + x.cota, 0);
      const doDia = grupo.flatMap((x) => x.itens);
      const setores = [...new Map(grupo.flatMap((x) => JSON.parse(setoresFila(x))).map((x) => [`${x.tipoId}|${x.uf}|${x.setor}`, x])).values()];
      const rotaId = insRota.run(s.pessoa.id, data, s.campanha.id, blocos ? s.bloco.tipoId : s.tipoRota.id, JSON.stringify(setores), cota,
        grupo.reduce((t, x) => t + x.elegiveis, 0), agora, usuarioId, s.ponto.ciclo, s.ponteiro, s.concluiu, semExtra ? 0 : EXTRA_POR_DIA).lastInsertRowid;
      // depois da cota, extra (opcional) — com dois blocos não há extra
      doDia.forEach((c, i) => insItem.run(rotaId, c.id, i + 1, c.telefone, c.setor, c.codigo, c.tipoId, !semExtra && i >= cota ? 1 : 0, c.origem ?? null));
      // órgãos novos: posições 1001…, extra = 2 (fora das obrigatórias, da Extra, da TV e do prêmio)
      const novos = grupo.flatMap((x) => x.novos || []);
      novos.forEach((c, i) => insItem.run(rotaId, c.id, 1001 + i, c.telefone || "", c.setor, c.codigo, c.tipoId, 2, null));
      itens += doDia.length + novos.length;
      if (doDia.length < cota) curtas.push(`${s.pessoa.nome} ${doDia.length}/${cota}`);
      if (blocos) for (const x of grupo) {
        const n = x.itens.filter((c) => c.tipoId !== x.bloco.tipoId).length;
        if (n) complementos.push(`${s.pessoa.nome} ${x.bloco.nome} +${n}`);
      }
    }
    if (complementos.length) console.log(`rota ${data}: blocos completados com o complemento — ${complementos.join(", ")}`);
    const voltas = estados.filter((s) => s.concluiu).map((s) => `${s.pessoa.nome} (volta ${s.ponto.ciclo})`);
    if (voltas.length) console.log(`rota ${data}: volta da fila concluída — ${voltas.join(", ")}`);
    const campanhas = [...new Set(estados.map((s) => (s.prioridade ? `${s.pessoa.nome}: ${s.campanha.nome}` : s.campanha.nome)))];
    return { data, campanha: campanhas.join(" | "), geradas: grupos.size, itens, curtas, voltas };
  })();
}

// Tique (a cada 5 min e no boot): hoje, se for dia útil e faltar rota, e os
// próximos dias úteis da antecedência (datasDevidas), em ordem; depois, o
// encaixe das extras do dia que acabou
function garantirRotas() {
  const feitas = [];
  // ROTA FINALIZAÇÃO DE ANO (2026-11-10): com o plano publicado, o período
  // inteiro (dias úteis de hoje a 15/12) é gerado de uma vez, em ordem — não
  // só a antecedência
  // AGENDA 2027 (migração 50): também os dias úteis da agenda, de uma vez
  const datas = [...new Set([...datasDevidas(), ...fimDeAno.datasDoPeriodo(), ...fimDeAno.datasDaAgenda()])].sort();
  for (const d of datas) {
    try {
      const r = gerarRotas(d);
      if (r.geradas) {
        console.log(`rota: ${r.geradas} rota(s) de ${r.campanha} geradas para ${d} — ${r.itens} item(ns)` +
          (r.curtas.length ? `; curtas: ${r.curtas.join(", ")}` : ""));
        feitas.push(r);
      }
    } catch (err) {
      console.error(`✖  rota: falha ao gerar ${d}:`, err.message || err);
    }
  }
  try {
    encaixarExtras();
  } catch (err) {
    console.error("✖  rota: falha ao encaixar as extras:", err.message || err);
  }
  return feitas;
}

// ENCAIXE DAS EXTRAS (decisão do usuário, 2026-10-28): com a rota seguinte já
// gerada, as extras sem baixa do último dia encerrado entram por cima nela —
// nas primeiras posições, dentro da cota, na ordem em que estavam. Os itens da
// rota seguinte descem: o que passa da cota vira extra, e o que passa de cota +
// extra sem baixa sai (nunca foi trabalhado; o telefone volta a ficar livre).
// Mesmas condições da herança na geração: tipo na fila da rota seguinte,
// contato apto, telefone em nenhuma rota daquela data e contato fora dela.
// Roda uma vez por dia encerrado (`configuracoes.rota_extras_encaixadas_ate`);
// a extra já herdada (tem item com origem nela) nunca entra duas vezes.
function encaixarExtras() {
  const dia = db.prepare("SELECT MAX(data) d FROM rotas WHERE data <= ?").get(diaEncerrado())?.d;
  if (!dia) return null;
  const feito = db.prepare("SELECT valor FROM configuracoes WHERE chave = 'rota_extras_encaixadas_ate'").get()?.valor;
  if (feito && feito >= dia) return null;
  return db.transaction(() => {
    const pendentes = db.prepare(
      `SELECT i.id origem, i.contato_id id, i.tipo_id tipoId, a.telefone, a.setor, a.codigo_ibge codigo
       FROM rota_itens i JOIN contatos_ativo a ON a.id = i.contato_id
       WHERE i.rota_id = ? AND i.extra = 1 AND i.baixa_metodo IS NULL
         AND NOT EXISTS (SELECT 1 FROM rota_itens x WHERE x.origem_item_id = i.id)
         AND a.telefone_valido = 1 AND a.telefone IS NOT NULL AND COALESCE(a.contato_inexistente, 0) = 0 AND COALESCE(a.linha_oculta, 0) = 0
       ORDER BY i.posicao`
    );
    const resumo = [];
    for (const r of db.prepare("SELECT r.id, r.pessoa_id pessoaId, p.nome FROM rotas r JOIN pessoas p ON p.id = r.pessoa_id WHERE r.data = ?").all(dia)) {
      const alvo = db.prepare("SELECT id, data, cota, extra, setores_json FROM rotas WHERE pessoa_id = ? AND data > ? ORDER BY data LIMIT 1").get(r.pessoaId, dia);
      if (!alvo) continue; // sem rota seguinte ainda: a geração dela herda (o dia já acabou)
      if (alvo.extra === 0) continue; // dois blocos (migração 48): sem Rota Extra, nada entra por cima
      const tiposDaFila = new Set(JSON.parse(alvo.setores_json).map((x) => x.tipoId).filter(Boolean));
      const tomados = new Set(db.prepare("SELECT i.telefone FROM rota_itens i JOIN rotas x ON x.id = i.rota_id WHERE x.data = ?")
        .all(alvo.data).map((i) => chaveTelefone(i.telefone)));
      const naRota = new Set(db.prepare("SELECT contato_id c FROM rota_itens WHERE rota_id = ?").all(alvo.id).map((i) => i.c));
      const entram = [];
      for (const c of pendentes.all(r.id)) {
        const chave = chaveTelefone(c.telefone);
        if (!chave || !tiposDaFila.has(c.tipoId) || tomados.has(chave) || naRota.has(c.id) || entram.length >= alvo.cota) continue;
        tomados.add(chave);
        naRota.add(c.id);
        entram.push(c);
      }
      if (!entram.length) continue;
      // órgãos novos (extra = 2) ficam fora do encaixe: posições e bloco próprios
      db.prepare("UPDATE rota_itens SET posicao = posicao + ? WHERE rota_id = ? AND extra <> 2").run(entram.length, alvo.id);
      const ins = db.prepare(
        "INSERT INTO rota_itens (rota_id, contato_id, posicao, telefone, setor, codigo_ibge, tipo_id, extra, origem_item_id) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?)");
      entram.forEach((c, i) => ins.run(alvo.id, c.id, i + 1, c.telefone, c.setor, c.codigo, c.tipoId, c.origem));
      const sairam = db.prepare("DELETE FROM rota_itens WHERE rota_id = ? AND posicao > ? AND baixa_metodo IS NULL AND extra <> 2")
        .run(alvo.id, alvo.cota + (alvo.extra ?? EXTRA_POR_DIA)).changes;
      // posições contíguas de novo (se um item com baixa ficou depois do corte) e extra = depois da cota
      db.prepare(
        `UPDATE rota_itens SET posicao = (SELECT COUNT(*) FROM rota_itens y WHERE y.rota_id = rota_itens.rota_id AND y.extra <> 2 AND y.posicao <= rota_itens.posicao)
         WHERE rota_id = ? AND extra <> 2`).run(alvo.id);
      db.prepare("UPDATE rota_itens SET extra = (posicao > ?) WHERE rota_id = ? AND extra <> 2").run(alvo.cota, alvo.id);
      resumo.push(`${r.nome} ${entram.length} → ${alvo.data}${sairam ? ` (${sairam} extra(s) saíram)` : ""}`);
    }
    db.prepare(
      `INSERT INTO configuracoes (chave, valor) VALUES ('rota_extras_encaixadas_ate', ?)
       ON CONFLICT(chave) DO UPDATE SET valor = excluded.valor`).run(dia);
    if (resumo.length) console.log(`rota: extras de ${dia} sem baixa encaixadas na rota seguinte — ${resumo.join(", ")}`);
    return { dia, resumo };
  })();
}

// ---------- baixa ----------

// Pelo CDR: ligação de SAÍDA do dono da rota para o número do item, no dia da
// rota. Várias ligações: vale a atendida, senão a última. Reprocessável (CDR
// reimportado refaz as baixas 'cdr'); baixa manual só ganha a evidência.
function baixarPeloCdr() {
  const t0 = Date.now();
  // item herdado de uma extra (migração 35): vale também a ligação no dia da extra
  const itens = db.prepare(
    `SELECT i.id, i.telefone, i.baixa_metodo metodo, i.ligacao_id ligacao, i.extra, r.pessoa_id pessoa, r.data, ro.data origemData
     FROM rota_itens i JOIN rotas r ON r.id = i.rota_id
       LEFT JOIN rota_itens o ON o.id = i.origem_item_id LEFT JOIN rotas ro ON ro.id = o.rota_id
     WHERE i.baixa_metodo IS NULL OR i.baixa_metodo = 'cdr' OR (i.baixa_metodo = 'manual' AND i.ligacao_id IS NULL)`
  ).all();
  if (!itens.length) return { itens: 0, baixadas: 0, porBloco: { base: 0, extra: 0, novos: 0 }, ms: Date.now() - t0 };
  const datas = itens.flatMap((i) => (i.origemData ? [i.data, i.origemData] : [i.data])).sort();
  const indice = new Map();
  for (const l of db.prepare(
    `SELECT id, pessoa_id, data_hora, numero_b, atendida FROM ligacoes
     WHERE sentido = 'S' AND pessoa_id IS NOT NULL AND data_hora BETWEEN ? AND ?`).all(`${datas[0]}T00:00:00`, `${datas[datas.length - 1]}T23:59:59`)) {
    const n = normalizarNumero(l.numero_b);
    if (n.length < 10) continue;
    const k = `${l.pessoa_id}|${l.data_hora.slice(0, 10)}|${n}`;
    (indice.get(k) ?? indice.set(k, []).get(k)).push(l);
  }
  const marcarCdr = db.prepare("UPDATE rota_itens SET baixa_em = ?, baixa_metodo = 'cdr', ligacao_id = ?, atendida = ?, baixa_usuario_id = NULL WHERE id = ?");
  const limpar = db.prepare("UPDATE rota_itens SET baixa_em = NULL, baixa_metodo = NULL, ligacao_id = NULL, atendida = NULL WHERE id = ?");
  const evidencia = db.prepare("UPDATE rota_itens SET ligacao_id = ?, atendida = ? WHERE id = ?");
  let baixadas = 0;
  const porBloco = { base: 0, extra: 0, novos: 0 }; // baixas NOVAS nesta rodada: 45 obrigatórias · Extra · órgãos novos
  db.transaction(() => {
    for (const i of itens) {
      const dias = i.origemData ? [i.data, i.origemData] : [i.data];
      const ligs = variantes(normalizarNumero(i.telefone)).flatMap((v) => dias.flatMap((d) => indice.get(`${i.pessoa}|${d}|${v}`) || []));
      const l = ligs.sort((a, b) => b.atendida - a.atendida || b.data_hora.localeCompare(a.data_hora))[0];
      if (i.metodo === "manual") { if (l) evidencia.run(l.id, l.atendida, i.id); continue; }
      if (l) {
        if (i.ligacao !== l.id) {
          marcarCdr.run(l.data_hora, l.id, l.atendida, i.id);
          baixadas++;
          if (!i.metodo) porBloco[i.extra === 2 ? "novos" : i.extra ? "extra" : "base"]++;
        }
      } else if (i.metodo === "cdr") {
        limpar.run(i.id);
      }
    }
  })();
  return { itens: itens.length, baixadas, porBloco, ms: Date.now() - t0 };
}

// Retrato das rotas nos dias cobertos por um arquivo do CDR (relatório da
// importação, 2026-11-10): por bloco (45 obrigatórias · Extra · órgãos novos),
// quantos itens, com baixa pelo PABX, manual e PENDENTES — separando o
// pendente COM telefone (não houve ligação para o número: não ligou) do órgão
// novo SEM telefone cadastrado (o CDR não tem como casar; vale a anotação do
// vendedor). Por vendedor e dia, as ligações de SAÍDA para número que não está
// em contato nenhum da base (classe desconhecida) e não deram baixa em item:
// é o "ligou, mas o número não está cadastrado".
function resumoBaixasCdr(de, ate) {
  if (!de || !ate) return null;
  const hoje = agoraBrasilia().data;
  if (ate > hoje) ate = hoje;
  const vazio = () => ({ itens: 0, cdr: 0, manual: 0, pendentesComTelefone: 0, pendentesSemTelefone: 0 });
  const total = { base: vazio(), extra: vazio(), novos: vazio() };
  const porPessoaDia = new Map();
  for (const i of db.prepare(
    `SELECT r.pessoa_id pessoaId, p.nome, r.data, i.extra, i.baixa_metodo metodo, i.telefone
     FROM rota_itens i JOIN rotas r ON r.id = i.rota_id JOIN pessoas p ON p.id = r.pessoa_id
     WHERE r.data BETWEEN ? AND ?`).all(de, ate)) {
    const b = i.extra === 2 ? "novos" : i.extra ? "extra" : "base";
    const k = `${i.pessoaId}|${i.data}`;
    const linha = porPessoaDia.get(k) ??
      porPessoaDia.set(k, { pessoaId: i.pessoaId, nome: i.nome, data: i.data, base: vazio(), extra: vazio(), novos: vazio(), ligacoesForaDaBase: 0 }).get(k);
    for (const alvo of [total[b], linha[b]]) {
      alvo.itens++;
      if (i.metodo === "cdr") alvo.cdr++;
      else if (i.metodo === "manual") alvo.manual++;
      else if (chaveTelefone(i.telefone)) alvo.pendentesComTelefone++;
      else alvo.pendentesSemTelefone++;
    }
  }
  for (const l of db.prepare(
    `SELECT l.pessoa_id pessoaId, substr(l.data_hora, 1, 10) data, COUNT(*) n FROM ligacoes l
     WHERE l.sentido = 'S' AND l.pessoa_id IS NOT NULL AND l.classe = 'desconhecida' AND l.data_hora BETWEEN ? AND ?
       AND NOT EXISTS (SELECT 1 FROM rota_itens i WHERE i.ligacao_id = l.id)
     GROUP BY l.pessoa_id, data`).all(`${de}T00:00:00`, `${ate}T23:59:59`)) {
    const linha = porPessoaDia.get(`${l.pessoaId}|${l.data}`);
    if (linha) linha.ligacoesForaDaBase = l.n;
  }
  const linhas = [...porPessoaDia.values()].sort((a, b) => a.data.localeCompare(b.data) || a.nome.localeCompare(b.nome));
  return { de, ate, total, porPessoaDia: linhas, ligacoesForaDaBase: linhas.reduce((s, x) => s + x.ligacoesForaDaBase, 0) };
}

// Manual: registrar contato (qualquer canal) num contato que está numa rota
// do dia do registro dá baixa no item — e no item que herdou essa extra na
// rota seguinte (migração 35)
function baixarPorRegistro(contatoId, dia, usuarioId) {
  return db.prepare(
    `UPDATE rota_itens SET baixa_em = ?, baixa_metodo = 'manual', baixa_usuario_id = ?
     WHERE contato_id = ? AND baixa_metodo IS NULL AND (rota_id IN (SELECT id FROM rotas WHERE data = ?)
       OR origem_item_id IN (SELECT o.id FROM rota_itens o JOIN rotas r ON r.id = o.rota_id WHERE o.contato_id = ? AND r.data = ?))`
  ).run(new Date().toISOString(), usuarioId, Number(contatoId), dia, Number(contatoId), dia).changes;
}

// Desfazer baixa MANUAL (engano). O registro no histórico do contato continua.
function desfazerBaixa(itemId, escopo) {
  const item = itemVisivel(itemId, escopo);
  if (item.baixa_metodo !== "manual") throw erro("Só a baixa manual pode ser desfeita — a do CDR vem da ligação.");
  db.prepare("UPDATE rota_itens SET baixa_em = NULL, baixa_metodo = NULL, baixa_usuario_id = NULL, ligacao_id = NULL, atendida = NULL WHERE id = ?").run(item.id);
  baixarPeloCdr();
  return itemDaTela(item.id);
}

function itemVisivel(itemId, escopo) {
  const item = db.prepare("SELECT i.*, r.pessoa_id FROM rota_itens i JOIN rotas r ON r.id = i.rota_id WHERE i.id = ?").get(Number(itemId));
  if (!item || (escopo && item.pessoa_id !== escopo.pessoaId)) throw erro("Item de rota não encontrado.", 404);
  return item;
}

// ---------- telas ----------

const SQL_ITEM = `SELECT i.id, i.contato_id contatoId, i.posicao, i.setor, i.baixa_em baixaEm, i.baixa_metodo baixaMetodo,
    i.atendida, l.data_hora ligacaoEm, l.tempo_conversa_seg conversaSeg, l.evento_falha eventoFalha,
    COALESCE(NULLIF(u.nome, ''), u.login) baixaPor, i.tipo_id tipoId, t.nome tipoNome, i.extra, i.origem_item_id origemItemId
  FROM rota_itens i LEFT JOIN ligacoes l ON l.id = i.ligacao_id LEFT JOIN usuarios u ON u.id = i.baixa_usuario_id
    LEFT JOIN rota_tipos t ON t.id = i.tipo_id`;
const itemDaTela = (id) => db.prepare(`${SQL_ITEM} WHERE i.id = ?`).get(Number(id));

// Progresso = só os itens da cota; a Rota Extra (migração 35) vem à parte e
// nunca conta contra ninguém
function progressoDe(todos, cota) {
  const itens = todos.filter((i) => !i.extra);
  const extras = todos.filter((i) => i.extra === 1);
  const novos = todos.filter((i) => i.extra === 2); // órgãos novos (migração 36): indicador próprio
  const feitas = itens.filter((i) => i.baixaMetodo).length;
  return {
    novos: { itens: novos.length, feitas: novos.filter((i) => i.baixaMetodo).length, atendidas: novos.filter((i) => i.atendida === 1).length },
    cota, itens: itens.length, feitas,
    atendidas: itens.filter((i) => i.atendida === 1).length,
    manuais: itens.filter((i) => i.baixaMetodo === "manual").length,
    pelaCdr: itens.filter((i) => i.baixaMetodo === "cdr").length,
    pendentes: itens.length - feitas,
    extra: { itens: extras.length, feitas: extras.filter((i) => i.baixaMetodo).length, atendidas: extras.filter((i) => i.atendida === 1).length },
  };
}

// Rota de um consultor num dia, com as linhas no formato da aba Trabalho.
// Vendedor: só a própria (outra pessoa = 404). Admin sem pessoa: a primeira
// rota do dia.
function rotaDoDia({ data, pessoaId }, usuario, escopo) {
  const { data: hoje } = agoraBrasilia();
  data = data || hoje;
  if (!RE_DATA.test(data)) throw erro("Data inválida — use AAAA-MM-DD.");
  garantirRotas();
  const pessoas = db.prepare(
    `SELECT r.pessoa_id id, p.nome FROM rotas r JOIN pessoas p ON p.id = r.pessoa_id WHERE r.data = ? ORDER BY p.nome`
  ).all(data);
  if (escopo) {
    if (pessoaId && Number(pessoaId) !== escopo.pessoaId) throw erro("Rota não encontrada.", 404);
    pessoaId = escopo.pessoaId;
  } else if (!pessoaId) {
    pessoaId = pessoas[0]?.id ?? null;
  }
  const datas = db.prepare(
    `SELECT DISTINCT data FROM rotas WHERE (? IS NULL OR pessoa_id = ?) ORDER BY data DESC LIMIT 90`
  ).all(escopo ? escopo.pessoaId : null, escopo ? escopo.pessoaId : null).map((r) => r.data);
  const base = {
    data, hoje, proximaGeracao: proximoDiaUtil(hoje), datas, devidas: datasDevidas(), antecedencia: antecedencia(),
    pessoas: escopo ? null : pessoas,
    campanha: pessoaId ? campanhaDaPessoa(data, pessoaId) : (participantes(data)[0]?.campanha ?? campanhaVigente(data)),
  };
  const rota = pessoaId
    ? db.prepare(
        `SELECT r.id, r.pessoa_id pessoaId, p.nome, r.data, r.cota, r.elegiveis, r.gerada_em geradaEm, t.nome tipo, r.setores_json, r.campanha_id campanhaId, r.extra, r.tipo_id tipoId
         FROM rotas r JOIN pessoas p ON p.id = r.pessoa_id JOIN rota_tipos t ON t.id = r.tipo_id
         WHERE r.pessoa_id = ? AND r.data = ?`).get(Number(pessoaId), data)
    : null;
  if (!rota) return { ...base, rota: null, contatos: null };
  const itens = db.prepare(`${SQL_ITEM} WHERE i.rota_id = ? ORDER BY i.posicao`).all(rota.id);
  const contatos = require("./prospeccao.js").payloadContatos(itens.map((i) => i.contatoId), usuario, escopo);
  rota.setores = JSON.parse(rota.setores_json);
  delete rota.setores_json;
  // turmas que o vendedor oferece nesta rota (as dos tipos da fila da campanha
  // da rota), em ordem de data — a tela destaca a próxima a partir da data da rota
  const camp = comFila(db.prepare(`${SQL_CAMPANHA} WHERE c.id = ?`).get(rota.campanhaId));
  const turmas = new Map();
  // Agenda 2027 (migração 50): a célula do plano não vale; o setor de cada linha é o que importa
  const ag = fimDeAno.agendaEm(rota.data);
  rota.agenda = ag && rota.tipoId === ag.tipoId ? { cota: ag.cota, desde: ag.desde, ate: ag.ate, cdrDe: ag.cdrDe, cdrAte: ag.cdrAte } : null;
  if (rota.agenda) {
    rota.planoCurso = { curso: "Agenda 2027", turma: null, setor: "todos os setores — o da linha" };
    rota.finalizacaoDeAno = true;
    rota.blocos = null;
  } else if (camp?.modo === "plano") {
    // fim de ano: o curso do dia (plano) primeiro, depois os cursos dos itens que completaram a cota
    // dois blocos (migração 48): os blocos no lugar do curso do dia (as células do plano não valem)
    const blocosDia = fimDeAno.blocosEm(rota.data);
    const dia = blocosDia ? null : fimDeAno.planoDoDia(rota.pessoaId, rota.data);
    rota.planoCurso = blocosDia
      ? { curso: blocosDia.blocos.map((b) => `${b.nome} (${b.cota})`).join(" + "), turma: null, setor: blocosDia.blocos.map((b) => b.publico).join(" · ") }
      : dia?.curso ? { curso: dia.curso.curso, turma: dia.curso.turma, setor: dia.curso.setor } : null;
    rota.finalizacaoDeAno = true;
    // só exibição (texto da tela): os blocos do dia, na ordem das posições
    rota.blocos = blocosDia ? blocosDia.blocos.map((b) => ({ nome: b.nome, cota: b.cota, publico: b.publico })) : null;
    const ids = [...new Set([dia?.tipoId, ...itens.filter((i) => i.extra !== 2).map((i) => i.tipoId)].filter(Boolean))];
    for (const id of ids) for (const x of lerTipo(id)?.turmas || []) turmas.set(`${x.data}|${x.curso}`, x);
    // órgãos novos: o curso a oferecer sai dos "cursos aderentes" da planilha
    const cursoDe = db.prepare("SELECT curso FROM contatos_ativo WHERE id = ?");
    for (const i of itens) if (i.extra === 2) i.oferta = blocosDia ? { curso: blocosDia.ofertaOrgaos, turma: null, aberto: true } : fimDeAno.ofertaOrgao(cursoDe.get(i.contatoId)?.curso, rota.data);
  } else for (const t of camp?.fila || []) for (const x of t.turmas) turmas.set(`${x.data}|${x.curso}`, x);
  rota.turmas = [...turmas.values()].sort((a, b) => a.data.localeCompare(b.data));
  rota.campanha = camp?.nome ?? null;
  // tipos da fila que entraram nesta rota, na ordem dos itens
  rota.tipos = [...new Map(itens.filter((i) => i.tipoId).map((i) => [i.tipoId, i.tipoNome])).values()];
  return { ...base, rota: { ...rota, itens, progresso: progressoDe(itens, rota.cota) }, contatos };
}

// Sobreposição: quantos contatos da campanha (regionais com carteira) têm o
// telefone igual ao de algum contato de OUTRO setor — o tamanho do "número
// geral da prefeitura", para o admin escolher a próxima campanha sabendo.
function sobreposicao(tipo) {
  const comCarteira = new Set(db.prepare("SELECT regional_id r FROM carteiras").all().map((c) => c.r));
  const daCampanha = carregarCandidatos(tipo.setores).filter((c) => comCarteira.has(c.regional));
  const doTipo = new Set(tipo.setores.map((s) => `${s.uf}|${s.setor}`));
  const outros = new Map(); // variante → Set("UF setor")
  for (const r of db.prepare("SELECT uf, setor, telefone FROM contatos_ativo WHERE telefone IS NOT NULL").all()) {
    if (doTipo.has(`${r.uf}|${r.setor}`)) continue;
    const n = normalizarNumero(r.telefone);
    if (n.length < 10) continue;
    for (const v of variantes(n)) (outros.get(v) ?? outros.set(v, new Set()).get(v)).add(`${r.uf} ${r.setor}`);
  }
  const porSetor = new Map();
  const telefones = new Set(), telefonesCompartilhados = new Set();
  let compartilham = 0;
  for (const c of daCampanha) {
    telefones.add(c.chave);
    const setores = new Set(variantes(normalizarNumero(c.telefone)).flatMap((v) => [...(outros.get(v) || [])]));
    if (!setores.size) continue;
    compartilham++;
    telefonesCompartilhados.add(c.chave);
    for (const s of setores) porSetor.set(s, (porSetor.get(s) || 0) + 1);
  }
  return {
    tipo: tipo.nome, contatos: daCampanha.length, compartilham,
    telefones: telefones.size, telefonesCompartilhados: telefonesCompartilhados.size,
    porSetor: [...porSetor].map(([setor, contatos]) => ({ setor, contatos })).sort((a, b) => b.contatos - a.contatos).slice(0, 12),
  };
}

// ---------- painel do admin ----------

// TV: progresso da rota de HOJE (Brasília) por consultor. Mesmo corte das
// outras telas (consultor ativo com entra_tv = 1). Percentual = feitas ÷ itens
// da rota (decisão do usuário, 2026-10-01): rota curta — estoque acabou — fecha
// 100% com os itens que recebeu, e a TV mostra o selo com a cota. Sem campanha
// vigente hoje ou sem rota com itens, `ativa = false` e a tela sai da rotação.
function progressoTv() {
  const { data } = agoraBrasilia();
  const campanha = campanhaVigente(data);
  const porPessoa = db.prepare(
    `SELECT r.id, p.nome, r.cota, t.nome tipo FROM rotas r JOIN pessoas p ON p.id = r.pessoa_id JOIN rota_tipos t ON t.id = r.tipo_id
     WHERE r.data = ? AND p.tipo = 'consultor' AND p.ativo = 1 AND p.entra_tv = 1 ORDER BY p.nome`
  ).all(data).map((r) => {
    const pr = progressoDe(db.prepare(`${SQL_ITEM} WHERE i.rota_id = ?`).all(r.id), r.cota);
    return {
      nome: r.nome, tipo: r.tipo, cota: pr.cota, itens: pr.itens, feitas: pr.feitas, atendidas: pr.atendidas,
      pct: pr.itens ? Math.floor((pr.feitas / pr.itens) * 100) : null, curta: pr.itens < pr.cota,
    };
  });
  // campanhas próprias (migração 34): a geral pode estar encerrada e haver rota
  const ativa = porPessoa.some((p) => p.itens > 0) && (!!campanha?.tipoId || participantes(data).length > 0);
  return { data, campanha: campanha?.tipoId ? campanha.nome : null, ativa, porPessoa };
}

// Rotas da SEMANA por consultor (telas STATUS, SEMANA e RANKING da TV):
// um registro por rota com itens e feitas. Feita = baixa pelo CDR ou manual.
// Semana corrente de Brasília, de segunda até hoje.
function rotasDaSemanaTv() {
  const { data: ate } = agoraBrasilia();
  const semanaDe = somarDias(ate, -((new Date(`${ate}T12:00:00Z`).getUTCDay() + 6) % 7));
  return db.prepare(
    // só os itens da cota: a Rota Extra não entra no "rota 100%" nem no prêmio
    `SELECT p.nome, r.data, r.cota, COALESCE(SUM(i.extra = 0), 0) itens, COALESCE(SUM(i.extra = 0 AND i.baixa_metodo IS NOT NULL), 0) feitas,
            COALESCE(SUM(i.extra = 0 AND i.atendida = 1), 0) atendidas, COALESCE(SUM(i.extra = 1 AND i.baixa_metodo IS NOT NULL), 0) extrasFeitas
     FROM rotas r JOIN pessoas p ON p.id = r.pessoa_id LEFT JOIN rota_itens i ON i.rota_id = r.id
     WHERE r.data BETWEEN ? AND ? AND p.tipo = 'consultor' AND p.ativo = 1 AND p.entra_tv = 1
     GROUP BY r.id ORDER BY r.data`
  ).all(semanaDe, ate);
}

// Estoque das filas para a data da próxima geração: por consultor, o setor em
// que ele está (fila cíclica: o ponteiro; campanha própria: o 1º tipo com
// estoque — o principal antes do complemento), dias no setor atual e na fila
// inteira (Σ telefones do tipo ÷ cota do tipo); por regional, o total da fila
// GERAL (só quem está nela tem regional). Telefone que aparece em dois tipos
// conta nos dois: entre tipos o bloqueio é por contato, então são duas ligações.
function estoqueDaFila(data) {
  const cache = new Map();
  const porPessoa = participantes(data).map((x) => {
    const fases = fasesDaFila(x.campanha, data, cache);
    return { ...x, fases, porFase: elegiveisNaFila(x.pessoa, fases) };
  }).filter((x) => x.fases.length);
  if (!porPessoa.length) return null;

  // por tipo (todas as filas): telefones distintos entre os vendedores do tipo
  const tipos = new Map();
  for (const x of porPessoa) {
    x.fases.forEach((f, k) => {
      const t = tipos.get(f.tipo.id) ?? tipos.set(f.tipo.id, { tipo: f.tipo, chaves: new Set(), consultores: 0 }).get(f.tipo.id);
      t.consultores++;
      for (const c of x.porFase[k]) t.chaves.add(c.chave);
    });
  }
  const fila = [...tipos.values()].map((t) => ({ id: t.tipo.id, nome: t.tipo.nome, cota: t.tipo.cota, telefones: t.chaves.size,
    diasEquipe: t.chaves.size / (t.tipo.cota * t.consultores) }));

  // regionais: só a fila GERAL (carteiras)
  const globais = porPessoa.filter((x) => x.pessoa.regionais);
  let porRegional = [];
  const orfaos = new Set();
  if (globais.length) {
    const fases = globais[0].fases;
    const carteiras = db.prepare(
      `SELECT c.regional_id regional, c.pessoa_id pessoa, c.papel, p.nome FROM carteiras c JOIN pessoas p ON p.id = c.pessoa_id
       WHERE p.tipo = 'consultor' AND p.ativo = 1`).all().filter((c) => globais.some((x) => x.pessoa.id === c.pessoa));
    const regionais = new Map();
    for (const r of db.prepare("SELECT id, uf, sigla, nome FROM regionais").all()) {
      regionais.set(r.id, { ...r, titular: null, apoios: [], telefones: fases.map(() => new Set()), universo: fases.map(() => new Set()) });
    }
    for (const c of carteiras) {
      const r = regionais.get(c.regional);
      if (c.papel === "titular") r.titular = c.nome; else r.apoios.push(c.nome);
    }
    const comCarteira = new Set(carteiras.map((c) => c.regional));
    const donos = new Map();
    for (const c of carteiras) (donos.get(c.regional) ?? donos.set(c.regional, new Set()).get(c.regional)).add(c.pessoa);
    fases.forEach((f, k) => {
      for (const x of globais) for (const c of x.porFase[k]) regionais.get(c.regional)?.telefones[k].add(c.chave);
      for (const c of f.candidatos) {
        if (!comCarteira.has(c.regional)) continue;
        regionais.get(c.regional).universo[k].add(c.chave);
        if (c.pessoaId !== null && !donos.get(c.regional).has(c.pessoaId)) orfaos.add(c.id);
      }
    });
    porRegional = [...regionais.values()].filter((r) => comCarteira.has(r.id)).map((r) => {
      const vinculados = (r.titular ? 1 : 0) + r.apoios.length;
      const tel = r.telefones.map((t) => t.size);
      return { id: r.id, uf: r.uf, sigla: r.sigla, titular: r.titular, apoios: r.apoios,
        universo: r.universo.reduce((t, u) => t + u.size, 0), telefones: tel.reduce((a, b) => a + b, 0),
        porTipo: fases.map((f, k) => ({ nome: f.tipo.nome, telefones: tel[k] })),
        dias: vinculados ? fases.reduce((t, f, k) => t + tel[k] / (f.tipo.cota * vinculados), 0) : 0 };
    }).sort((a, b) => a.uf.localeCompare(b.uf) || a.dias - b.dias);
  }

  const nomesCampanhas = [...new Set(porPessoa.map((x) => x.campanha.nome))];
  const primeira = porPessoa[0].fases[0];
  return {
    data, tipo: nomesCampanhas.join(" | "), cota: primeira.tipo.cota,
    fila,
    telefones: fila.reduce((t, f) => t + f.telefones, 0),
    diasEquipe: fila.reduce((t, f) => t + f.diasEquipe, 0),
    // setor atual = onde a próxima rota começa; fila cíclica: o ponteiro,
    // pulando tipo sem estoque, e dias para fechar a volta = do setor atual até
    // o último (estimativa). Campanha própria: o 1º tipo com estoque, e os dias
    // contam a fila dele a partir daí.
    porConsultor: porPessoa.map((x) => {
      const porTipo = x.fases.map((f, k) => ({ nome: f.tipo.nome, telefones: x.porFase[k].length, dias: x.porFase[k].length / f.tipo.cota }));
      const prioridade = x.campanha.modo === "prioridade";
      const ponto = prioridade ? { ciclo: null, inicio: 0 } : pontoDoCiclo(x.pessoa.id, data, x.campanha, x.fases);
      const atual = voltaDesde(ponto.inicio, x.fases.length).find((k) => porTipo[k].telefones > 0) ?? -1;
      const fechando = !prioridade && atual >= 0 && atual < ponto.inicio;
      return {
        pessoaId: x.pessoa.id, nome: x.pessoa.nome, porTipo, prioridade, campanha: x.campanha.nome,
        ciclo: prioridade ? null : ponto.ciclo + (fechando ? 1 : 0),
        setorAtual: atual >= 0 ? porTipo[atual].nome : null,
        posicaoAtual: atual >= 0 ? atual + 1 : null,
        telefonesAtual: atual >= 0 ? porTipo[atual].telefones : 0,
        diasAtual: atual >= 0 ? porTipo[atual].dias : 0,
        diasVolta: atual >= 0 ? porTipo.slice(atual).reduce((t, p) => t + p.dias, 0) : 0,
        voltaFechando: fechando,
        telefones: porTipo.reduce((t, p) => t + p.telefones, 0),
        dias: porTipo.reduce((t, p) => t + p.dias, 0),
      };
    }).sort((a, b) => a.diasVolta - b.diasVolta),
    porRegional,
    // consultor do painel que não recebe rota: sem carteira E sem campanha própria
    semCarteira: db.prepare(
      `SELECT id, nome FROM pessoas p WHERE tipo = 'consultor' AND ativo = 1 AND entra_painel = 1 ORDER BY nome`).all()
      .filter((p) => !porPessoa.some((x) => x.pessoa.id === p.id)).map((p) => p.nome),
    orfaos: orfaos.size,
    bloqueados: { tipo: primeira.tipo.nome, telefones: primeira.bloqueados.telefones.size, contatos: primeira.bloqueados.contatos.size },
  };
}

// Acumulado de um tipo até a data: desde o início da sequência mais recente de
// campanhas (do mesmo dono: a geral ou a de um vendedor) cuja fila contém o
// tipo (trocar a ordem da fila não zera; tirar o tipo da fila e pôr de novo
// começa outro acumulado). Universo: geral = regionais com carteira; campanha
// própria = o tipo inteiro no PR e SC.
function acumuladoDoTipo(tipo, data, pessoaId = null) {
  const campanhas = db.prepare(
    "SELECT tipo_id tipoId, fila_json, vale_desde valeDesde FROM rota_campanhas WHERE vale_desde <= ? AND pessoa_id IS ? ORDER BY vale_desde DESC, id DESC"
  ).all(data, pessoaId).map(comFila);
  let inicio = null;
  for (const c of campanhas) {
    if (!c.fila.some((t) => t.id === tipo.id)) break;
    inicio = c.valeDesde;
  }
  if (!inicio) return null;
  const itens = db.prepare(
    `SELECT i.telefone, i.baixa_metodo, i.atendida, r.data FROM rota_itens i JOIN rotas r ON r.id = i.rota_id
     WHERE i.tipo_id = ? AND r.data >= ? AND r.data <= ? AND (? IS NULL OR r.pessoa_id = ?)`).all(tipo.id, inicio, data, pessoaId, pessoaId);
  const universo = new Set();
  const carteiras = new Set(db.prepare("SELECT regional_id r FROM carteiras").all().map((c) => c.r));
  for (const c of carregarCandidatos(tipo.setores)) if (pessoaId || carteiras.has(c.regional)) universo.add(c.chave);
  const tocados = new Set(), emRota = new Set(), atendidos = new Set();
  for (const i of itens) {
    const k = chaveTelefone(i.telefone);
    emRota.add(k);
    if (i.baixa_metodo) tocados.add(k);
    if (i.atendida === 1) atendidos.add(k);
  }
  const dono = pessoaId ? db.prepare("SELECT nome FROM pessoas WHERE id = ?").get(pessoaId)?.nome : null;
  return {
    tipo: tipo.nome, dono, desde: inicio, dias: new Set(itens.map((i) => i.data)).size,
    universo: universo.size, emRota: emRota.size, tocados: tocados.size, atendidos: atendidos.size,
    semBaixa: emRota.size - tocados.size, nuncaEmRota: [...universo].filter((k) => !emRota.has(k)).length,
  };
}

function painel(dataArg) {
  const { data: hoje, hora } = agoraBrasilia();
  const data = dataArg && RE_DATA.test(dataArg) ? dataArg : hoje;
  garantirRotas();
  const proxima = proximaDataSemRota(hoje);
  const campanhaDia = campanhaVigente(data);
  const campanhaProxima = campanhaVigente(proxima);
  const campanhaHoje = campanhaVigente(hoje);
  const historico = db.prepare(
    `SELECT c.id, c.tipo_id tipoId, c.fila_json, c.vale_desde valeDesde, c.criada_em criadaEm, c.pessoa_id pessoaId, c.modo, p.nome pessoa,
       COALESCE(NULLIF(u.nome, ''), u.login) usuario, (SELECT COUNT(*) FROM rotas r WHERE r.campanha_id = c.id) rotas
     FROM rota_campanhas c LEFT JOIN usuarios u ON u.id = c.usuario_id LEFT JOIN pessoas p ON p.id = c.pessoa_id
     ORDER BY c.vale_desde DESC, c.id DESC LIMIT 20`
  ).all().map(comFila);
  // voltas completas da fila cíclica (a rota em que o ponteiro passou do
  // último tipo para o primeiro), com o início da volta e os dias de rota dela
  const voltas = db.prepare(
    `SELECT r.data, r.ciclo, p.nome,
       (SELECT MIN(x.data) FROM rotas x WHERE x.pessoa_id = r.pessoa_id AND x.ciclo = r.ciclo) inicio,
       (SELECT COUNT(*) FROM rotas x WHERE x.pessoa_id = r.pessoa_id AND x.ciclo = r.ciclo) dias
     FROM rotas r JOIN pessoas p ON p.id = r.pessoa_id WHERE r.ciclo_concluido = 1
     ORDER BY r.data DESC, p.nome LIMIT 30`
  ).all();
  // campanhas por VENDEDOR (migração 34): a vigente hoje, a da próxima geração e
  // a próxima agendada, de cada consultor ativo (quem não tem própria segue a geral)
  const vendedores = db.prepare("SELECT id, nome FROM pessoas WHERE tipo = 'consultor' AND ativo = 1 ORDER BY nome").all().map((p) => {
    const temPropria = (d) => !!db.prepare("SELECT 1 FROM rota_campanhas WHERE pessoa_id = ? AND vale_desde <= ? LIMIT 1").get(p.id, d);
    return {
      pessoaId: p.id, nome: p.nome,
      hoje: temPropria(hoje) ? campanhaVigente(hoje, p.id) : null,
      proxima: temPropria(proxima) ? campanhaVigente(proxima, p.id) : null,
      agendada: campanhaAgendada(proxima, p.id),
    };
  }).filter((v) => v.hoje || v.proxima || v.agendada);

  // rotas do dia escolhido, com os tipos da fila que entraram em cada uma
  const rotasDia = db.prepare(
    `SELECT r.id, r.pessoa_id pessoaId, p.nome, r.cota, r.elegiveis, t.nome tipo FROM rotas r
     JOIN pessoas p ON p.id = r.pessoa_id JOIN rota_tipos t ON t.id = r.tipo_id WHERE r.data = ? ORDER BY p.nome`
  ).all(data).map((r) => {
    const itens = db.prepare(`${SQL_ITEM} WHERE i.rota_id = ? ORDER BY i.posicao`).all(r.id);
    const tipos = new Map();
    for (const i of itens) if (i.tipoId) tipos.set(i.tipoNome, (tipos.get(i.tipoNome) || 0) + 1);
    return { ...r, tipos: [...tipos].map(([nome, n]) => ({ nome, itens: n })), progresso: progressoDe(itens, r.cota) };
  });

  // Rota Extra (migração 35): extras feitas por vendedor na semana da data
  // escolhida (segunda até a data) — só a favor, nunca contra
  const semanaDe = somarDias(data, -((new Date(`${data}T12:00:00Z`).getUTCDay() + 6) % 7));
  const extrasSemana = db.prepare(
    `SELECT p.id pessoaId, p.nome, COUNT(i.id) oferecidas, COALESCE(SUM(i.baixa_metodo IS NOT NULL), 0) feitas,
            COALESCE(SUM(i.atendida = 1), 0) atendidas
     FROM rota_itens i JOIN rotas r ON r.id = i.rota_id JOIN pessoas p ON p.id = r.pessoa_id
     WHERE i.extra = 1 AND r.data BETWEEN ? AND ? GROUP BY p.id ORDER BY feitas DESC, p.nome`
  ).all(semanaDe, data);
  // Órgãos novos (migração 36): indicador próprio, fora das 45 e do prêmio
  const novosSemana = db.prepare(
    `SELECT p.id pessoaId, p.nome, COUNT(i.id) oferecidas, COALESCE(SUM(i.baixa_metodo IS NOT NULL), 0) feitas,
            COALESCE(SUM(i.atendida = 1), 0) atendidas
     FROM rota_itens i JOIN rotas r ON r.id = i.rota_id JOIN pessoas p ON p.id = r.pessoa_id
     WHERE i.extra = 2 AND r.data BETWEEN ? AND ? GROUP BY p.id ORDER BY feitas DESC, p.nome`
  ).all(semanaDe, data);

  // estoque para a próxima geração, pelas filas que vão valer nela
  const estoqueInfo = estoqueDaFila(proxima);

  // acumulado de cada tipo das filas do dia escolhido (geral e próprias)
  const vistos = new Set();
  const acumulados = [];
  for (const x of participantes(data)) {
    for (const t of x.campanha.fila) {
      const chave = `${x.campanha.pessoaId}|${t.id}`;
      if (vistos.has(chave)) continue;
      vistos.add(chave);
      const tipo = lerTipo(t.id);
      const a = tipo && acumuladoDoTipo(tipo, data, x.campanha.pessoaId);
      if (a) acumulados.push(a);
    }
  }

  // sobreposição de telefones do 1º tipo da fila GERAL vigente hoje com os outros setores
  const tipoHoje = campanhaHoje?.tipoId ? lerTipo(campanhaHoje.tipoId) : null;
  const sobre = tipoHoje ? sobreposicao(tipoHoje) : null;

  return {
    hoje, hora, data, proximaGeracao: proxima, horaGeracao: HORA_GERACAO, sobreposicao: sobre,
    antecedencia: antecedencia(), antecedenciaMax: ANTECEDENCIA_MAX, devidas: datasDevidas(),
    bloqueio: { dias: BLOQUEIO_DIAS, semLigacaoDias: BLOQUEIO_SEM_LIGACAO_DIAS },
    campanha: { hoje: campanhaHoje, dia: campanhaDia, proxima: campanhaProxima, agendada: campanhaAgendada(proxima), historico, voltas, vendedores },
    rotasDia, extras: { semanaDe, porPessoa: extrasSemana, porDia: EXTRA_POR_DIA },
    novos: { semanaDe, porPessoa: novosSemana, porDia: fimDeAno.NOVOS_POR_DIA }, estoque: estoqueInfo, acumulados, tipos: listarTipos(),
    // donos possíveis de fila própria: consultores ativos do painel (ou que já têm uma)
    consultores: db.prepare(
      `SELECT id, nome FROM pessoas p WHERE tipo = 'consultor' AND ativo = 1
         AND (entra_painel = 1 OR EXISTS (SELECT 1 FROM rota_campanhas c WHERE c.pessoa_id = p.id)) ORDER BY nome`).all(),
  };
}

module.exports = {
  agoraBrasilia, proximoDiaUtil, proximaDataSemRota, chaveTelefone,
  listarTipos, lerTipo, setoresDisponiveis, gravarTipo,
  campanhaVigente, campanhaDaPessoa, trocarCampanha, participantes,
  bloqueiosPara, sobreposicao, gerarRotas, garantirRotas, encaixarExtras, antecedencia, gravarAntecedencia, datasDevidas,
  baixarPeloCdr, resumoBaixasCdr, baixarPorRegistro, desfazerBaixa, itemDaTela, progressoTv, rotasDaSemanaTv,
  rotaDoDia, painel,
  BLOQUEIO_DIAS, BLOQUEIO_SEM_LIGACAO_DIAS, HORA_GERACAO, EXTRA_POR_DIA,
};
