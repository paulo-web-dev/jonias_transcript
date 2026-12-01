"use strict";

// /prospeccao — CADERNO DO DIA na aba Rota (caderno.js no servidor, migração
// 49). Por vendedor + data da rota aberta; lista de anotações (a mais nova em
// cima), cada uma pode levar o item da rota selecionado. Salva sozinho ~0,8 s
// depois de parar de digitar; falha avisa e o texto fica na tela. O admin só
// lê. "Contato novo" cria o contato no órgão do item (município, UF e órgão
// vêm dele; consultor vazio; "já falei" desmarcado). Usa os globais de
// js/prospeccao.js (trab, el, chamarApi, postJson, avisar…) e js/rota.js (rotaUi).

const cad = {
  chave: "", data: "", pessoa: null, podeEscrever: false, rotaGeradaAte: null,
  notas: [], proximoLocal: 1, setores: new Map(), alvo: null, confirmarDuplicado: false,
};
const cadEl = {
  wrap: document.getElementById("rota-com-caderno"), caixa: document.getElementById("caderno"),
  data: document.getElementById("caderno-data"), sel: document.getElementById("caderno-selecionado"),
  acoes: document.getElementById("caderno-acoes"), lista: document.getElementById("caderno-lista"), dica: document.getElementById("caderno-dica"),
  modal: document.getElementById("modal-caderno-contato"), origem: document.getElementById("cc-origem"),
  nome: document.getElementById("cc-nome"), cargo: document.getElementById("cc-cargo"), telefone: document.getElementById("cc-telefone"),
  email: document.getElementById("cc-email"), setor: document.getElementById("cc-setor"), jaFalei: document.getElementById("cc-jafalei"),
  dup: document.getElementById("cc-duplicados"), avisoRota: document.getElementById("cc-aviso-rota"), erro: document.getElementById("cc-erro"),
  salvar: document.getElementById("cc-salvar"), salvarOutro: document.getElementById("cc-salvar-outro"),
};
const horaCurta = (iso) => { const d = new Date(iso); return isNaN(d) ? "" : d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" }); };
const diaSeguinte = (iso) => { const d = new Date(`${iso}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + 1); return d.toISOString().slice(0, 10); };
const casaDe = (orgao) => (orgao === "PM" ? "Prefeitura" : orgao === "CM" ? "Câmara" : orgao || "Órgão");
// "12 · Prefeitura de União do Oeste — TESOURARIA PM"
function descreverContexto(c) {
  if (!c) return "";
  const quem = c.entidade || (c.municipio ? `${casaDe(c.orgao)} de ${c.municipio}` : casaDe(c.orgao));
  return `${c.rotulo ? `${c.rotulo} · ` : ""}${quem} — ${c.setor}`;
}

// ---------- recolher (preferência do navegador) ----------
function cadernoFechado() { try { return localStorage.getItem("caderno-fechado") === "1"; } catch { return false; } }
// `salvar = false`: recolhimento automático (gaveta aberta) — não vira preferência
function aplicarRecolhido(fechado, salvar = true) {
  cadEl.wrap.classList.toggle("caderno-fechado", fechado);
  const b = document.getElementById("caderno-recolher");
  b.textContent = fechado ? "⟨" : "⟩";
  b.title = fechado ? "abrir o caderno" : "recolher o caderno";
  if (salvar) try { localStorage.setItem("caderno-fechado", fechado ? "1" : "0"); } catch { /* sem storage: só nesta tela */ }
}
document.getElementById("caderno-recolher").addEventListener("click", () => {
  const fechar = !cadEl.wrap.classList.contains("caderno-fechado");
  // reabriu com a gaveta aberta: escolha dele — não recolhemos mais sozinhos nesta tela
  if (!fechar && !el.gaveta.classList.contains("oculto")) cad.naoRecolherSozinho = true;
  cad.recolhidoSozinho = false;
  aplicarRecolhido(fechar);
});
aplicarRecolhido(cadernoFechado());

// Tela estreita (decisão do usuário, 2026-12-01): a gaveta abrindo na Rota
// recolhe o caderno sozinha, sem gravar preferência; fechando a gaveta, ele
// volta. Se o vendedor reabrir o caderno com a gaveta aberta, vale a escolha
// dele até sair da página — ele está no telefone, não pode brigar com painel.
const LARGURA_APERTADA = 1700;
new MutationObserver(() => {
  const gavetaAberta = !el.gaveta.classList.contains("oculto");
  if (gavetaAberta) {
    if (trab.modo !== "rota" || cad.naoRecolherSozinho || window.innerWidth >= LARGURA_APERTADA) return;
    if (!cadEl.wrap.classList.contains("caderno-fechado")) { cad.recolhidoSozinho = true; aplicarRecolhido(true, false); }
  } else if (cad.recolhidoSozinho) {
    cad.recolhidoSozinho = false;
    aplicarRecolhido(false, false);
  }
}).observe(el.gaveta, { attributes: true, attributeFilter: ["class"] });

// ---------- item selecionado na rota ----------
function itemSelecionado() {
  if (trab.modo !== "rota" || !trab.selecionado) return null;
  const o = trab.porId.get(trab.selecionado);
  if (!o?.rotaItem) return null;
  return {
    rotaItemId: o.rotaItem.id, contatoId: o.id, uf: ufDoCodigo(o.codigo_ibge), setor: o.setor,
    contexto: { rotulo: String(o.rotaRotulo ?? ""), uf: ufDoCodigo(o.codigo_ibge), setor: o.setor, orgao: o.orgao, entidade: o.entidade || null, municipio: o.municipioNome || o.municipio_texto || null, regional: o.regionalSigla || null },
  };
}
function cadernoSelecao() {
  if (!cad.chave) return;
  const it = itemSelecionado();
  cadEl.sel.innerHTML = it
    ? `<small class="texto-suave">selecionado na rota</small><br><strong>${escapeHtml(descreverContexto(it.contexto))}</strong>`
    : `<small class="texto-suave">nenhum item selecionado — clique numa linha da rota para a anotação levar o órgão</small>`;
  document.getElementById("caderno-contato").disabled = !it;
}

// ---------- carregar ----------
async function cadernoCarregar() {
  const d = rotaUi.dados;
  const pessoa = d?.rota?.pessoaId ?? (rotaUi.admin ? null : "eu");
  const data = d?.data;
  if (!data || pessoa === null) { cad.chave = ""; cadEl.wrap.classList.add("sem-caderno"); cadEl.caixa.classList.add("oculto"); return; }
  const chave = `${pessoa}|${data}`;
  cadEl.wrap.classList.remove("sem-caderno");
  cadEl.caixa.classList.remove("oculto");
  if (chave === cad.chave) { cadernoSelecao(); return; } // ↻ atualizar não apaga o que está sendo digitado
  salvarPendentes();
  cad.chave = chave;
  cadEl.lista.innerHTML = `<p class="texto-suave">carregando…</p>`;
  try {
    const q = new URLSearchParams({ data });
    if (pessoa !== "eu") q.set("pessoa", pessoa);
    const r = await chamarApi(`/api/rota/caderno?${q}`);
    if (cad.chave !== chave) return; // trocou de dia no meio
    Object.assign(cad, { data: r.data, pessoa: r.pessoaId, podeEscrever: r.podeEscrever, rotaGeradaAte: r.rotaGeradaAte });
    cad.notas = r.notas.map(notaLocal).reverse();
    cadEl.data.textContent = `· ${dataBr(r.data)}${r.podeEscrever ? "" : ` · ${r.nome || ""} (só leitura)`}`;
    cadEl.acoes.classList.toggle("oculto", !r.podeEscrever);
    cadEl.dica.textContent = r.podeEscrever
      ? "Salva sozinho. A anotação ligada a um item aparece também na gaveta do contato, para quem ligar para esse órgão depois. Teclas: A anota, C cria contato, Esc volta para a rota."
      : "O caderno é do vendedor: o administrador só lê.";
    renderizarNotas();
    cadernoSelecao();
  } catch (e) {
    cadEl.lista.innerHTML = `<p class="login-erro">⚠ ${escapeHtml(e.message)}</p>`;
  }
}

function notaLocal(n) {
  return { lid: cad.proximoLocal++, id: n.id, data: n.data, texto: n.texto, rotaItemId: n.rotaItemId, contatoId: n.contatoId,
    contexto: n.contexto, contatos: n.contatos || [], atualizadoEm: n.atualizadoEm, sujo: false, emVoo: false, deNovo: false, falhas: 0, t: null, confirmarApagar: false };
}

// ---------- render ----------
function htmlNota(n) {
  const ro = !cad.podeEscrever;
  const chip = n.contexto
    ? `<div class="caderno-chip" data-acao="ir" title="${n.rotaItemId ? "selecionar este item na rota" : "o item não está mais nesta rota (rota refeita) — o contato e o órgão ficam registrados"}">
         <span>${escapeHtml(descreverContexto(n.contexto))}</span>${ro ? "" : `<button type="button" data-acao="tirar" title="desligar a anotação do item">✕</button>`}</div>`
    : ro ? "" : `<div class="caderno-chip sem-item"><span class="texto-suave">sem item</span><button type="button" data-acao="ligar" title="ligar ao item selecionado na rota">＋ item selecionado</button></div>`;
  const contatos = n.contatos.length
    ? `<ul class="caderno-contatos">${n.contatos.map((c) => `<li>${escapeHtml(c.responsavel || "—")}${c.cargo ? ` (${escapeHtml(c.cargo)})` : ""} <span class="texto-suave">— ${escapeHtml(c.setor)}</span></li>`).join("")}</ul>` : "";
  const estado = n.atualizadoEm ? `salvo · ${horaCurta(n.atualizadoEm)}` : n.id ? "" : "nova — salva ao digitar";
  return `<div class="caderno-nota" data-lid="${n.lid}">${chip}
    <textarea ${ro ? "readonly" : ""} placeholder="o que apareceu na ligação: decisores, quem respondeu melhor, retorno…">${escapeHtml(n.texto)}</textarea>
    ${contatos}
    <div class="caderno-rodape"><span class="caderno-salvo texto-suave">${estado}</span>
      ${ro ? "" : `<span>${n.rotaItemId ? `<button type="button" class="btn-mini" data-acao="contato" title="contato novo no órgão deste item">+ contato desta ligação</button> ` : ""}<button type="button" class="btn-mini" data-acao="apagar">${n.confirmarApagar ? "apagar mesmo?" : "apagar"}</button></span>`}</div></div>`;
}
function renderizarNotas() {
  cadEl.lista.innerHTML = cad.notas.length ? cad.notas.map(htmlNota).join("")
    : `<p class="texto-suave">${cad.podeEscrever ? "Nada anotado neste dia ainda." : "Nada anotado neste dia."}</p>`;
}
function rerenderNota(n, focar = false) {
  const div = cadEl.lista.querySelector(`[data-lid="${n.lid}"]`);
  if (!div) return renderizarNotas();
  const ativo = document.activeElement === div.querySelector("textarea");
  div.outerHTML = htmlNota(n);
  if (ativo || focar) { const ta = cadEl.lista.querySelector(`[data-lid="${n.lid}"] textarea`); ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); }
}
function mostrarEstado(n, texto, erro = false) {
  const s = cadEl.lista.querySelector(`[data-lid="${n.lid}"] .caderno-salvo`);
  if (s) { s.textContent = texto; s.classList.toggle("erro", erro); }
}
const notaDe = (alvo) => cad.notas.find((n) => n.lid === Number(alvo.closest("[data-lid]")?.dataset.lid));

// ---------- salvar ----------
function agendar(n) {
  n.sujo = true;
  mostrarEstado(n, "…");
  clearTimeout(n.t);
  n.t = setTimeout(() => salvarNota(n), 800);
}
async function salvarNota(n) {
  clearTimeout(n.t);
  if (n.emVoo) { n.deNovo = true; return; }
  if (!n.sujo) return;
  if (!n.id && !n.texto.trim()) { n.sujo = false; return; } // rascunho vazio não vira linha no banco
  n.sujo = false; n.emVoo = true;
  mostrarEstado(n, "salvando…");
  try {
    const r = n.id
      ? await postJson(`/api/rota/caderno/notas/${n.id}`, { texto: n.texto }, "PATCH")
      : await postJson("/api/rota/caderno/notas", { data: n.data, texto: n.texto, rotaItemId: n.rotaItemId || null });
    Object.assign(n, { id: r.id, atualizadoEm: r.atualizadoEm, contexto: r.contexto, rotaItemId: r.rotaItemId, contatoId: r.contatoId, falhas: 0 });
    mostrarEstado(n, `salvo · ${horaCurta(r.atualizadoEm)}`);
  } catch (e) {
    n.sujo = true; n.falhas++;
    const tentar = n.falhas < 4;
    mostrarEstado(n, `⚠ não salvou: ${e.message}. O texto continua aqui${tentar ? " — tentando de novo…" : "; copie antes de sair."}`, true);
    if (tentar) n.t = setTimeout(() => salvarNota(n), 4000);
  } finally {
    n.emVoo = false;
    if (n.deNovo) { n.deNovo = false; salvarNota(n); }
  }
}
function salvarPendentes() { for (const n of cad.notas) if (n.sujo) salvarNota(n); }
window.addEventListener("beforeunload", (ev) => {
  if (cad.notas.some((n) => n.emVoo || (n.sujo && (n.id || n.texto.trim())))) { salvarPendentes(); ev.preventDefault(); ev.returnValue = ""; }
});

// ---------- ações ----------
function novaAnotacao() {
  if (!cad.chave || !cad.podeEscrever) return;
  if (cadEl.wrap.classList.contains("caderno-fechado")) {
    if (!el.gaveta.classList.contains("oculto")) cad.naoRecolherSozinho = true; // abriu de propósito com a gaveta aberta
    cad.recolhidoSozinho = false;
    aplicarRecolhido(false);
  }
  const it = itemSelecionado();
  const n = notaLocal({ id: null, data: cad.data, texto: "", rotaItemId: it?.rotaItemId ?? null, contatoId: it?.contatoId ?? null, contexto: it?.contexto ?? null });
  cad.notas.unshift(n);
  renderizarNotas();
  const ta = cadEl.lista.querySelector(`[data-lid="${n.lid}"] textarea`);
  ta.focus();
  ta.scrollIntoView({ block: "nearest" });
}
document.getElementById("caderno-nova").addEventListener("click", novaAnotacao);
document.getElementById("caderno-contato").addEventListener("click", () => abrirContatoNovo(null));

cadEl.lista.addEventListener("input", (ev) => {
  if (!ev.target.matches("textarea")) return;
  const n = notaDe(ev.target);
  if (!n || !cad.podeEscrever) return;
  n.texto = ev.target.value;
  agendar(n);
});
cadEl.lista.addEventListener("keydown", (ev) => {
  if (!ev.target.matches("textarea")) return;
  const n = notaDe(ev.target);
  if (ev.key === "Escape" || (ev.key === "Enter" && (ev.ctrlKey || ev.metaKey))) {
    ev.preventDefault();
    if (n?.sujo) salvarNota(n);
    el.trabScroll.focus();
  }
});
cadEl.lista.addEventListener("focusout", (ev) => { if (ev.target.matches("textarea")) { const n = notaDe(ev.target); if (n?.sujo) salvarNota(n); } });

cadEl.lista.addEventListener("click", async (ev) => {
  const b = ev.target.closest("[data-acao]");
  if (!b) return;
  const n = notaDe(b);
  if (!n) return;
  const acao = b.dataset.acao;
  if (acao === "ir") {
    if (n.rotaItemId && n.contatoId && trab.porId.has(n.contatoId)) selecionar(n.contatoId, true);
    return;
  }
  if (acao === "contato") return abrirContatoNovo(n);
  if (acao === "apagar") {
    if (!n.confirmarApagar) { n.confirmarApagar = true; rerenderNota(n); setTimeout(() => { if (n.confirmarApagar) { n.confirmarApagar = false; rerenderNota(n); } }, 5000); return; }
    clearTimeout(n.t);
    try {
      if (n.id) await chamarApi(`/api/rota/caderno/notas/${n.id}`, { method: "DELETE" });
      cad.notas = cad.notas.filter((x) => x !== n);
      renderizarNotas();
    } catch (e) { avisar("⚠ " + e.message, true); }
    return;
  }
  if (acao === "tirar" || acao === "ligar") {
    ev.stopPropagation();
    const it = acao === "ligar" ? itemSelecionado() : null;
    if (acao === "ligar" && !it) return avisar("Selecione uma linha da rota primeiro.", true);
    if (!n.id) { // rascunho: só local
      Object.assign(n, { rotaItemId: it?.rotaItemId ?? null, contatoId: it?.contatoId ?? null, contexto: it?.contexto ?? null });
      return rerenderNota(n, true);
    }
    try {
      const r = await postJson(`/api/rota/caderno/notas/${n.id}`, { rotaItemId: it?.rotaItemId ?? null }, "PATCH");
      Object.assign(n, { rotaItemId: r.rotaItemId, contatoId: r.contatoId, contexto: r.contexto, atualizadoEm: r.atualizadoEm });
      rerenderNota(n);
    } catch (e) { avisar("⚠ " + e.message, true); }
  }
});

// teclas A (anotação) e C (contato novo) na aba Rota, fora de campos
document.addEventListener("keydown", (ev) => {
  if (ev.ctrlKey || ev.altKey || ev.metaKey || trab.modo !== "rota" || !cad.chave || !cad.podeEscrever) return;
  if (ev.target.matches("input, select, textarea") || trab.editando) return;
  if (document.getElementById("aba-rota").classList.contains("oculto") || document.querySelector(".modal:not(.oculto)")) return;
  const k = ev.key.toLowerCase();
  if (k === "a") { ev.preventDefault(); novaAnotacao(); }
  else if (k === "c" && itemSelecionado()) { ev.preventDefault(); abrirContatoNovo(null); }
});

// ---------- contato novo ----------
// UF: PR = códigos IBGE 41…, SC = 42…; sem município, o servidor descobre pelo item
const ufDoCodigo = (cod) => (String(cod || "").startsWith("42") ? "SC" : String(cod || "").startsWith("41") ? "PR" : null);
async function setoresDa(uf, rotaItemId) {
  const chave = uf || `item:${rotaItemId}`;
  if (!cad.setores.has(chave)) {
    const q = uf ? `uf=${encodeURIComponent(uf)}` : `item=${rotaItemId}`;
    cad.setores.set(chave, (await chamarApi(`/api/rota/caderno/setores?${q}`)).setores.map((s) => s.setor));
  }
  return cad.setores.get(chave);
}

function textoAvisoRota() {
  const ate = cad.rotaGeradaAte;
  const base = `O contato entra na base agora e já aparece na aba Trabalho: você pode ligar para ele por conta própria, quando quiser.`;
  const rota = ate ? ` Na rota obrigatória ele só pode entrar a partir de ${dataBr(diaSeguinte(ate))} — as rotas até ${dataBr(ate)} já estão geradas e não mudam.` : "";
  return base + rota + (cadEl.jaFalei.checked ? " Com “já falei”, ele fica ainda 30 dias fora da rota." : "");
}

// nota = a anotação de onde veio (o contato fica ligado a ela) ou null (item selecionado)
async function abrirContatoNovo(nota) {
  if (!cad.podeEscrever) return;
  let alvo;
  if (nota) {
    if (!nota.rotaItemId) return avisar("O item desta anotação não está mais na rota.", true);
    if (!nota.id) { await salvarNota(Object.assign(nota, { sujo: true })); if (!nota.id) return avisar("Escreva algo na anotação antes (ela precisa estar salva).", true); }
    const o = trab.porId.get(nota.contatoId);
    alvo = { rotaItemId: nota.rotaItemId, notaId: nota.id, uf: nota.contexto?.uf || ufDoCodigo(o?.codigo_ibge), setor: nota.contexto?.setor || o?.setor, contexto: nota.contexto };
  } else {
    const it = itemSelecionado();
    if (!it) return avisar("Selecione na rota o item da ligação.", true);
    alvo = { rotaItemId: it.rotaItemId, notaId: null, uf: it.uf, setor: it.setor, contexto: it.contexto };
  }
  cad.alvo = alvo;
  const c = alvo.contexto || {};
  cadEl.origem.innerHTML = `<strong>${escapeHtml(descreverContexto(c))}</strong><br><small class="texto-suave">${escapeHtml([c.uf || alvo.uf, c.regional].filter(Boolean).join(" · "))} — município e órgão vêm do item da rota${alvo.notaId ? "; o contato fica ligado à anotação" : ""}</small>`;
  limparFormContato(true);
  cadEl.modal.classList.remove("oculto");
  cadEl.nome.focus();
  try {
    const lista = await setoresDa(alvo.uf, alvo.rotaItemId);
    const setores = lista.includes(alvo.setor) ? lista : [alvo.setor, ...lista];
    cadEl.setor.innerHTML = setores.map((s) => `<option ${s === alvo.setor ? "selected" : ""}>${escapeHtml(s)}</option>`).join("");
  } catch (e) {
    cadEl.setor.innerHTML = `<option>${escapeHtml(alvo.setor)}</option>`;
  }
}

function limparFormContato(tudo) {
  for (const k of ["nome", "cargo", "telefone", "email"]) cadEl[k].value = "";
  if (tudo) cadEl.jaFalei.checked = false;
  cad.confirmarDuplicado = false;
  cadEl.dup.classList.add("oculto");
  cadEl.erro.classList.add("oculto");
  cadEl.salvar.textContent = "Salvar contato";
  cadEl.avisoRota.textContent = textoAvisoRota();
}
cadEl.jaFalei.addEventListener("change", () => { cadEl.avisoRota.textContent = textoAvisoRota(); });
for (const k of ["nome", "email"]) cadEl[k].addEventListener("input", () => {
  if (!cad.confirmarDuplicado) return;
  cad.confirmarDuplicado = false; cadEl.dup.classList.add("oculto"); cadEl.salvar.textContent = "Salvar contato";
});

async function salvarContatoNovo(outro) {
  const a = cad.alvo;
  if (!a) return;
  cadEl.erro.classList.add("oculto");
  if (!cadEl.nome.value.trim()) { cadEl.erro.textContent = "Informe o nome."; cadEl.erro.classList.remove("oculto"); return cadEl.nome.focus(); }
  const corpo = { rotaItemId: a.rotaItemId, notaId: a.notaId, responsavel: cadEl.nome.value, cargo: cadEl.cargo.value, telefone: cadEl.telefone.value,
    email: cadEl.email.value, setor: cadEl.setor.value, jaFalei: cadEl.jaFalei.checked, confirmarDuplicado: cad.confirmarDuplicado };
  cadEl.salvar.disabled = cadEl.salvarOutro.disabled = true;
  try {
    const r = await fetch("/api/rota/caderno/contatos", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(corpo) });
    if (r.status === 401) { location.href = "/login"; return; }
    const res = await r.json().catch(() => ({}));
    if (r.status === 409 && res.duplicados) {
      cad.confirmarDuplicado = true;
      cadEl.dup.innerHTML = `<strong>Parece que já existe:</strong><ul>${res.duplicados.map((d) => `<li>${escapeHtml(d.responsavel || "—")}${d.cargo ? ` (${escapeHtml(d.cargo)})` : ""} — ${escapeHtml(d.setor)}, ${escapeHtml(d.municipio || "")}${d.email ? ` · ${escapeHtml(d.email)}` : ""} <span class="texto-suave">(${escapeHtml(d.motivo)})</span></li>`).join("")}</ul>Se for outra pessoa, salve de novo para criar assim mesmo.`;
      cadEl.dup.classList.remove("oculto");
      cadEl.salvar.textContent = "Criar assim mesmo";
      return;
    }
    if (!r.ok) throw new Error(res.error || `erro ${r.status}`);
    avisar(`Contato criado: ${res.contato.responsavel}${res.registrado ? " (contato registrado)" : ""}.`);
    if (res.nota) { const n = cad.notas.find((x) => x.id === res.nota.id); if (n) { n.contatos = res.nota.contatos; rerenderNota(n); } }
    carregarTrabalho().catch(() => {}); // fora do Trabalho só invalida: a aba recarrega com o contato novo
    if (outro) { limparFormContato(false); cadEl.nome.focus(); }
    else { cadEl.modal.classList.add("oculto"); el.trabScroll.focus(); }
  } catch (e) {
    cadEl.erro.textContent = e.message;
    cadEl.erro.classList.remove("oculto");
  } finally {
    cadEl.salvar.disabled = cadEl.salvarOutro.disabled = false;
  }
}
cadEl.salvar.addEventListener("click", () => salvarContatoNovo(false));
cadEl.salvarOutro.addEventListener("click", () => salvarContatoNovo(true));
cadEl.modal.addEventListener("keydown", (ev) => {
  if (ev.key === "Enter" && ev.target.tagName !== "TEXTAREA" && ev.target.tagName !== "BUTTON") { ev.preventDefault(); salvarContatoNovo(false); }
  if (ev.key === "Escape") { cadEl.modal.classList.add("oculto"); el.trabScroll.focus(); }
});

// ---------- gaveta do contato (Trabalho e Rota) ----------
async function cadernoNaGaveta(contatoId, alvoId) {
  const alvo = document.getElementById(alvoId);
  if (!alvo) return;
  try {
    const { notas } = await chamarApi(`/api/rota/caderno/contato/${contatoId}`);
    if (!document.getElementById(alvoId)) return;
    alvo.innerHTML = notas.length
      ? `<ul class="gaveta-caderno">${notas.map((n) => `<li><span class="texto-suave">${escapeHtml(dataBr(n.data))} · ${escapeHtml(n.autor)}${n.relacao === "criado" ? " · este contato foi criado a partir desta anotação" : ""}${n.contexto && n.relacao === "criado" ? ` (ligação para ${escapeHtml(descreverContexto({ ...n.contexto, rotulo: "" }))})` : ""}</span><p>${escapeHtml(n.texto)}</p></li>`).join("")}</ul>`
      : `<p class="texto-suave">Nenhuma anotação de caderno sobre este contato.</p>`;
  } catch {
    alvo.textContent = "não foi possível carregar as anotações";
  }
}
