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

// ======================================================================
// Cadernos da semana (fase 2) — painel da Rota do admin, só leitura
// ======================================================================
const cadsem = { semana: "", dados: null, lido: false, pessoa: "", dia: "", bloco: "", busca: "", soContatos: false };
const cadsemEl = {
  bloco: document.getElementById("cadsem-bloco"), resumo: document.getElementById("cadsem-resumo"), semana: document.getElementById("cadsem-semana"),
  pessoa: document.getElementById("cadsem-pessoa"), dia: document.getElementById("cadsem-dia"), blocoSel: document.getElementById("cadsem-bloco-sel"),
  busca: document.getElementById("cadsem-busca"), contatos: document.getElementById("cadsem-contatos"),
  grade: document.getElementById("cadsem-grade"), lista: document.getElementById("cadsem-lista"),
};
const DIAS_SEMANA = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];
const diaCurto = (iso) => `${DIAS_SEMANA[new Date(`${iso}T12:00:00Z`).getUTCDay()]} ${dataBr(iso).slice(0, 5)}`;
const cadsemLido = () => cadsem.lido;
const semNorm = (s) => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

async function cadernosSemanaCarregar() {
  if (!cadsemEl.bloco) return;
  cadsem.lido = true;
  try {
    const d = await chamarApi(`/api/rota/cadernos${cadsem.semana ? `?semana=${cadsem.semana}` : ""}`);
    cadsem.dados = d;
    cadsem.semana = d.semanaDe;
    if (cadsem.dia && !d.dias.includes(cadsem.dia)) cadsem.dia = "";
    if (cadsem.bloco && !d.blocos.includes(cadsem.bloco)) cadsem.bloco = "";
    cadsemEl.semana.textContent = `${dataBr(d.semanaDe)} a ${dataBr(d.semanaAte)}`;
    cadsemEl.resumo.textContent = `— ${d.totais.notas} anotação(ões) · ${d.totais.contatos} contato(s) criado(s)`;
    cadsemEl.pessoa.innerHTML = `<option value="">todos os vendedores</option>` +
      d.pessoas.map((p) => `<option value="${p.pessoaId}" ${String(p.pessoaId) === cadsem.pessoa ? "selected" : ""}>${escapeHtml(p.nome)}</option>`).join("");
    cadsemEl.dia.innerHTML = `<option value="">a semana toda</option>` +
      d.dias.map((x) => `<option value="${x}" ${x === cadsem.dia ? "selected" : ""}>${escapeHtml(diaCurto(x))}</option>`).join("");
    cadsemEl.blocoSel.innerHTML = `<option value="">todos os blocos</option>` +
      d.blocos.map((b) => `<option ${b === cadsem.bloco ? "selected" : ""}>${escapeHtml(b)}</option>`).join("");
    cadsemRender();
  } catch (e) {
    cadsemEl.lista.innerHTML = `<p class="login-erro">⚠ ${escapeHtml(e.message)}</p>`;
  }
}

function cadsemFiltradas() {
  const d = cadsem.dados;
  const termos = semNorm(cadsem.busca).split(/\s+/).filter(Boolean);
  return d.notas.filter((n) => {
    if (cadsem.pessoa && String(n.pessoaId) !== cadsem.pessoa) return false;
    if (cadsem.dia && n.data !== cadsem.dia) return false;
    if (cadsem.bloco && n.bloco !== cadsem.bloco) return false;
    if (cadsem.soContatos && !n.contatos.length) return false;
    if (!termos.length) return true;
    const c = n.contexto || {};
    const alvo = semNorm([n.texto, n.autor, n.bloco, c.tipo, c.setor, c.entidade, c.municipio, c.regional, c.responsavel,
      ...n.contatos.flatMap((x) => [x.responsavel, x.cargo, x.setor])].join(" "));
    return termos.every((t) => alvo.includes(t));
  });
}

function marcarBusca(texto) {
  const html = escapeHtml(texto);
  const termos = semNorm(cadsem.busca).split(/\s+/).filter((t) => t.length >= 2);
  if (!termos.length) return html;
  // marca só quando o termo aparece igual (sem acento não casa com acento aqui: é só realce)
  const re = new RegExp(`(${termos.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`, "gi");
  return html.replace(/(<[^>]*>)|([^<]+)/g, (m, tag, txt) => tag || txt.replace(re, "<mark>$1</mark>"));
}

