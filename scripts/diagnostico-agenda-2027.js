"use strict";
// SOMENTE LEITURA — rota da AGENDA 2027 (pedido de 2026-12-07): de 08/12 a
// 17/12 só Eduardo e Agnes, 60 por dia; Bianca e Frederico sem rota. Entra só
// contato cujo telefone NÃO teve ligação de saída no CDR entre 01/10 e 07/12,
// por qualquer ramal. Cada um na PRÓPRIA faixa; se faltar, a base é aberta.
// Mede, ANTES da migração (rodar DEPOIS de importar o CDR de 01/10 a 07/12):
//   1. o CDR da janela: ligações, saídas, números distintos, por ramal (2000 e
//      2004 inclusive, com ou sem dono), primeiro/último registro e dias úteis
//      sem nenhuma ligação (buraco no arquivo = número que parece livre e não é);
//   2. o tipo Turmas 2027 (abas) — a base da campanha;
//   3. estoque por vendedor na faixa vigente: telefones distintos, ligados na
//      janela, livres e dias a 60 por dia; o mesmo para as faixas da Bianca e
//      do Frederico (o que abriria) e para a base inteira; setores dos livres;
//   4. rotas já geradas do início em diante (o que a migração descarta e o que
//      fica por ter baixa) e a rota de hoje dos quatro.
// Não usa db.js nem rota.js e não grava nada.
//
//   node scripts/diagnostico-agenda-2027.js <banco.db> [--de=2026-10-01] [--ate=2026-12-07] [--inicio=2026-12-08] [--fim=2026-12-17] [--por-dia=60]
//   docker compose exec -T jonias node - /app/data/aula-ai.db < scripts/diagnostico-agenda-2027.js

const args = process.argv.slice(2);
const arquivo = args.find((a) => !a.startsWith("--"));
const opt = (n, p) => { const a = args.find((x) => x.startsWith(`--${n}=`)); return a ? a.slice(n.length + 3) : p; };
const DE = opt("de", "2026-10-01"), ATE = opt("ate", "2026-12-07");
const INICIO = opt("inicio", "2026-12-08"), FIM = opt("fim", "2026-12-17");
const POR_DIA = Number(opt("por-dia", "60"));
const RE = /^\d{4}-\d{2}-\d{2}$/;
if (!arquivo || ![DE, ATE, INICIO, FIM].every((d) => RE.test(d)) || !(POR_DIA > 0)) {
  console.error("uso: diagnostico-agenda-2027.js <banco.db> [--de=] [--ate=] [--inicio=] [--fim=] [--por-dia=60]");
  process.exit(1);
}
const Database = require("better-sqlite3");
const db = new Database(arquivo, { readonly: true, fileMustExist: true });
const q = (sql, ...a) => db.prepare(sql).all(...a);
const g = (sql, ...a) => db.prepare(sql).get(...a);
const norm = (s) => String(s).normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase()
  .replace(/[^A-Z0-9]+/g, " ").trim().replace(/(^| )D (?=[AEIOU])/g, "$1DO ");
const somarDias = (d, n) => { const x = new Date(d + "T12:00:00Z"); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
// chave do telefone: só dígitos, sem 0/55 iniciais, celular SEM o nono dígito
// (com e sem o 9 casam — a mesma variante aceita pelo cruzamento)
const chave = (t) => {
  let n = String(t || "").replace(/\D/g, "").replace(/^0+/, "");
  if (n.length > 11 && n.startsWith("55")) n = n.slice(2);
  if (n.length < 10) return null;
  const r = n.slice(2);
  return n.slice(0, 2) + (r.length === 9 && r[0] === "9" ? r.slice(1) : r);
};
const pad = (s, n) => String(s).padEnd(n);
const num = (v, n = 7) => String(v).padStart(n);
const br = (d) => d.split("-").reverse().join("/");
const feriados = new Set(q("SELECT data FROM feriados").map((r) => r.data));
const util = (d) => { const w = new Date(d + "T12:00:00Z").getUTCDay(); return w >= 1 && w <= 5 && !feriados.has(d); };
const diasUteis = (a, b) => { const r = []; for (let d = a; d <= b; d = somarDias(d, 1)) if (util(d)) r.push(d); return r; };
const HOJE = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());

const DIAS = diasUteis(INICIO, FIM);
const PRECISA = DIAS.length * POR_DIA;
console.log(`Agenda 2027 — banco ${arquivo} · hoje ${br(HOJE)} · user_version ${db.pragma("user_version", { simple: true })}`);
console.log(`Janela do CDR: ${br(DE)} a ${br(ATE)} · rota de ${br(INICIO)} a ${br(FIM)}: ${DIAS.length} dias úteis × ${POR_DIA} = ${PRECISA} números por vendedor`);
console.log(`  dias: ${DIAS.map(br).join(", ")}`);

