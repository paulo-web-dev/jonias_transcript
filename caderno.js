"use strict";

// CADERNO DO DIA da Rota (migração 49; decisões do usuário, 2026-12-01; zero IA).
// Por VENDEDOR + DATA — não por rota: a rota pode ser descartada e gerada de
// novo, e o caderno iria junto. Uma lista de anotações; cada uma pode levar o
// item da rota selecionado na hora (rota_item_id, SET NULL se a rota for
// refeita) e guarda o contato e uma CÓPIA do contexto (órgão, setor,
// município) para não perder de qual órgão era.
// - O vendedor lê e escreve o próprio caderno, de qualquer dia; o admin só lê.
// - Anotação ligada a um contato aparece na gaveta DESSE contato para quem
//   puder ver o contato (é o que importa: quem ligar em janeiro lê o que foi
//   anotado em dezembro). O autor aparece com o nome, como no histórico.
// - "Contato novo" cria em contatos_ativo com UF, município e órgão do item;
//   consultor VAZIO (senão some das rotas em janeiro, quando um consultor de
//   fora da regional bloqueia o contato), autor no histórico. "Já falei com
//   ele" vem desmarcado: os indicados ainda não foram abordados.
// - Nada aqui toca a geração da Rota (rota.js).

const db = require("./db.js");
const prospeccao = require("./prospeccao.js");
const { contatoNoEscopo } = require("./escopo.js");

const RE_DATA = /^\d{4}-\d{2}-\d{2}$/;
const MAX_TEXTO = 20000;

function erro(mensagem, status = 400, extra = {}) {
  const e = new Error(mensagem);
  e.status = status;
  Object.assign(e, extra);
  return e;
}
const dataBr = (iso) => (iso ? iso.split("-").reverse().join("/") : "");
const normalizar = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

// ---------- quem pode ----------

// vendedor: só o próprio caderno (outro = 404); admin: qualquer vendedor, só leitura
function pessoaParaLer(escopo, pessoaId) {
  if (escopo) {
    if (pessoaId && Number(pessoaId) !== escopo.pessoaId) throw erro("Caderno não encontrado.", 404);
    return escopo.pessoaId;
  }
  const id = Number(pessoaId);
  if (!Number.isInteger(id) || id <= 0) throw erro("Informe o vendedor.");
  return id;
}
function pessoaParaEscrever(escopo) {
  if (!escopo || !escopo.pessoaId) throw erro("O caderno é do vendedor: o administrador só lê.", 403);
  return escopo.pessoaId;
}

// ---------- contexto do item ----------

const SQL_ITEM = `
  SELECT i.id, i.contato_id contatoId, i.posicao, i.extra, r.pessoa_id pessoaId, r.data, r.cota, t.nome tipo,
         a.uf, a.setor, a.orgao, a.entidade, a.cnpj, a.responsavel, a.telefone, a.codigo_ibge codigoIbge,
         a.municipio_texto municipioTexto, m.nome municipio, g.sigla regional
  FROM rota_itens i
  JOIN rotas r ON r.id = i.rota_id
  JOIN contatos_ativo a ON a.id = i.contato_id
  LEFT JOIN rota_tipos t ON t.id = i.tipo_id
  LEFT JOIN municipios m ON m.codigo_ibge = a.codigo_ibge
  LEFT JOIN regionais g ON g.id = m.regional_principal_id
  WHERE i.id = ?`;

const rotuloItem = (it) => (it.extra === 2 ? `N${it.posicao - 1000}` : it.extra ? `E${it.posicao - it.cota}` : String(it.posicao));

// "Prefeitura de União do Oeste — TESOURARIA PM" (órgão novo: o nome da entidade)
function descreverOrigem(ctx) {
  const casa = ctx.orgao === "PM" ? "Prefeitura" : ctx.orgao === "CM" ? "Câmara" : ctx.orgao || "Órgão";
  const quem = ctx.entidade || (ctx.municipio ? `${casa} de ${ctx.municipio}` : casa);
  return `${quem} — ${ctx.setor}`;
}

