"use strict";
// SOMENTE LEITURA — mudança do plano de fim de ano (pedido de 2026-11-30):
// a rota passa a ter dois blocos de 25 —
//   BLOCO 1  IMERSÃO EXECUTIVA (prefeituras: Finanças → Tesouraria →
//            Contabilidade → Tributação → Controle interno → Gabinete → Assessor)
//   BLOCO 2  AGENDA DO 1º TRIMESTRE (câmaras: todas as abas CM, Legislativo →
//            Assessor → Servidores → o resto)
// Mede, ANTES de decidir e de codar:
//   0. dias úteis de cada vigência (até 15/12 e até o fim do ano);
//   1. abas de cada bloco: quais existem no banco (nome exato) e quantas linhas;
//   2. estoque por vendedor × bloco, pela faixa vigente na data de início:
//      telefones distintos, livres pela REGRA ATUAL (tipo novo: bloqueio por
//      contato — 30 dias com baixa, 7 sem; CDR atribuível; registro manual) e
//      livres SEM REPETIR NÚMERO ligado nos últimos 30 dias (baixa em rota de
//      qualquer tipo ou saída no CDR para o número) — e os dias a 25 por dia;
//   3. o que entra depois que a faixa acaba: base inteira (soltar a faixa),
//      cursos do plano antigo ainda abertos, autarquias/RPPS das planilhas,
//      segunda passada no mesmo número (contatos de outro setor);
//   4. órgãos novos (origem orgaos_novos) por vendedor: total, com telefone, livres;
//   5. o que já existe de rota e de plano a partir da data de início (o que um
//      "refazer" descartaria e o que fica por ter baixa);
//   6. resíduo do Danilo (migração 46).
// Não usa db.js nem rota.js e não grava nada.
//
//   node scripts/diagnostico-imersao.js <banco.db> [--inicio=2026-12-01]
//   docker compose exec -T jonias node - /app/data/aula-ai.db --inicio=2026-12-01 < scripts/diagnostico-imersao.js