// ---------------------------------------------------------------- 1. CDR
console.log(`\n== 1. CDR de ${br(DE)} a ${br(ATE)} ==`);
const J = [`${DE}T00:00:00`, `${ATE}T23:59:59`];
const tot = g(`SELECT COUNT(*) n, SUM(sentido = 'S') s, MIN(data_hora) a, MAX(data_hora) b FROM ligacoes WHERE data_hora BETWEEN ? AND ?`, ...J);
const saidas = q(`SELECT COALESCE(numero_externo, numero_b) n FROM ligacoes WHERE sentido = 'S' AND data_hora BETWEEN ? AND ?`, ...J);
const ligados = new Set(saidas.map((r) => chave(r.n)).filter(Boolean));
const todosNums = new Set(q(`SELECT COALESCE(numero_externo, CASE WHEN sentido = 'S' THEN numero_b ELSE numero_a END) n FROM ligacoes WHERE data_hora BETWEEN ? AND ?`, ...J)
  .map((r) => chave(r.n)).filter(Boolean));
console.log(`ligações: ${tot.n} (saída ${tot.s || 0}) · números distintos: ${todosNums.size} (todas as direções, ≥ 10 dígitos) · ${ligados.size} com SAÍDA (os que bloqueiam)`);
console.log(`primeiro registro ${tot.a || "—"} · último ${tot.b || "—"}`);
console.log(`por ramal (ligações / saídas / números com saída / dono no CDR):`);
for (const r of q(`SELECT l.ramal, COUNT(*) n, SUM(l.sentido = 'S') s, COUNT(DISTINCT CASE WHEN l.sentido = 'S' THEN COALESCE(l.numero_externo, l.numero_b) END) d,
                          GROUP_CONCAT(DISTINCT COALESCE(p.nome, '(sem dono)')) donos
                   FROM ligacoes l LEFT JOIN pessoas p ON p.id = l.pessoa_id WHERE l.data_hora BETWEEN ? AND ? GROUP BY l.ramal ORDER BY l.ramal`, ...J)) {
  console.log(`  ${pad(r.ramal ?? "(vazio)", 8)} ${num(r.n)} ${num(r.s || 0)} ${num(r.d)}   ${r.donos}`);
}
for (const ramal of ["2000", "2004"]) if (!g(`SELECT 1 FROM ligacoes WHERE ramal = ? AND data_hora BETWEEN ? AND ?`, ramal, ...J)) console.log(`  ⚠ ramal ${ramal}: NENHUMA ligação na janela`);
const porDia = new Map(q(`SELECT substr(data_hora, 1, 10) d, COUNT(*) n FROM ligacoes WHERE data_hora BETWEEN ? AND ? GROUP BY d`, ...J).map((r) => [r.d, r.n]));
const buracos = diasUteis(DE, ATE).filter((d) => !porDia.get(d));
console.log(buracos.length ? `⚠ dias úteis SEM nenhuma ligação no CDR (${buracos.length}): ${buracos.map(br).join(", ")} — número ligado nesses dias apareceria como livre`
  : `✓ todo dia útil da janela tem ligação no CDR`);
const fracos = diasUteis(DE, ATE).filter((d) => porDia.get(d) && porDia.get(d) < 40);
if (fracos.length) console.log(`  dias úteis com menos de 40 ligações (conferir): ${fracos.map((d) => `${br(d)} (${porDia.get(d)})`).join(", ")}`);
console.log(`últimas importações do CDR:`);
for (const r of q(`SELECT id, arquivo_nome, status, linhas_lidas, registros_novos, registros_atualizados, registros_identicos, concluido_em FROM importacoes WHERE tipo = 'cdr' ORDER BY id DESC LIMIT 3`)) {
  console.log(`  #${r.id} ${r.status} ${r.concluido_em || ""} ${r.arquivo_nome} — ${r.registros_novos} novas, ${r.registros_atualizados} atualizadas, ${r.registros_identicos} idênticas`);
}

// ---------------------------------------------------------------- 2. tipo
console.log(`\n== 2. Tipo Turmas 2027 ==`);
const t27 = g(`SELECT t.id, t.nome, t.cota, t.ativo, t.setores_json FROM fim_ano_cursos c JOIN rota_tipos t ON t.id = c.tipo_id WHERE c.papel = '2027'`)
  || g(`SELECT id, nome, cota, ativo, setores_json FROM rota_tipos WHERE nome LIKE '%2027%' ORDER BY id LIMIT 1`);