function cadsemRender() {
  const d = cadsem.dados;
  // grade vendedor × dia: anotações (e contatos criados); clicar filtra
  const cel = (n, c, attrs, ativa) => `<td class="cadsem-cel ${n ? "" : "cadsem-zero"} ${ativa ? "cadsem-ativa" : ""}" ${attrs}>${n ? `${n}${c ? ` <small title="contatos criados">· ${c} 👤</small>` : ""}` : "—"}</td>`;
  cadsemEl.grade.querySelector("thead").innerHTML = `<tr><th style="text-align:left">Vendedor</th>${d.dias.map((x) => `<th>${escapeHtml(diaCurto(x))}</th>`).join("")}<th>Semana</th><th title="dias com rota na semana">Dias com rota</th></tr>`;
  cadsemEl.grade.querySelector("tbody").innerHTML = d.pessoas.map((p) => `<tr class="sem-clique">
      <td style="text-align:left">${escapeHtml(p.nome)}</td>
      ${d.dias.map((x) => cel(p.porDia[x]?.notas || 0, p.porDia[x]?.contatos || 0, `data-pessoa="${p.pessoaId}" data-dia="${x}"`, String(p.pessoaId) === cadsem.pessoa && x === cadsem.dia)).join("")}
      ${cel(p.notas, p.contatos, `data-pessoa="${p.pessoaId}" data-dia=""`, String(p.pessoaId) === cadsem.pessoa && !cadsem.dia)}
      <td>${p.diasComRota || "—"}</td></tr>`).join("") ||
    `<tr class="sem-clique"><td colspan="${d.dias.length + 3}" class="texto-suave">Ninguém com rota ou anotação nesta semana.</td></tr>`;

  const notas = cadsemFiltradas();
  if (!notas.length) {
    cadsemEl.lista.innerHTML = `<p class="texto-suave">${d.notas.length ? "Nenhuma anotação com esses filtros." : "Nenhuma anotação nesta semana."}</p>`;
    return;
  }
  const partes = [];
  let diaAtual = null;
  for (const n of notas) {
    if (n.data !== diaAtual) { diaAtual = n.data; partes.push(`<h3 class="cadsem-dia">${escapeHtml(diaCurto(n.data))}</h3>`); }
    const c = n.contexto;
    const contatos = n.contatos.length
      ? `<ul class="caderno-contatos">${n.contatos.map((x) => `<li>contato criado: ${marcarBusca(x.responsavel || "—")}${x.cargo ? ` (${marcarBusca(x.cargo)})` : ""} <span class="texto-suave">— ${escapeHtml(x.setor)}</span></li>`).join("")}</ul>` : "";
    partes.push(`<div class="cadsem-nota">
      <div class="cadsem-cab"><strong>${escapeHtml(n.autor)}</strong>
        <span class="chip" title="bloco da rota em que estava o item">${escapeHtml(n.bloco)}</span>
        ${c ? `<span>${marcarBusca(descreverContexto(c))}</span>${c.tipo ? ` <span class="texto-suave">· ${escapeHtml(c.tipo)}</span>` : ""}${c.regional ? ` <span class="texto-suave">· ${escapeHtml([c.uf, c.regional].filter(Boolean).join(" "))}</span>` : ""}` : ""}
        <span class="texto-suave">${escapeHtml(horaCurta(n.criadoEm))}${n.atualizadoEm && n.atualizadoEm !== n.criadoEm ? ` · editada ${escapeHtml(horaCurta(n.atualizadoEm))}` : ""}</span>
        <button type="button" class="btn-mini cadsem-abrir" data-abrir-pessoa="${n.pessoaId}" data-abrir-data="${n.data}" title="abrir a rota e o caderno deste vendedor neste dia">abrir a rota</button></div>
      ${n.texto.trim() ? `<p class="cadsem-texto">${marcarBusca(n.texto)}</p>` : ""}
      ${contatos}</div>`);
  }
  cadsemEl.lista.innerHTML = `<p class="texto-suave">${notas.length} de ${d.notas.length} anotação(ões)</p>` + partes.join("");
}

if (cadsemEl.bloco) {
  const irSemana = (dias) => {
    const base = cadsem.semana || cadsem.dados?.hoje;
    if (!base) return;
    const x = new Date(`${base}T12:00:00Z`); x.setUTCDate(x.getUTCDate() + dias);
    cadsem.semana = x.toISOString().slice(0, 10);
    cadsem.dia = "";
    cadernosSemanaCarregar();
  };
  document.getElementById("cadsem-ant").addEventListener("click", () => irSemana(-7));
  document.getElementById("cadsem-prox").addEventListener("click", () => irSemana(7));
  document.getElementById("cadsem-hoje").addEventListener("click", () => { cadsem.semana = ""; cadsem.dia = ""; cadernosSemanaCarregar(); });
  cadsemEl.pessoa.addEventListener("change", (ev) => { cadsem.pessoa = ev.target.value; cadsemRender(); });
  cadsemEl.dia.addEventListener("change", (ev) => { cadsem.dia = ev.target.value; cadsemRender(); });
  cadsemEl.blocoSel.addEventListener("change", (ev) => { cadsem.bloco = ev.target.value; cadsemRender(); });
  cadsemEl.contatos.addEventListener("change", (ev) => { cadsem.soContatos = ev.target.checked; cadsemRender(); });
  let tBusca = null;
  cadsemEl.busca.addEventListener("input", (ev) => { clearTimeout(tBusca); tBusca = setTimeout(() => { cadsem.busca = ev.target.value; cadsemRender(); }, 200); });
  cadsemEl.grade.addEventListener("click", (ev) => {
    const td = ev.target.closest("td[data-pessoa]");
    if (!td) return;
    const mesma = cadsem.pessoa === td.dataset.pessoa && cadsem.dia === td.dataset.dia;
    cadsem.pessoa = mesma ? "" : td.dataset.pessoa;
    cadsem.dia = mesma ? "" : td.dataset.dia;
    cadsemEl.pessoa.value = cadsem.pessoa;
    cadsemEl.dia.value = cadsem.dia;
    cadsemRender();
  });
  cadsemEl.lista.addEventListener("click", (ev) => {
    const b = ev.target.closest("[data-abrir-pessoa]");
    if (!b) return;
    rotaUi.data = b.dataset.abrirData;
    rotaUi.pessoa = b.dataset.abrirPessoa;
    carregarRota().then(() => document.querySelector(".rota-topo").scrollIntoView({ behavior: "smooth", block: "start" })).catch((e) => avisar("⚠ " + e.message, true));
    carregarPainelRota().catch(() => {});
  });
}