const args = process.argv.slice(2);
const arquivo = args.find((a) => !a.startsWith("--"));
const opt = (n, p) => { const a = args.find((x) => x.startsWith(`--${n}=`)); return a ? a.slice(n.length + 3) : p; };
const INICIO = opt("inicio", "2026-12-01");
const POR_DIA = 25;
if (!arquivo || !/^\d{4}-\d{2}-\d{2}$/.test(INICIO)) {
  console.error("uso: diagnostico-imersao.js <banco.db> [--inicio=AAAA-MM-DD]");
  process.exit(1);
}
const Database = require("better-sqlite3");
const db = new Database(arquivo, { readonly: true, fileMustExist: true });
// --camaras-csv: em vez do relatório, imprime SÓ o CSV das câmaras sem número
// próprio (todo telefone válido das abas CM do município também está numa aba
// de prefeitura, ou não há telefone válido) — lista de trabalho para buscar os
// números, fora do jonIAs. Redirecionar para um arquivo:
//   docker compose exec -T jonias node - /app/data/aula-ai.db --camaras-csv < scripts/diagnostico-imersao.js > camaras-sem-numero.csv
if (args.includes("--camaras-csv")) {
  const norm2 = (s) => ` ${String(s).normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase().replace(/[^A-Z0-9]+/g, " ").trim()} `;
  const ehCm2 = (s) => / CM( |$)/.test(norm2(s));
  const k = (t) => { let n = String(t || "").replace(/\D/g, "").replace(/^0+/, ""); if (n.length > 11 && n.startsWith("55")) n = n.slice(2); if (n.length < 10) return null; const r = n.slice(2); return n.slice(0, 2) + (r.length === 9 && r[0] === "9" ? r.slice(1) : r); };
  const linhas = db.prepare(`SELECT a.setor, a.telefone, a.codigo_ibge c FROM contatos_ativo a WHERE a.codigo_ibge IS NOT NULL AND a.telefone_valido = 1
    AND a.telefone IS NOT NULL AND COALESCE(a.contato_inexistente, 0) = 0 AND COALESCE(a.linha_oculta, 0) = 0 AND COALESCE(a.origem, 'planilha') <> 'orgaos_novos'`).all();
  const pm = new Set(linhas.filter((l) => !ehCm2(l.setor)).map((l) => k(l.telefone)).filter(Boolean));
  const cm = new Map(); // código → Set(números lançados nas abas CM)
  for (const l of linhas) if (ehCm2(l.setor)) { const x = k(l.telefone); if (x) (cm.get(l.c) ?? cm.set(l.c, new Set()).get(l.c)).add(x); }
  const fmt = (x) => `(${x.slice(0, 2)}) ${x.slice(2, -4)}-${x.slice(-4)}`;
  const vend = new Map();
  for (const f of db.prepare(`SELECT f.pessoa_id pid, p.nome, f.uf, f.inicio, f.fim FROM faixas_vendedor f JOIN pessoas p ON p.id = f.pessoa_id
    WHERE f.vigente_desde <= '2026-12-02' AND (f.vigente_ate IS NULL OR f.vigente_ate >= '2026-12-02')`).all()) {
    const ms = db.prepare("SELECT codigo_ibge c, nome FROM municipios WHERE uf = ?").all(f.uf).map((m) => ({ ...m, n: norm2(m.nome).trim().replace(/(^| )D (?=[AEIOU])/g, "$1DO ") }))
      .sort((a, b) => (a.n < b.n ? -1 : a.n > b.n ? 1 : 0));
    const nf = (s) => norm2(s).trim().replace(/(^| )D (?=[AEIOU])/g, "$1DO ");
    const i = ms.findIndex((m) => m.n === nf(f.inicio)), j = ms.findIndex((m) => m.n === nf(f.fim));
    for (let x = i; i >= 0 && x <= j; x++) vend.set(ms[x].c, f.nome);
  }
  const csv = (v) => (/[;"\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
  const out = ["UF;Município;Código IBGE;Regional;Vendedor da faixa (02/12);Situação;Números lançados nas abas de câmara (são da prefeitura)"];
  for (const m of db.prepare(`SELECT m.codigo_ibge c, m.uf, m.nome, r.sigla FROM municipios m LEFT JOIN regionais r ON r.id = m.regional_principal_id
    WHERE m.uf IN ('PR','SC') ORDER BY m.uf, m.nome`).all()) {
    const nums = [...(cm.get(m.c) || [])];
    if (nums.some((x) => !pm.has(x))) continue; // tem número só de câmara
    out.push([m.uf, m.nome, m.c, m.sigla ?? "", vend.get(m.c) ?? "", nums.length ? "só número da prefeitura" : "sem telefone válido nas abas de câmara",
      nums.map(fmt).join(" / ")].map(csv).join(";"));
  }
  process.stdout.write("﻿" + out.join("\r\n") + "\r\n");
  process.exit(0);
}
const q = (sql, ...a) => db.prepare(sql).all(...a);
const g = (sql, ...a) => db.prepare(sql).get(...a);
const tem = (t) => !!g("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?", t);
const norm = (s) => String(s).normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase()
  .replace(/[^A-Z0-9]+/g, " ").trim().replace(/(^| )D (?=[AEIOU])/g, "$1DO ");
const somarDias = (d, n) => { const x = new Date(d + "T12:00:00Z"); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const chave = (t) => {
  let n = String(t || "").replace(/\D/g, "").replace(/^0+/, "");
  if (n.length > 11 && n.startsWith("55")) n = n.slice(2);
  if (n.length < 10) return null;
  const r = n.slice(2);
  return n.slice(0, 2) + (r.length === 9 && r[0] === "9" ? r.slice(1) : r);
};
const HOJE = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const pad = (s, n) => String(s).padEnd(n);
const num = (v, n = 6) => String(v).padStart(n);
const dias = (v) => (v / POR_DIA).toFixed(1).replace(".", ",");

console.log(`banco: ${arquivo} · user_version ${db.pragma("user_version", { simple: true })} · hoje ${HOJE} · início ${INICIO}`);
const ultCdr = g("SELECT MAX(data_hora) d FROM ligacoes")?.d;
const ultRota = g("SELECT MAX(data) d FROM rotas")?.d;
console.log(`última ligação no CDR: ${ultCdr ?? "—"} · última rota gerada: ${ultRota ?? "—"}`);

// ---------- 0. dias úteis
const fer = new Map(tem("feriados") ? q("SELECT data, nome FROM feriados").map((r) => [r.data, r.nome]) : []);
const uteis = (de, ate) => { const r = []; for (let d = de; d <= ate; d = somarDias(d, 1)) { const w = new Date(d + "T12:00:00Z").getUTCDay(); if (w > 0 && w < 6 && !fer.has(d)) r.push(d); } return r; };
const ate15 = uteis(INICIO, "2026-12-15"), ate31 = uteis(INICIO, "2026-12-31");
const sem2431 = ate31.filter((d) => d !== "2026-12-24" && d !== "2026-12-31");
console.log(`\n=== 0. DIAS ÚTEIS a partir de ${INICIO} (feriados da tabela: ${[...fer].filter(([d]) => d >= INICIO && d <= "2026-12-31").map(([d, n]) => `${d.slice(8)}/${d.slice(5, 7)} ${n}`).join(", ") || "nenhum"})`);
console.log(`  até 15/12: ${ate15.length} dias úteis → ${ate15.length * POR_DIA} itens por bloco por vendedor`);
console.log(`  até 31/12: ${ate31.length} dias úteis → ${ate31.length * POR_DIA} itens por bloco por vendedor` +
  `${ate31.includes("2026-12-24") || ate31.includes("2026-12-31") ? ` (24/12 e 31/12 contam como úteis; sem eles: ${sem2431.length})` : ""}`);

// ---------- 1. abas dos blocos
const abas = q(`SELECT uf, setor, COUNT(*) n FROM contatos_ativo WHERE COALESCE(origem, 'planilha') <> 'orgaos_novos' GROUP BY uf, setor`);
const achar = (uf, nome) => abas.find((a) => a.uf === uf && a.setor === nome) || abas.find((a) => a.uf === uf && norm(a.setor) === norm(nome));
// ordem do playbook (decisão do usuário): cada degrau com PR e SC. O 1º degrau
// do playbook, FINANÇAS PM, NÃO tem aba na base (nem PR nem SC — confirmado em
// produção, 2026-11-30): o bloco começa em TESOURARIA PM
const PLAYBOOK = [
  [["PR", "TESOURARIA PM"], ["SC", "TESOURARIA PM"]],
  [["PR", "CONTABILIDADE PM"], ["SC", "CONTABILIDADE PM"]],
  [["PR", "TRIBUTAÇÃO"], ["SC", "PM TRIBUTAÇÃO"]],
  [["PR", "Controle interno"], ["SC", "CONTROLE INTERNO PM"]],
  [["PR", "Gabinete PM"], ["SC", "GABINETE PM"]],
  [["PR", "ASSESSOR PM"], ["SC", "ASSESSOR PM"]],
];
const bloco1 = [], faltando = [];
for (const degrau of PLAYBOOK) for (const [uf, nome] of degrau) { const a = achar(uf, nome); if (a) bloco1.push({ uf: a.uf, setor: a.setor }); else faltando.push(`${uf} ${nome}`); }
// bloco 2: toda aba de câmara (CM no nome), Legislativo → Assessor → Servidores → resto
const ehCm = (s) => / CM( |$)/.test(` ${norm(s)} `);
const peso = (s) => { const n = norm(s); return n.startsWith("LEGISLATIVO") ? 0 : n.startsWith("ASSESSOR") ? 1 : n.startsWith("SERVIDORES") ? 2 : 3; };
const bloco2 = abas.filter((a) => ehCm(a.setor)).sort((a, b) => peso(a.setor) - peso(b.setor) || a.uf.localeCompare(b.uf) || a.setor.localeCompare(b.setor))
  .map((a) => ({ uf: a.uf, setor: a.setor }));
console.log(`\n=== 1. ABAS DOS BLOCOS`);
console.log(`  BLOCO 1 (${bloco1.length} abas): ${bloco1.map((s) => `${s.uf}:${s.setor}`).join(" | ")}`);
if (faltando.length) console.log(`  ⚠ não existem no banco: ${faltando.join(", ")}`);
console.log(`  BLOCO 2 (${bloco2.length} abas): ${bloco2.map((s) => `${s.uf}:${s.setor}`).join(" | ")}`);
const t7 = tem("rota_tipos") ? g("SELECT id, nome, setores_json FROM rota_tipos WHERE id = 7") : null;
const t23 = tem("rota_tipos") ? g("SELECT id, nome, setores_json FROM rota_tipos WHERE nome LIKE 'IA na Câmara Municipal (fim de ano)%'") : null;
for (const t of [t7, t23].filter(Boolean)) {
  const s = JSON.parse(t.setores_json), k = (x) => `${x.uf}|${x.setor}`, b = new Set(bloco2.map(k));
  const fora = bloco2.filter((x) => !s.some((y) => k(y) === k(x))), sobra = s.filter((y) => !b.has(k(y)));
  console.log(`  tipo #${t.id} "${t.nome}": ${s.length} abas · do bloco 2 faltam ${fora.length}${fora.length ? ` (${fora.map(k).join(", ")})` : ""} · a mais ${sobra.length}${sobra.length ? ` (${sobra.map(k).join(", ")})` : ""}`);
  const usos = g(`SELECT COUNT(DISTINCT r.id) rotas, MIN(r.data) de, MAX(r.data) ate FROM rota_itens i JOIN rotas r ON r.id = i.rota_id WHERE COALESCE(i.tipo_id, r.tipo_id) = ?`, t.id);
  console.log(`    usado em ${usos.rotas} rota(s)${usos.rotas ? ` de ${usos.de} a ${usos.ate}` : ""}`);
}

// ---------- faixas vigentes no início
function faixasEm(data) {
  const fx = q(`SELECT f.pessoa_id pid, x.nome, f.uf, f.inicio, f.fim, f.vigente_ate ate FROM faixas_vendedor f JOIN pessoas x ON x.id = f.pessoa_id
    WHERE f.vigente_desde <= ? AND (f.vigente_ate IS NULL OR f.vigente_ate >= ?) ORDER BY f.id`, data, data);
  const mapa = new Map();
  for (const uf of [...new Set(fx.map((f) => f.uf))]) {
    const ms = q("SELECT codigo_ibge c, nome FROM municipios WHERE uf = ?", uf).map((m) => ({ ...m, n: norm(m.nome) })).sort((a, b) => (a.n < b.n ? -1 : a.n > b.n ? 1 : 0));
    for (const f of fx.filter((x) => x.uf === uf)) {
      const i = ms.findIndex((m) => m.n === norm(f.inicio)), j = ms.findIndex((m) => m.n === norm(f.fim));
      if (i < 0 || j < 0) { console.log(`⚠ faixa ${f.nome} ${uf} ${f.inicio} → ${f.fim} não casou com o IBGE`); continue; }
      const s = mapa.get(f.pid) ?? mapa.set(f.pid, { pid: f.pid, nome: f.nome, mun: new Set(), ate: f.ate }).get(f.pid);
      for (let k = i; k <= j; k++) s.mun.add(ms[k].c);
      if (f.ate && (!s.ate || f.ate < s.ate)) s.ate = f.ate;
    }
  }
  return [...mapa.values()];
}
const vendedores = faixasEm(INICIO);
const todosMun = new Set(vendedores.flatMap((v) => [...v.mun]));

// ---------- bloqueios no início (rotas que ficariam: antes do início, ou com baixa)
const d30 = somarDias(INICIO, -30), d7 = somarDias(INICIO, -7);
const bloqContato = new Map(); // id → motivo
const marcar = (id, m) => { if (id && !bloqContato.has(id)) bloqContato.set(id, m); };
for (const r of q(`SELECT i.contato_id c, i.baixa_metodo b FROM rota_itens i JOIN rotas r ON r.id = i.rota_id
  WHERE (r.data < ? AND (r.data >= ? AND i.baixa_metodo IS NOT NULL OR r.data >= ?)) OR (r.data >= ? AND i.baixa_metodo IS NOT NULL)`, INICIO, d30, d7, INICIO)) marcar(r.c, r.b ? "rota_baixa" : "rota_7d");
for (const r of q(`SELECT DISTINCT contato_id c FROM ligacoes WHERE data_hora >= ? AND contato_id IS NOT NULL AND (sentido = 'S' OR atendida = 1)`, `${d30}T00:00:00`)) marcar(r.c, "cdr");
for (const r of q(`SELECT id c FROM contatos_ativo WHERE data_ultimo_contato >= ? AND data_ultimo_contato < ?`, d30, INICIO)) marcar(r.c, "registro");
for (const r of q(`SELECT DISTINCT contato_id c FROM contatos_ativo_historico WHERE tipo = 'contato' AND registrado_em >= ?`, d30)) marcar(r.c, "registro");
// números ligados nos últimos 30 dias (qualquer tipo): baixa em rota ou saída no CDR
// ... com a DATA da última ligação (para a janela de 15 dias e a simulação dia a dia)
const ultima = new Map(); // número → última data (AAAA-MM-DD) antes do início
const anotar = (t, d) => { const k = chave(t); if (k && d < INICIO && (!ultima.has(k) || ultima.get(k) < d)) ultima.set(k, d); };
for (const r of q(`SELECT i.telefone t, r.data d FROM rota_itens i JOIN rotas r ON r.id = i.rota_id WHERE r.data >= ? AND r.data < ? AND i.baixa_metodo IS NOT NULL AND i.telefone <> ''`, d30, INICIO)) anotar(r.t, r.d);
for (const r of q(`SELECT COALESCE(numero_externo, numero_b) n, MAX(substr(data_hora, 1, 10)) d FROM ligacoes WHERE sentido = 'S' AND data_hora >= ? GROUP BY 1`, `${d30}T00:00:00`)) anotar(r.n, r.d);
// livre numa janela de N dias corridos (mesma conta de BLOQUEIO_DIAS): ligado em L bloqueia enquanto L >= D − N
const livreEm = (k, dia, janela) => !janela || !ultima.has(k) || ultima.get(k) < somarDias(dia, -janela);
const numLigado = new Set([...ultima.keys()]);

function candidatos(setores) {
  if (!setores.length) return [];
  return q(`SELECT a.id, a.telefone, a.codigo_ibge codigo, a.uf, a.setor FROM contatos_ativo a JOIN municipios m ON m.codigo_ibge = a.codigo_ibge
    WHERE (a.uf, a.setor) IN (VALUES ${setores.map(() => "(?, ?)").join(", ")}) AND a.telefone_valido = 1 AND a.telefone IS NOT NULL
      AND COALESCE(a.contato_inexistente, 0) = 0 AND COALESCE(a.linha_oculta, 0) = 0`, ...setores.flatMap((s) => [s.uf, s.setor]))
    .map((c) => ({ ...c, k: chave(c.telefone) })).filter((c) => c.k);
}
// medidas de um conjunto de contatos (já cortado pela faixa)
function medir(cs, bloqTelefoneTipo = null) {
  const tel = new Map(); // k → {livre}
  for (const c of cs) {
    const t = tel.get(c.k) ?? tel.set(c.k, { contatos: 0, livres: 0, mun: c.codigo }).get(c.k);
    t.contatos++;
    if (!bloqContato.has(c.id) && !(bloqTelefoneTipo && bloqTelefoneTipo.has(c.k))) t.livres++;
  }
  const v = [...tel.entries()];
  const livres = v.filter(([, t]) => t.livres > 0);
  return {
    linhas: cs.length, telefones: tel.size, municipios: new Set(cs.map((c) => c.codigo)).size,
    livres: livres.length, livres15: livres.filter(([k]) => livreEm(k, INICIO, 15)).length, livresEstrito: livres.filter(([k]) => livreEm(k, INICIO, 30)).length,
    chaves: livres.map(([k]) => k),
    contatosLivres: v.reduce((s, [, t]) => s + t.livres, 0),
  };
}
const linhaTabela = (rot, m) => console.log(`  ${pad(rot, 12)}${num(m.municipios, 5)}${num(m.linhas, 7)}${num(m.telefones, 7)}${num(m.livres, 7)} = ${pad(dias(m.livres) + " d", 7)}${num(m.livres15, 7)} = ${pad(dias(m.livres15) + " d", 7)}${num(m.livresEstrito, 7)} = ${pad(dias(m.livresEstrito) + " d", 7)}${num(m.contatosLivres, 8)}`);
const cabec = () => console.log(`  ${pad("", 12)} mun. linhas  tel.  livres (regra atual)  nº bloqueado 15d  nº bloqueado 30d  contatos livres`);
// Simulação dia a dia (dias úteis do início a 15/12, POR_DIA por dia): com a
// janela, o número ligado em novembro VOLTA quando a ligação sai da janela —
// a foto do início subestima. Cada dia usa os livres naquele dia (o que foi
// ligado há mais tempo primeiro) e o número usado não volta no período.
function simular(chaves, janela) {
  const usados = new Set();
  const porDia = ate15.map((dia) => {
    const livres = chaves.filter((k) => !usados.has(k) && livreEm(k, dia, janela))
      .sort((a, b) => String(ultima.get(a) ?? "").localeCompare(String(ultima.get(b) ?? "")));
    const hoje = livres.slice(0, POR_DIA);
    hoje.forEach((k) => usados.add(k));
    return hoje.length;
  });
  const cheios = porDia.filter((n) => n === POR_DIA).length;
  const primeiroCurto = porDia.findIndex((n) => n < POR_DIA);
  return { cheios, primeiroCurto: primeiroCurto < 0 ? null : ate15[primeiroCurto], total: porDia.reduce((s, n) => s + n, 0), porDia };
}
const dm = (d) => (d ? `${d.slice(8)}/${d.slice(5, 7)}` : "—");

// ---------- 2. estoque por vendedor × bloco
console.log(`\n=== 2. ESTOQUE NA FAIXA VIGENTE EM ${INICIO} (a ${POR_DIA}/dia; dias = livres ÷ ${POR_DIA})`);
console.log(`  "livres": telefone com pelo menos um contato sem bloqueio pela regra atual (tipo novo → só bloqueio por contato).`);
console.log(`  "nº bloqueado 15d / 30d": tira também o número ligado nos últimos 15 / 30 dias corridos antes do início, por QUALQUER tipo`);
console.log(`  (rota com baixa ou saída no CDR) — foto do dia ${INICIO}; a simulação dia a dia (2b) devolve os números que saem da janela.`);
console.log(`  Faixas vigentes: ${vendedores.map((v) => `${v.nome} ${v.mun.size} mun. (até ${v.ate ?? "aberta"})`).join(" · ")}`);
const c1 = candidatos(bloco1), c2 = candidatos(bloco2);
for (const [rot, cs] of [["BLOCO 1 — IMERSÃO (prefeituras)", c1], ["BLOCO 2 — AGENDA 1º TRI (câmaras)", c2]]) {
  console.log(`\n  ${rot}`);
  cabec();
  for (const v of vendedores) linhaTabela(v.nome, medir(cs.filter((c) => v.mun.has(c.codigo))));
  linhaTabela("BASE INTEIRA", medir(cs));
  const fora = cs.filter((c) => !todosMun.has(c.codigo)).length;
  if (fora) console.log(`  ⚠ ${fora} linha(s) em município sem faixa vigente`);
}
// mesmo número nos dois blocos (prefeitura = câmara): um telefone por dia em todas as rotas
const k1 = new Set(c1.map((c) => c.k)), k2 = new Set(c2.map((c) => c.k));
// 2b. simulação dia a dia, bloco 1 e bloco 2 SÓ DE CÂMARA (bloqueio entre blocos, decisão de 2026-11-30)
const kPmSim = new Set(candidatos(abas.filter((a) => !ehCm(a.setor))).map((c) => c.k));
console.log(`
=== 2b. SIMULAÇÃO DIA A DIA, ${dm(ate15[0])} a 15/12 (${ate15.length} dias úteis, ${POR_DIA}/dia por bloco, sem complemento)`);
console.log(`  "cheios" = dias com ${POR_DIA} itens do bloco; "curto em" = 1º dia abaixo de ${POR_DIA} (dali em diante entra o complemento)`);
for (const [rot, cs] of [["BLOCO 1 — IMERSÃO", c1], ["BLOCO 2 — CÂMARAS (só de câmara)", c2.filter((c) => !kPmSim.has(c.k))]]) {
  console.log(`
  ${rot}`);
  console.log(`  ${pad("", 12)}  regra atual          bloqueio 15d          bloqueio 30d          itens/dia com 15d`);
  for (const v of vendedores) {
    const ch = medir(cs.filter((c) => v.mun.has(c.codigo))).chaves;
    const s0 = simular(ch, 0), s15 = simular(ch, 15), s30 = simular(ch, 30);
    const cel = (s) => pad(`${s.cheios}/${ate15.length} · curto ${dm(s.primeiroCurto)}`, 22);
    console.log(`  ${pad(v.nome, 12)}  ${cel(s0)}${cel(s15)}${cel(s30)}${s15.porDia.join(" ")}`);
  }
}
console.log(`\n  números que estão nos DOIS blocos: ${[...k1].filter((k) => k2.has(k)).length} de ${k1.size} (bloco 1) / ${k2.size} (bloco 2)`);
// Decisão do usuário (2026-11-30): número do bloco 1 fica BLOQUEADO no bloco 2
// (é o da prefeitura lançado na planilha da câmara). Quanto sobra de câmara?
//   "sem os do bloco 1" = o que o bloco 2 terá com o bloqueio decidido;
//   "só de câmara"      = número que não aparece em NENHUMA aba de prefeitura
//                         (qualquer setor PM, não só os 13 do bloco 1).
const kPm = new Set(candidatos(abas.filter((a) => !ehCm(a.setor))).map((c) => c.k));
console.log(`\n  BLOCO 2 COM O BLOQUEIO ENTRE BLOCOS (livres pela regra atual; dias a ${POR_DIA}/dia)`);
console.log(`  ${pad("", 12)}  todos   sem os do bloco 1   só de câmara (nenhuma aba PM)   só de câmara, sem repetir nº 30d`);
for (const v of [...vendedores, { nome: "BASE INTEIRA", mun: null }]) {
  const cs = c2.filter((c) => !v.mun || v.mun.has(c.codigo));
  const todos = medir(cs), semB1 = medir(cs.filter((c) => !k1.has(c.k))), soCm = medir(cs.filter((c) => !kPm.has(c.k)));
  console.log(`  ${pad(v.nome, 12)}${num(todos.livres, 7)}${num(semB1.livres, 9)} = ${pad(dias(semB1.livres) + " d", 9)}${num(soCm.livres, 12)} = ${pad(dias(soCm.livres) + " d", 18)}${num(soCm.livresEstrito, 10)} = ${dias(soCm.livresEstrito)} d`);
}
const munSoCm = new Set(c2.filter((c) => !kPm.has(c.k)).map((c) => c.codigo));
console.log(`  câmaras (municípios) com pelo menos um número só de câmara: ${munSoCm.size} de 694` +
  ` — as outras ficam fora da rota (decisão do usuário, 2026-11-30); lista: --camaras-csv`);
// bloco 1 por degrau do playbook (contato escolhido = 1º degrau disponível no número)
console.log(`\n  BLOCO 1 — em quantos números cada degrau é o 1º disponível (o contato que aparece na rota):`);
const ordem1 = new Map(bloco1.map((s, i) => [`${s.uf}|${s.setor}`, PLAYBOOK.findIndex((d) => d.some(([u, n]) => u === s.uf && (n === s.setor || norm(n) === norm(s.setor))))]));
for (const v of vendedores) {
  const melhor = new Map();
  for (const c of c1) if (v.mun.has(c.codigo) && !bloqContato.has(c.id)) { const o = ordem1.get(`${c.uf}|${c.setor}`); if (!melhor.has(c.k) || o < melhor.get(c.k)) melhor.set(c.k, o); }
  const cont = PLAYBOOK.map((_, i) => [...melhor.values()].filter((o) => o === i).length);
  console.log(`  ${pad(v.nome, 12)}${PLAYBOOK.map((d, i) => `${norm(d[0][1]).split(" ")[0].slice(0, 6)} ${cont[i]}`).join(" · ")}`);
}

// ---------- 3. depois que a faixa acaba
console.log(`\n=== 3. O QUE ENTRA DEPOIS QUE A FAIXA ACABA`);
console.log(`  a) soltar a faixa: as faixas cobrem ${todosMun.size} municípios (${q("SELECT COUNT(*) n FROM municipios WHERE uf IN ('PR','SC')")[0].n} em PR+SC) — a base inteira é a SOMA das faixas;`);
console.log(`     soltar só redistribui o que sobrar entre quem acaba antes, não cria estoque novo (ver BASE INTEIRA acima).`);
console.log(`  b) cursos do plano antigo ainda abertos (livres na faixa, regra atual: telefone já usado no MESMO tipo no período não volta):`);
const cursosAbertos = tem("fim_ano_cursos") ? q(`SELECT c.tipo_id tipoId, c.curso, c.captacao_de de, c.captacao_ate ate, c.papel, t.setores_json s FROM fim_ano_cursos c JOIN rota_tipos t ON t.id = c.tipo_id
  WHERE c.papel IN ('curso','2027') AND c.captacao_ate >= ? ORDER BY c.ordem`, INICIO) : [];
for (const c of cursosAbertos) {
  const usados = new Set(q(`SELECT i.telefone t FROM rota_itens i JOIN rotas r ON r.id = i.rota_id WHERE COALESCE(i.tipo_id, r.tipo_id) = ? AND r.data BETWEEN '2026-11-11' AND '2026-12-15'
    AND (r.data < ? OR i.baixa_metodo IS NOT NULL) AND i.telefone <> ''`, c.tipoId, INICIO).map((r) => chave(r.t)).filter(Boolean));
  const cs = candidatos(JSON.parse(c.s));
  console.log(`     ${pad(`${c.curso} (captação até ${c.ate.slice(8)}/${c.ate.slice(5, 7)})`, 62)}` +
    vendedores.map((v) => `${v.nome} ${medir(cs.filter((x) => v.mun.has(x.codigo)), usados).livres}`).join(" · "));
}
const autarq = abas.filter((a) => /AUTARQUIA|RPPS|CONSORCIO/.test(norm(a.setor)));
const ca = candidatos(autarq);
console.log(`  c) autarquias/RPPS/consórcios das PLANILHAS (${autarq.map((a) => `${a.uf}:${a.setor} ${a.n}`).join(", ") || "nenhuma aba"}):`);
console.log(`     ${vendedores.map((v) => `${v.nome} ${medir(ca.filter((x) => v.mun.has(x.codigo))).livres}`).join(" · ")} telefone(s) livre(s)`);
console.log(`  d) segunda passada no MESMO número pedindo o próximo setor do playbook: "contatos livres" − "livres" da tabela do bloco 1`);
for (const v of vendedores) { const m = medir(c1.filter((c) => v.mun.has(c.codigo))); console.log(`     ${pad(v.nome, 12)}${m.contatosLivres - m.livres} contato(s) de outro setor em números já na 1ª passada`); }

// ---------- 4. órgãos novos
console.log(`\n=== 4. ÓRGÃOS NOVOS (origem orgaos_novos)`);
const on = q(`SELECT c.id, c.pessoa_id pid, c.telefone, c.telefone_valido tv, c.entidade, c.contato_inexistente ci, c.linha_oculta lo FROM contatos_ativo c WHERE c.origem = 'orgaos_novos'`);
if (!on.length) console.log("  nenhum no banco");
else {
  const tipoEnt = (e) => { const n = norm(e || ""); return /CONSORCIO/.test(n) ? "consórcio" : /PREVID|RPPS|INSTITUTO/.test(n) ? "previdência" : /AUTARQ|SAMAE|SERVICO AUTONOMO|DEPARTAMENTO|FUNDACAO/.test(n) ? "autarquia/fundação" : "outro"; };
  const porTipo = {}; for (const o of on) porTipo[tipoEnt(o.entidade)] = (porTipo[tipoEnt(o.entidade)] || 0) + 1;
  console.log(`  total ${on.length} · com telefone válido ${on.filter((o) => o.tv === 1).length} · pela ENTIDADE: ${Object.entries(porTipo).map(([k, n]) => `${k} ${n}`).join(", ")}`);
  const nomes = new Map(q("SELECT id, nome FROM pessoas").map((p) => [p.id, p.nome]));
  const porP = new Map();
  for (const o of on) { const x = porP.get(o.pid) ?? porP.set(o.pid, { n: 0, tel: 0, livres: 0 }).get(o.pid); x.n++; if (o.tv === 1) x.tel++; if (!bloqContato.has(o.id) && !o.ci && !o.lo) x.livres++; }
  for (const [pid, x] of porP) console.log(`  ${pad(nomes.get(pid) ?? "(sem vendedor)", 12)} ${num(x.n, 4)} órgãos · ${num(x.tel, 3)} com telefone · ${num(x.livres, 4)} livres no início = ${dias(x.livres * POR_DIA / 20)} d a 20/dia`);
}

// ---------- 5. rotas e plano já existentes
console.log(`\n=== 5. ROTAS E PLANO A PARTIR DE ${INICIO}`);
const rotas = q(`SELECT p.nome, COUNT(DISTINCT r.id) rotas, SUM(i.extra = 0) base, SUM(i.extra = 1) extra, SUM(i.extra = 2) novos,
  COUNT(DISTINCT CASE WHEN i.baixa_metodo IS NOT NULL THEN r.id END) comBaixa, MIN(r.data) de, MAX(r.data) ate
  FROM rotas r JOIN pessoas p ON p.id = r.pessoa_id LEFT JOIN rota_itens i ON i.rota_id = r.id WHERE r.data >= ? GROUP BY p.id ORDER BY p.nome`, INICIO);
if (!rotas.length) console.log("  nenhuma rota gerada");
for (const r of rotas) console.log(`  ${pad(r.nome, 12)} ${r.rotas} rota(s) ${r.de} → ${r.ate} · itens base ${r.base} · extra ${r.extra} · órgãos ${r.novos} · com baixa ${r.comBaixa}${r.comBaixa ? " (ficam num refazer)" : ""}`);
if (tem("fim_ano_plano")) {
  const pl = q(`SELECT p.nome, COUNT(*) n, SUM(f.manual) man FROM fim_ano_plano f JOIN pessoas p ON p.id = f.pessoa_id WHERE f.data >= ? GROUP BY p.id ORDER BY p.nome`, INICIO);
  console.log(`  células do plano: ${pl.map((r) => `${r.nome} ${r.n}${r.man ? ` (${r.man} manual)` : ""}`).join(" · ") || "nenhuma"} · publicado em ${g("SELECT valor v FROM configuracoes WHERE chave = 'fim_ano_publicado_em'")?.v ?? "—"}`);
}
const camp = q(`SELECT c.id, p.nome, c.modo, c.vale_desde, c.tipo_id FROM rota_campanhas c LEFT JOIN pessoas p ON p.id = c.pessoa_id
  WHERE c.id IN (SELECT MAX(id) FROM rota_campanhas GROUP BY pessoa_id) ORDER BY p.nome`);
console.log(`  última campanha de cada dono: ${camp.map((c) => `${c.nome ?? "geral"} ${c.modo}${c.tipo_id ? "" : " ENCERRADA"} desde ${c.vale_desde}`).join(" · ")}`);

// ---------- 6. resíduo do Danilo
console.log(`\n=== 6. RESÍDUO DO DANILO`);
const dan = g("SELECT * FROM pessoas WHERE nome = 'Danilo'");
if (!dan) console.log("  pessoa Danilo não existe");
else {
  const ok = (cond, txt) => console.log(`  ${cond ? "✓" : "⚠"} ${txt}`);
  ok(dan.entra_painel === 0 && dan.entra_tv === 0 && dan.entra_feedback === 0, `flags painel/tv/feedback = ${dan.entra_painel}/${dan.entra_tv}/${dan.entra_feedback} (ativo ${dan.ativo}, ramal ${dan.ramal ?? "—"})`);
  const fx = q(`SELECT uf, inicio, fim, vigente_desde d, vigente_ate a FROM faixas_vendedor WHERE pessoa_id = ? AND (vigente_ate IS NULL OR vigente_ate >= '2026-11-13')`, dan.id);
  ok(!fx.length, `faixa vigente depois de 12/11: ${fx.map((f) => `${f.uf} ${f.inicio}→${f.fim} ${f.d}→${f.a ?? "aberta"}`).join(", ") || "nenhuma"}`);
  const rv = q(`SELECT ramal, vigente_desde d, vigente_ate a FROM ramal_vigencias WHERE pessoa_id = ? AND (vigente_ate IS NULL OR vigente_ate > '2026-11-12')`, dan.id);
  ok(!rv.length, `vigência de ramal aberta depois de 12/11: ${rv.map((r) => `${r.ramal} ${r.d}→${r.a ?? "aberta"}`).join(", ") || "nenhuma"}`);
  const rf = g(`SELECT COUNT(*) n, MIN(data) de, MAX(data) ate FROM rotas WHERE pessoa_id = ? AND data > '2026-11-12'`, dan.id);
  ok(!rf.n, `rotas depois de 12/11: ${rf.n}${rf.n ? ` (${rf.de} → ${rf.ate})` : ""}`);
  const cel = tem("fim_ano_plano") ? g(`SELECT COUNT(*) n FROM fim_ano_plano WHERE pessoa_id = ? AND data > '2026-11-12'`, dan.id).n : 0;
  ok(!cel, `células do plano depois de 12/11: ${cel}`);
  const cp = g(`SELECT modo, tipo_id, vale_desde FROM rota_campanhas WHERE pessoa_id = ? ORDER BY vale_desde DESC, id DESC LIMIT 1`, dan.id);
  ok(!cp || !cp.tipo_id, `última campanha própria: ${cp ? `${cp.modo} desde ${cp.vale_desde}${cp.tipo_id ? " — ABERTA" : " — encerrada"}` : "nenhuma"}`);
  const metas = q(`SELECT indicador, valor, vigente_desde d, vigente_ate a FROM metas WHERE pessoa_id = ? AND (vigente_ate IS NULL OR vigente_ate >= ?)`, dan.id, HOJE);
  console.log(`  · metas próprias vigentes: ${metas.map((m) => `${m.indicador} ${m.valor}`).join(", ") || "nenhuma"} (cota só aparece com faixa vigente hoje — ver faixa acima)`);
  const ct = g(`SELECT COUNT(*) n, SUM(origem = 'orgaos_novos') o FROM contatos_ativo WHERE pessoa_id = ?`, dan.id);
  ok(!ct.n, `contatos com ele como consultor: ${ct.n} (órgãos novos ${ct.o ?? 0})`);
  const cart = tem("carteiras") ? g(`SELECT COUNT(*) n FROM carteiras WHERE pessoa_id = ?`, dan.id).n : 0;
  ok(!cart, `carteiras: ${cart}`);
  const us = g(`SELECT COUNT(*) n, SUM(ativo) a FROM usuarios WHERE pessoa_id = ?`, dan.id);
  ok(!us.a, `usuários ativos: ${us.a ?? 0} (de ${us.n})`);
  const lig = g(`SELECT COUNT(*) n FROM ligacoes WHERE pessoa_id = ? AND data_hora >= '2026-11-13'`, dan.id).n;
  ok(!lig, `ligações no nome dele depois de 12/11: ${lig}`);
}