function contextoDoItem(it) {
  return {
    rotulo: rotuloItem(it), tipo: it.tipo || null, uf: it.uf, setor: it.setor, orgao: it.orgao || null,
    entidade: it.entidade || null, municipio: it.municipio || it.municipioTexto || null, codigoIbge: it.codigoIbge || null,
    regional: it.regional || null, responsavel: it.responsavel || null, telefone: it.telefone || null,
  };
}

// o item tem de ser da rota do MESMO vendedor e da MESMA data da anotação
function itemDaRota(rotaItemId, pessoaId, data) {
  const it = db.prepare(SQL_ITEM).get(Number(rotaItemId));
  if (!it || it.pessoaId !== pessoaId || (data && it.data !== data)) throw erro("Item da rota não encontrado neste dia.", 404);
  return it;
}

// ---------- leitura ----------

function contatosCriados(notaIds) {
  const mapa = new Map();
  if (!notaIds.length) return mapa;
  const rows = db.prepare(
    `SELECT cc.nota_id notaId, a.id, a.responsavel, a.cargo, a.setor
     FROM caderno_contatos cc JOIN contatos_ativo a ON a.id = cc.contato_id
     WHERE cc.nota_id IN (${notaIds.map(() => "?").join(",")}) ORDER BY cc.criado_em`).all(...notaIds);
  for (const r of rows) {
    if (!mapa.has(r.notaId)) mapa.set(r.notaId, []);
    mapa.get(r.notaId).push({ id: r.id, responsavel: r.responsavel, cargo: r.cargo, setor: r.setor });
  }
  return mapa;
}

function montarNota(n, criados) {
  return {
    id: n.id, data: n.data, texto: n.texto, rotaItemId: n.rota_item_id, contatoId: n.contato_id,
    contexto: n.contexto_json ? JSON.parse(n.contexto_json) : null,
    criadoEm: n.criado_em, atualizadoEm: n.atualizado_em, contatos: criados.get(n.id) || [],
  };
}

function lerNota(id) {
  const n = db.prepare("SELECT * FROM caderno_notas WHERE id = ? AND apagada_em IS NULL").get(Number(id));
  return n ? montarNota(n, contatosCriados([n.id])) : null;
}

function caderno({ pessoaId, data }, escopo) {
  const pessoa = pessoaParaLer(escopo, pessoaId);
  if (!RE_DATA.test(String(data || ""))) throw erro("Data inválida — use AAAA-MM-DD.");
  const notas = db.prepare(
    "SELECT * FROM caderno_notas WHERE pessoa_id = ? AND data = ? AND apagada_em IS NULL ORDER BY criado_em, id").all(pessoa, data);
  const criados = contatosCriados(notas.map((n) => n.id));
  const nome = db.prepare("SELECT nome FROM pessoas WHERE id = ?").get(pessoa)?.nome || null;
  // rota já gerada não muda: contato novo só pode cair na rota obrigatória
  // depois da última data que já tem rota deste vendedor (a tela avisa)
  const rotaGeradaAte = db.prepare("SELECT MAX(data) d FROM rotas WHERE pessoa_id = ?").get(pessoa)?.d || null;
  return { pessoaId: pessoa, nome, data, podeEscrever: !!escopo, rotaGeradaAte, notas: notas.map((n) => montarNota(n, criados)) };
}

// Gaveta do contato: anotações ligadas a ele (pela ligação) ou que o criaram
function notasDoContato(contatoId, escopo) {
  const id = Number(contatoId);
  const c = db.prepare("SELECT id, codigo_ibge FROM contatos_ativo WHERE id = ?").get(id);
  if (!c || !contatoNoEscopo(escopo, c)) throw erro("Contato não encontrado.", 404);
  const notas = db.prepare(
    `SELECT n.*, p.nome autor,
            CASE WHEN n.contato_id = ? THEN 'ligacao' ELSE 'criado' END relacao
     FROM caderno_notas n JOIN pessoas p ON p.id = n.pessoa_id
     WHERE n.apagada_em IS NULL AND TRIM(n.texto) <> ''
       AND (n.contato_id = ? OR n.id IN (SELECT nota_id FROM caderno_contatos WHERE contato_id = ?))
     ORDER BY n.data DESC, n.criado_em DESC`).all(id, id, id);
  return notas.map((n) => ({
    id: n.id, data: n.data, texto: n.texto, autor: n.autor, relacao: n.relacao,
    contexto: n.contexto_json ? JSON.parse(n.contexto_json) : null, atualizadoEm: n.atualizado_em,
  }));
}