if (!t27) { console.log("⚠ tipo Turmas 2027 não encontrado"); process.exit(0); }
const setores = JSON.parse(t27.setores_json);
const existe = new Set(q(`SELECT DISTINCT uf || '|' || setor k FROM contatos_ativo`).map((r) => r.k));
const faltam = setores.filter((s) => !existe.has(`${s.uf}|${s.setor}`));
console.log(`#${t27.id} "${t27.nome}" · cota ${t27.cota} · ${t27.ativo ? "ativo" : "INATIVO"} · ${setores.length} abas (PR ${setores.filter((s) => s.uf === "PR").length}, SC ${setores.filter((s) => s.uf === "SC").length})`);
if (faltam.length) console.log(`⚠ abas do tipo sem nenhuma linha no banco: ${faltam.map((s) => `${s.uf} ${s.setor}`).join(", ")}`);
const abasFora = q(`SELECT uf, setor, COUNT(*) n FROM contatos_ativo WHERE COALESCE(origem, 'planilha') <> 'orgaos_novos' GROUP BY uf, setor`)
  .filter((r) => !setores.some((s) => s.uf === r.uf && s.setor === r.setor));
if (abasFora.length) console.log(`abas da base FORA do tipo: ${abasFora.map((r) => `${r.uf} ${r.setor} (${r.n})`).join(", ")}`);

// ---------------------------------------------------------------- 3. estoque
console.log(`\n== 3. Estoque (telefone válido, não inexistente, não oculto, município casado) ==`);
const valores = setores.map(() => "(?, ?)").join(", ");
const cand = q(`SELECT a.id, a.telefone, a.uf, a.setor, a.codigo_ibge c FROM contatos_ativo a JOIN municipios m ON m.codigo_ibge = a.codigo_ibge
  WHERE (a.uf, a.setor) IN (VALUES ${valores}) AND a.telefone_valido = 1 AND a.telefone IS NOT NULL
    AND COALESCE(a.contato_inexistente, 0) = 0 AND COALESCE(a.linha_oculta, 0) = 0`, ...setores.flatMap((s) => [s.uf, s.setor]))
  .map((c) => ({ ...c, k: chave(c.telefone) })).filter((c) => c.k);
// faixas vigentes no último dia da janela (as de hoje) — por pessoa, os municípios
const faixas = q(`SELECT f.pessoa_id pid, p.nome, f.uf, f.inicio, f.fim, f.vigente_desde, f.vigente_ate FROM faixas_vendedor f JOIN pessoas p ON p.id = f.pessoa_id
  WHERE f.vigente_desde <= ? AND (f.vigente_ate IS NULL OR f.vigente_ate >= ?) ORDER BY p.nome, f.uf, f.id`, ATE, ATE);