// ---------- escrita ----------

function limparTexto(t) {
  const s = String(t ?? "");
  if (s.length > MAX_TEXTO) throw erro(`Anotação longa demais (máximo ${MAX_TEXTO} caracteres).`);
  return s;
}

function criarNota({ data, texto, rotaItemId }, usuario, escopo) {
  const pessoa = pessoaParaEscrever(escopo);
  if (!RE_DATA.test(String(data || ""))) throw erro("Data inválida — use AAAA-MM-DD.");
  const t = limparTexto(texto);
  let item = null;
  if (rotaItemId) item = itemDaRota(rotaItemId, pessoa, data);
  const agora = new Date().toISOString();
  const id = db.prepare(
    `INSERT INTO caderno_notas (pessoa_id, data, texto, rota_item_id, contato_id, contexto_json, criado_em, atualizado_em, usuario_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(pessoa, data, t, item?.id ?? null, item?.contatoId ?? null,
    item ? JSON.stringify(contextoDoItem(item)) : null, agora, agora, usuario.id).lastInsertRowid;
  return lerNota(id);
}

function notaPropria(id, escopo) {
  const pessoa = pessoaParaEscrever(escopo);
  const n = db.prepare("SELECT * FROM caderno_notas WHERE id = ? AND apagada_em IS NULL").get(Number(id));
  if (!n || n.pessoa_id !== pessoa) throw erro("Anotação não encontrada.", 404);
  return n;
}

// {texto?} e/ou {rotaItemId: id | null} (null = tirar o item; contato e
// contexto saem junto)
function atualizarNota(id, corpo, usuario, escopo) {
  const n = notaPropria(id, escopo);
  const sets = [], vals = [];
  if ("texto" in corpo) { sets.push("texto = ?"); vals.push(limparTexto(corpo.texto)); }
  if ("rotaItemId" in corpo) {
    if (corpo.rotaItemId) {
      const it = itemDaRota(corpo.rotaItemId, n.pessoa_id, n.data);
      sets.push("rota_item_id = ?", "contato_id = ?", "contexto_json = ?");
      vals.push(it.id, it.contatoId, JSON.stringify(contextoDoItem(it)));
    } else {
      sets.push("rota_item_id = NULL", "contato_id = NULL", "contexto_json = NULL");
    }
  }
  if (!sets.length) throw erro("Nada para alterar.");
  sets.push("atualizado_em = ?", "usuario_id = ?");
  vals.push(new Date().toISOString(), usuario.id);
  db.prepare(`UPDATE caderno_notas SET ${sets.join(", ")} WHERE id = ?`).run(...vals, n.id);
  return lerNota(n.id);
}

function apagarNota(id, escopo) {
  const n = notaPropria(id, escopo);
  db.prepare("UPDATE caderno_notas SET apagada_em = ? WHERE id = ?").run(new Date().toISOString(), n.id);
  return { id: n.id, apagada: true };
}

// ---------- contato novo a partir do item ----------

// setores (abas) existentes na UF — o setor do contato novo é sempre uma aba
// que já existe: aba nova nunca entra em tipo de rota nenhum
function setoresDaUf(uf, rotaItemId = null) {
  if (rotaItemId) uf = db.prepare("SELECT a.uf FROM rota_itens i JOIN contatos_ativo a ON a.id = i.contato_id WHERE i.id = ?").get(Number(rotaItemId))?.uf;
  if (!uf) throw erro("UF ou item da rota obrigatório.");
  return db.prepare(
    `SELECT setor, COUNT(*) n FROM contatos_ativo WHERE uf = ? AND COALESCE(origem, 'planilha') <> 'orgaos_novos'
     GROUP BY setor ORDER BY setor`).all(String(uf || "").toUpperCase());
}

function duplicados({ email, responsavel, codigoIbge, setor }, escopo) {
  const achados = new Map();
  const add = (r, motivo) => { if (!achados.has(r.id) && contatoNoEscopo(escopo, r)) achados.set(r.id, { ...r, motivo }); };
  const SEL = `SELECT a.id, a.responsavel, a.cargo, a.setor, a.email, a.telefone, a.codigo_ibge, COALESCE(m.nome, a.municipio_texto) municipio
               FROM contatos_ativo a LEFT JOIN municipios m ON m.codigo_ibge = a.codigo_ibge`;
  if (email) for (const r of db.prepare(`${SEL} WHERE lower(trim(a.email)) = ? LIMIT 10`).all(email.toLowerCase())) add(r, "mesmo e-mail");
  const nome = normalizar(responsavel);
  if (nome && codigoIbge) {
    for (const r of db.prepare(`${SEL} WHERE a.codigo_ibge = ? AND a.setor = ? AND a.responsavel IS NOT NULL`).all(codigoIbge, setor)) {
      if (normalizar(r.responsavel) === nome) add(r, "mesmo nome no mesmo município e setor");
    }
  }
  return [...achados.values()].slice(0, 10).map(({ codigo_ibge, ...r }) => r);
}

function criarContato(corpo, usuario, escopo) {
  const c = corpo || {};
  if (!c.rotaItemId) throw erro("Selecione na rota o item da ligação: o contato novo herda município e órgão dele.");
  const it = db.prepare(SQL_ITEM).get(Number(c.rotaItemId));
  if (!it || (escopo && it.pessoaId !== escopo.pessoaId)) throw erro("Item da rota não encontrado.", 404);
  let nota = null;
  if (c.notaId) {
    nota = db.prepare("SELECT * FROM caderno_notas WHERE id = ? AND apagada_em IS NULL").get(Number(c.notaId));
    if (!nota || nota.pessoa_id !== it.pessoaId || (escopo && nota.pessoa_id !== escopo.pessoaId)) throw erro("Anotação não encontrada.", 404);
  }
  const t = (v, max = 200) => String(v ?? "").trim().slice(0, max);
  const responsavel = t(c.responsavel), cargo = t(c.cargo), telefone = t(c.telefone, 60), email = t(c.email);
  if (!responsavel) throw erro("Informe o nome.");
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw erro("E-mail inválido.");
  const setor = t(c.setor, 120) || it.setor;
  if (setor !== it.setor && !db.prepare("SELECT 1 FROM contatos_ativo WHERE uf = ? AND setor = ? LIMIT 1").get(it.uf, setor)) {
    throw erro("Escolha um setor da lista (as abas que já existem): setor novo nunca entra em rota.");
  }
  if (!c.confirmarDuplicado) {
    const dup = duplicados({ email, responsavel, codigoIbge: it.codigoIbge, setor }, escopo);
    if (dup.length) throw erro("Parece que esse contato já existe.", 409, { duplicados: dup });
  }
  const autor = usuario.nome || usuario.login;
  const ctx = contextoDoItem(it);
  const origem = descreverOrigem(ctx);
  const dados = { uf: it.uf, setor, responsavel, cargo: cargo || undefined, telefone: telefone || undefined, email: email || undefined };
  if (it.codigoIbge) dados.codigo_ibge = it.codigoIbge; else if (it.municipioTexto) dados.municipio_texto = it.municipioTexto;
  const linha = prospeccao.criarContato(dados, usuario.id, escopo, {
    observacao: `criado por ${autor} pelo caderno da rota de ${dataBr(it.data)}, a partir do item ${ctx.rotulo}: ${origem}`,
    fixos: { entidade: it.entidade, cnpj: it.cnpj },
  });
  const novoId = linha[0];
  if (nota) db.prepare("INSERT INTO caderno_contatos (nota_id, contato_id, criado_em) VALUES (?, ?, ?)").run(nota.id, novoId, new Date().toISOString());
  let registrado = false;
  if (c.jaFalei === true) {
    prospeccao.registrarContato(novoId, { canal: "ligacao", observacao: `falou na ligação para ${origem} (caderno da rota de ${dataBr(it.data)})` }, usuario.id, escopo);
    registrado = true;
  }
  return { contato: { id: novoId, responsavel, cargo, setor, uf: it.uf, municipio: ctx.municipio }, registrado, nota: nota ? lerNota(nota.id) : null };
}

// ---------- Cadernos da semana (fase 2, admin) ----------

// segunda-feira da semana da data (AAAA-MM-DD)
function segundaDe(iso) {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
}
function somarDias(iso, n) {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

// Bloco da anotação, pelo rótulo copiado do item: N = órgão novo, E = Rota
// Extra; posição numérica nos dias de dois blocos (migração 48) = bloco 1 até
// a cota dele, bloco 2 depois; fora disso, "Rota". Só exibição.
function blocoDaNota(data, ctx, blocosEm) {
  if (!ctx || !ctx.rotulo) return "sem item";
  if (ctx.rotulo.startsWith("N")) return "Órgãos novos";
  if (ctx.rotulo.startsWith("E")) return "Rota Extra";
  const b = blocosEm(data);
  const pos = Number(ctx.rotulo);
  if (b && b.blocos?.length && Number.isInteger(pos)) {
    let ate = 0;
    for (const x of b.blocos) { ate += x.cota; if (pos <= ate) return x.nome; }
  }
  return "Rota";
}

// Todas as anotações da semana (segunda a domingo), de todos os vendedores:
// só admin (prefixo em PREFIXOS_SO_ADMIN). Anotação em branco sem contato
// criado fica de fora (é a anotação que o vendedor abriu e não escreveu).
// Quem tem rota na semana aparece mesmo sem nenhuma anotação: o zero diz algo.
function cadernosDaSemana(semana, hoje) {
  const base = RE_DATA.test(String(semana || "")) ? semana : hoje;
  const de = segundaDe(base), ate = somarDias(de, 6);
  const { blocosEm } = require("./fimdeano.js"); // carga tardia (fimdeano ↔ rota)
  const notas = db.prepare(
    `SELECT n.*, p.nome autor FROM caderno_notas n JOIN pessoas p ON p.id = n.pessoa_id
     WHERE n.apagada_em IS NULL AND n.data BETWEEN ? AND ?
       AND (TRIM(n.texto) <> '' OR EXISTS (SELECT 1 FROM caderno_contatos cc WHERE cc.nota_id = n.id))
     ORDER BY n.data, p.nome, n.criado_em, n.id`).all(de, ate);
  const criados = contatosCriados(notas.map((n) => n.id));
  const pessoas = new Map();
  const pessoa = (id, nome) => {
    if (!pessoas.has(id)) pessoas.set(id, { pessoaId: id, nome, notas: 0, contatos: 0, diasComRota: 0, porDia: {} });
    return pessoas.get(id);
  };
  for (const r of db.prepare(
    `SELECT r.pessoa_id id, p.nome, COUNT(*) dias FROM rotas r JOIN pessoas p ON p.id = r.pessoa_id
     WHERE r.data BETWEEN ? AND ? GROUP BY r.pessoa_id`).all(de, ate)) pessoa(r.id, r.nome).diasComRota = r.dias;
  const lista = notas.map((n) => {
    const m = montarNota(n, criados);
    const p = pessoa(n.pessoa_id, n.autor);
    const dia = (p.porDia[n.data] ||= { notas: 0, contatos: 0 });
    p.notas++; dia.notas++;
    p.contatos += m.contatos.length; dia.contatos += m.contatos.length;
    return { ...m, pessoaId: n.pessoa_id, autor: n.autor, bloco: blocoDaNota(n.data, m.contexto, blocosEm) };
  });
  const dias = [];
  for (let i = 0; i < 7; i++) {
    const d = somarDias(de, i);
    // sábado e domingo só aparecem se alguém anotou neles
    if (i < 5 || lista.some((n) => n.data === d)) dias.push(d);
  }
  return {
    semanaDe: de, semanaAte: ate, hoje, dias,
    pessoas: [...pessoas.values()].sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR")),
    blocos: [...new Set(lista.map((n) => n.bloco))],
    totais: { notas: lista.length, contatos: lista.reduce((s, n) => s + n.contatos.length, 0), comItem: lista.filter((n) => n.contexto).length },
    notas: lista,
  };
}

module.exports = { caderno, notasDoContato, criarNota, atualizarNota, apagarNota, setoresDaUf, criarContato, cadernosDaSemana };