const munDe = new Map(), nomes = new Map();
for (const uf of [...new Set(faixas.map((f) => f.uf))]) {
  const ms = q("SELECT codigo_ibge c, nome FROM municipios WHERE uf = ?", uf).map((m) => ({ ...m, n: norm(m.nome) })).sort((a, b) => (a.n < b.n ? -1 : a.n > b.n ? 1 : 0));
  for (const f of faixas.filter((x) => x.uf === uf)) {
    const i = ms.findIndex((m) => m.n === norm(f.inicio)), j = ms.findIndex((m) => m.n === norm(f.fim));
    if (i < 0 || j < i) { console.log(`⚠ faixa ${f.nome} ${uf} ${f.inicio} → ${f.fim} não casou com o IBGE`); continue; }
    const s = munDe.get(f.pid) ?? munDe.set(f.pid, new Set()).get(f.pid);
    for (let x = i; x <= j; x++) s.add(ms[x].c);
    nomes.set(f.pid, f.nome);
  }
}
console.log(`faixas vigentes em ${br(ATE)} (vigência termina em): ${faixas.map((f) => `${f.nome} ${f.uf} ${f.inicio}–${f.fim} (até ${f.vigente_ate ? br(f.vigente_ate) : "—"})`).join(" · ")}`);
const medir = (lista) => {
  const tel = new Set(lista.map((c) => c.k));
  const livres = new Set([...tel].filter((k) => !ligados.has(k)));
  return { contatos: lista.length, telefones: tel.size, ligados: tel.size - livres.size, livres };
};
const linha = (rot, m) => console.log(`  ${pad(rot, 28)} ${num(m.contatos)} ${num(m.telefones)} ${num(m.ligados)} ${num(m.livres.size)}  ${num((m.livres.size / POR_DIA).toFixed(1), 6)} d  ${m.livres.size >= PRECISA ? "✓ dá" : `⚠ faltam ${PRECISA - m.livres.size}`}`);
console.log(`  ${pad("", 28)} ${num("contatos")} ${num("telef.")} ${num("ligados")} ${num("livres")}  dias a ${POR_DIA}  (precisa ${PRECISA})`);
const porPessoa = new Map();
for (const [pid, mun] of munDe) {
  const m = medir(cand.filter((c) => mun.has(c.c)));
  porPessoa.set(pid, m);
  linha(nomes.get(pid), m);
}
const naoNaFaixa = cand.filter((c) => ![...munDe.values()].some((s) => s.has(c.c)));
if (naoNaFaixa.length) linha("fora de toda faixa", medir(naoNaFaixa));
linha("BASE INTEIRA", medir(cand));
const alvo = [...nomes].filter(([, n]) => /^(Eduardo|Agnes)/i.test(n)).map(([pid]) => pid);
const abrir = [...nomes].filter(([, n]) => /^(Bianca|Frederico)/i.test(n)).map(([pid]) => pid);
if (alvo.length && abrir.length) {
  const livresAbrir = new Set(abrir.flatMap((pid) => [...porPessoa.get(pid).livres]));
  console.log(`  faixas da Bianca + Frederico (abririam): ${livresAbrir.size} números livres — ${(livresAbrir.size / (alvo.length * POR_DIA)).toFixed(1)} dia(s) para os dois`);
}
for (const pid of alvo) {
  const m = porPessoa.get(pid);
  const porSetor = new Map();
  const visto = new Set();
  for (const c of cand.filter((x) => munDe.get(pid).has(x.c) && m.livres.has(x.k))) {
    if (visto.has(c.k)) continue; visto.add(c.k);
    porSetor.set(`${c.uf} ${c.setor}`, (porSetor.get(`${c.uf} ${c.setor}`) || 0) + 1);
  }
  const top = [...porSetor].sort((a, b) => b[1] - a[1]);
  console.log(`  ${nomes.get(pid)} — livres por aba (1º contato do número): ${top.slice(0, 15).map(([s, n]) => `${s} ${n}`).join(" · ")}${top.length > 15 ? ` · +${top.length - 15} abas` : ""}`);
  const porUf = (uf) => [...m.livres].filter((k) => cand.some((c) => c.k === k && c.uf === uf && munDe.get(pid).has(c.c))).length;
  console.log(`    PR ${porUf("PR")} · SC ${porUf("SC")}`);
}
// livres que ainda assim entraram em rota no período (lista pronta, sem ligação)
const emRota = new Set(q(`SELECT i.telefone FROM rota_itens i JOIN rotas r ON r.id = i.rota_id WHERE r.data BETWEEN ? AND ?`, DE, ATE).map((r) => chave(r.telefone)).filter(Boolean));
const livresTodos = medir(cand).livres;
console.log(`dos ${livresTodos.size} números livres da base, ${[...livresTodos].filter((k) => emRota.has(k)).length} estiveram em alguma rota de ${br(DE)} a ${br(ATE)} sem ligação de saída no CDR (baixa manual ou não ligados)`);

// ---------------------------------------------------------------- 4. rotas
console.log(`\n== 4. Rotas a partir de ${br(INICIO)} e de hoje ==`);
for (const r of q(`SELECT p.nome, COUNT(DISTINCT r.id) rotas, MIN(r.data) de, MAX(r.data) ate, COUNT(i.id) itens, SUM(i.baixa_metodo IS NOT NULL) baixas
  FROM rotas r JOIN pessoas p ON p.id = r.pessoa_id LEFT JOIN rota_itens i ON i.rota_id = r.id WHERE r.data >= ? GROUP BY r.pessoa_id ORDER BY p.nome`, INICIO)) {
  console.log(`  ${pad(r.nome, 12)} ${r.rotas} rota(s) de ${br(r.de)} a ${br(r.ate)} · ${r.itens} itens · ${r.baixas || 0} com baixa${r.baixas ? " ⚠ (rota com baixa NÃO é descartada)" : ""}`);
}
for (const r of q(`SELECT p.nome, r.cota, COUNT(i.id) itens, SUM(i.extra = 0) obrig, SUM(i.extra = 0 AND i.baixa_metodo IS NOT NULL) feitas
  FROM rotas r JOIN pessoas p ON p.id = r.pessoa_id LEFT JOIN rota_itens i ON i.rota_id = r.id WHERE r.data = ? GROUP BY r.id ORDER BY p.nome`, HOJE)) {
  console.log(`  hoje ${br(HOJE)}: ${pad(r.nome, 12)} ${r.feitas || 0} de ${r.obrig} obrigatórias feitas (cota ${r.cota})`);
}
