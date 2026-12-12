// Calculadora de importação. Serve para a página (/app/calculadora) e para o
// bloco embutido nas etapas 3 e 8. Usa as funções puras de lib/calculadora.js.
//
// Três decisões que deixam a tela leve:
//  - a lista de produtos só aparece quando o aluno pesquisa algo;
//  - o frete é digitado pelo aluno (% da compra OU R$ por unidade), sem
//    precisar escolher um freteiro da lista;
//  - só quatro custos ficam à vista; o resto mora em "Mais custos".
import { esc, brl, usd, data } from "../lib/format.js";
import { skeletonLista, vazio, erro, toast } from "../lib/dom.js";
import {
  calcular, precoSugerido, lucroUnit, margemReal,
} from "../lib/calculadora.js";
import { cotacaoUSD } from "../lib/cotacao.js";
import { imprimirDocumento } from "../lib/imprimir.js";
import {
  buscarProdutos, configuracoes, mapaConfig,
  salvarSimulacao, listarSimulacoes, excluirSimulacao,
} from "../lib/dados.js";
import { soCalculadora } from "../auth.js";
import * as Upgrade from "../components/Upgrade.js";

const n2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const soDigitos = (s) => String(s || "").replace(/\D/g, "");

// Embalagem já vem preenchida com o valor que a maioria usa (editável).
const EMBALAGEM_PADRAO = 50;
// Percentual de frete mais comum; é só o ponto de partida do campo.
const FRETE_PCT_PADRAO = 18;

// Colunas do PDF, fora "Produto", que está sempre lá. `interna: true` marca o
// que o aluno NÃO mostra para o cliente dele — é o que ele pagou e o que
// ganha. Desligar todas elas transforma o documento num catálogo.
const PDF_COLUNAS = [
  { id: "qtd",         rotulo: "Qtd" },
  { id: "custo_unit",  rotulo: "Custo unitário", interna: true },
  { id: "preco_venda", rotulo: "Preço de venda" },
  { id: "custo_total", rotulo: "Custo total",    interna: true },
  { id: "venda_total", rotulo: "Venda total" },
  { id: "lucro",       rotulo: "Lucro líquido",  interna: true },
];

const PDF_PRESETS = {
  completo: {
    rotulo: "Completo",
    colunas: { qtd: true, custo_unit: true, preco_venda: true, custo_total: true, venda_total: true, lucro: true },
    indicadores: true, parametros: true,
  },
  catalogo: {
    rotulo: "Catálogo",
    colunas: { qtd: false, custo_unit: false, preco_venda: true, custo_total: false, venda_total: false, lucro: false },
    indicadores: false, parametros: false,
  },
};

// Só o que é estado; o rótulo do preset fica de fora.
const doPreset = (nome) => {
  const p = PDF_PRESETS[nome] || PDF_PRESETS.completo;
  return { colunas: { ...p.colunas }, indicadores: p.indicadores, parametros: p.parametros };
};

// A escolha fica no navegador: quem usa o PDF como catálogo não quer
// remarcar as caixas toda vez.
const PDF_CHAVE = "pa_pdf_colunas";
const lerPrefPdf = () => {
  try {
    const s = JSON.parse(localStorage.getItem(PDF_CHAVE));
    if (s?.colunas) {
      // Coluna nova em versão futura entra ligada em vez de sumir.
      const colunas = { ...doPreset("completo").colunas, ...s.colunas };
      return { colunas, indicadores: !!s.indicadores, parametros: !!s.parametros };
    }
  } catch {}
  return doPreset("completo");
};
const gravarPrefPdf = (p) => {
  try { localStorage.setItem(PDF_CHAVE, JSON.stringify(p)); } catch {}
};

export async function montar(ctx, app, container, opts = {}) {
  const brasil = ctx.perfil?.caminho === "brasil";
  const estado = {
    busca: "",
    produtos: [],
    itens: [],
    cotacao: 5.4, cotacaoFonte: "",
    freteModo: "percentual",   // "percentual" (% da compra) ou "valor" (R$/unidade)
    fretePct: FRETE_PCT_PADRAO,
    freteValor: 0,
    notaLigada: false,         // opcional: o aluno liga se for emitir
    notaValor: 0,              // quanto a nota custou, em reais
    embalagem: EMBALAGEM_PADRAO,
    frete_brasil: 0,
    transporte: 0,
    outros: 0,
    modo: opts.modoPreco || "margem",
    margem: null,
    precosVenda: {},
    pdf: lerPrefPdf(),   // colunas e blocos que vão para o PDF
    pdfAberto: false,    // painel de opções visível no resumo
  };

  container.innerHTML = skeletonLista(5);
  let config = {};
  try {
    const [cot, cfg] = await Promise.all([cotacaoUSD(), configuracoes()]);
    // No caminho Brasil o preço do item já é em reais: a conversão é 1 para 1.
    estado.cotacao = brasil ? 1 : n2(cot.valor);
    estado.cotacaoFonte = cot.fonte || "";
    config = mapaConfig(cfg);
  } catch (e) { container.innerHTML = erro(e.message); return; }

  // Mesma cobrança para todos os itens: é o aluno que diz como é cobrado.
  function freteDoItem() {
    if (brasil) return { tipo: null };
    return estado.freteModo === "percentual"
      ? { tipo: "percentual", valor: estado.fretePct }
      : { tipo: "fixo_unidade", valor: estado.freteValor };
  }

  function computar() {
    const itensCalc = estado.itens.map((it) => ({
      id: it.id, preco_usd: it.preco_usd, qtd: it.qtd, frete: freteDoItem(),
    }));
    return calcular(itensCalc, {
      cotacao: estado.cotacao,
      // Valor da nota em reais, digitado pelo aluno.
      nota: { ligada: !brasil && estado.notaLigada, valor: estado.notaValor },
      transporte: brasil ? 0 : estado.transporte,
      frete_brasil: estado.frete_brasil,
      embalagem: estado.embalagem,
      outros: estado.outros,
    });
  }

  // ----- busca de produtos (só busca quando há termo) -----
  async function carregarProdutos() {
    const t = estado.busca.trim();
    if (!t) { estado.produtos = []; return; }
    try { estado.produtos = (await buscarProdutos(t)) || []; }
    catch { estado.produtos = []; }
  }

  // ----- render -----
  const el = (id) => container.querySelector("#" + id);

  function renderShell() {
    container.innerHTML = `
      ${opts.embutido ? "" : `<h1>Calculadora</h1>
        <p class="sub">Quanto custa de verdade e por quanto revender.</p>
        ${soCalculadora(ctx) ? "" : `<p class="dica mt-2">Dica: a aula de como usar está na <a class="link" href="#/app/trilha/3">etapa 3 da trilha</a>.</p>`}`}
      <div class="calc-grid mt-3">
        <div class="calc-left">
          <div class="card">
            <h2><span class="passo">1</span> O que você vai comprar</h2>
            <input class="busca mt-3" id="busca-prod" placeholder="Pesquise o produto por nome, marca ou SKU"
              value="${esc(estado.busca)}" autocomplete="off">
            <div id="lista-produtos"></div>
            <button class="btn plain sm mt-3" data-acao="add-manual">+ Adicionar à mão</button>
            <div id="lista-itens" class="mt-3"></div>
          </div>
          <div class="card">
            <h2><span class="passo">2</span> Custos</h2>
            <div id="custos-corpo" class="mt-3"></div>
          </div>
        </div>
        <div class="calc-right"><div class="card res-fixo" id="resumo"></div></div>
      </div>
      <div class="card mt-3"><h2>Minhas simulações</h2><div id="lista-sim" class="mt-3"></div></div>
      ${opts.embutido || soCalculadora(ctx) ? "" : `<div class="mt-4">${Upgrade.faixa(ctx, {
        titulo: "Comprando junto, a conta fecha melhor",
        texto: "No Pro você entra no grupo de compras coletivas, divide o frete e manda a simulação para a mentoria revisar.",
      })}</div>`}
      <div class="calc-barra" id="calc-barra"></div>`;
    renderCustos();
    atualizarProdutos();
    atualizarItens();
    atualizarResumo();
    atualizarSimulacoes();
  }

  function atualizarProdutos() {
    const alvo = el("lista-produtos"); if (!alvo) return;
    // Sem pesquisa, nada de lista: a tela fica limpa.
    if (!estado.busca.trim()) { alvo.innerHTML = ""; return; }
    const p = estado.produtos;
    if (!p.length) {
      alvo.innerHTML = `<div class="estado mt-3">Nada encontrado para “${esc(estado.busca.trim())}”. Use “Adicionar à mão”.</div>`;
      return;
    }
    const cot = estado.cotacao;
    const maxA = p.reduce((m, x) => (x.atualizado_em && x.atualizado_em > m ? x.atualizado_em : m), "");
    alvo.innerHTML = `<p class="muted mt-3" style="font-size:12px">${p.length} ${p.length === 1 ? "resultado" : "resultados"}${maxA ? ` · preços de ${data(maxA)}` : ""} · confirme na loja</p>` +
      p.map((prod) => {
        const estoque = prod.em_estoque ? "" : '<span class="selo-dest" style="background:var(--err-soft);color:var(--err)">Indisponível</span>';
        const loja = prod.lojas?.nome ? ` · ${esc(prod.lojas.nome)}` : "";
        const aproxBrl = cot ? ` · ~${brl(prod.preco_usd * cot)}` : "";
        const foto = prod.imagem_url
          ? `<img class="prod-foto" src="${esc(prod.imagem_url)}" alt="" loading="lazy" onerror="this.style.visibility='hidden'">`
          : '<div class="prod-foto"></div>';
        return `<div class="prod-row">
          ${foto}
          <div class="prod-info"><b>${esc(prod.nome)}</b>
            <span class="muted">${esc(prod.marca || "")}${loja}</span>
            <span>${usd(prod.preco_usd)}${aproxBrl} ${estoque}</span></div>
          <button class="btn sm" data-acao="add" data-pid="${prod.id}" ${prod.em_estoque ? "" : "disabled"}>+</button>
        </div>`;
      }).join("");
  }

  function atualizarItens() {
    const alvo = el("lista-itens"); if (!alvo) return;
    if (!estado.itens.length) {
      alvo.innerHTML = vazio("Seu pedido está vazio. Pesquise um produto acima.");
      return;
    }
    alvo.innerHTML = `<b>Seu pedido (${estado.itens.length})</b>` + estado.itens.map((it) => `
      <div class="item-row">
        <div class="item-top"><b>${esc(it.nome)}</b><button class="x" data-acao="rem" data-id="${esc(it.id)}">remover</button></div>
        <div class="item-ctrl">
          <label>${brasil ? "Preço R$" : "Preço US$"} <input class="in-num" data-campo="preco_usd" data-id="${esc(it.id)}" type="number" min="0" step="0.01" value="${it.preco_usd}"></label>
          <div class="qty-sm"><button data-acao="qmenos" data-id="${esc(it.id)}">−</button><span>${it.qtd}</span><button data-acao="qmais" data-id="${esc(it.id)}">+</button></div>
          <span class="muted" style="font-size:13px">Custo/un: <b id="cu-${esc(it.id)}">—</b></span>
        </div>
      </div>`).join("");
  }

  function renderCustos() {
    const corpo = el("custos-corpo"); if (!corpo) return;
    const res = computar();
    const campo = (rot, nome, val, dica) => `
      <div class="custo-linha"><label>${rot}${dica ? `<span class="muted origem">${dica}</span>` : ""}</label>
        <input class="in-num" data-campo="${nome}" type="number" min="0" step="0.01" value="${val}"></div>`;

    const blocoFreteiro = brasil ? "" : `
      <div class="custo-linha"><label>Como o freteiro cobra<span class="muted origem">eletrônico costuma ser valor fixo; perfume, percentual</span></label>
        <div class="toggle-sel">
          <button class="chip-btn sm${estado.freteModo === "percentual" ? " on" : ""}" data-acao="frete-modo" data-val="percentual">% da compra</button>
          <button class="chip-btn sm${estado.freteModo === "valor" ? " on" : ""}" data-acao="frete-modo" data-val="valor">R$ por unidade</button>
        </div></div>
      <div class="custo-linha">
        <label>${estado.freteModo === "percentual" ? "Percentual do frete (%)" : "Valor por unidade (R$)"}</label>
        ${estado.freteModo === "percentual"
          ? `<input class="in-num" data-campo="fretePct" type="number" min="0" step="0.5" value="${estado.fretePct}">`
          : `<input class="in-num" data-campo="freteValor" type="number" min="0" step="1" value="${estado.freteValor}">`}
        <span class="muted origem" id="esp-frete">dá ${brl(res.freteiro_total)}</span></div>`;

    const blocoNota = brasil ? "" : `
      <div class="custo-linha"><label class="chk-inline"><input type="checkbox" data-sel="nota" ${estado.notaLigada ? "checked" : ""}>
        Vou emitir nota fiscal<span class="muted origem">opcional · quanto a nota custou</span></label>
        <input class="in-num" data-campo="notaValor" type="number" min="0" step="0.01" value="${estado.notaValor}" ${estado.notaLigada ? "" : "disabled"}>
        <span class="muted origem">R$</span></div>`;

    corpo.innerHTML = `
      ${brasil ? "" : `<div class="custo-linha"><label>Dólar hoje (R$)${estado.cotacaoFonte ? `<span class="muted origem">fonte: ${esc(estado.cotacaoFonte)}</span>` : ""}</label>
        <input class="in-num" data-campo="cotacao" type="number" min="0" step="0.01" value="${estado.cotacao}"></div>`}
      ${blocoFreteiro}
      ${blocoNota}
      ${campo("Embalagem / caixa (R$)", "embalagem", estado.embalagem)}
      <details class="mais-custos mt-2"${estado.frete_brasil || estado.transporte || estado.outros ? " open" : ""}>
        <summary>Mais custos (opcional)</summary>
        <div class="custo-linha"><label>Frete até sua casa (R$)</label>
          <input class="in-num" data-campo="frete_brasil" type="number" min="0" step="0.01" value="${estado.frete_brasil}">
          <a class="link" href="${esc(config.url_superfrete || "https://www.superfrete.com")}" target="_blank" rel="noopener">cotar</a></div>
        ${brasil ? "" : campo("Loja → transportadora (R$)", "transporte", estado.transporte)}
        ${campo("Outros custos (R$)", "outros", estado.outros)}
      </details>
      ${brasil ? '<span class="aviso mt-2">Caminho Brasil: o preço de cada item já é em reais (sem freteiro e sem nota).</span>' : ""}`;
  }

  function alertas(res) {
    const av = [];
    const lojas = [...new Set(estado.itens.map((i) => i.lojaMin).filter((v) => v != null))];
    if (estado.itens.length && lojas.length === 1 && res.somaUsd < lojas[0]) {
      av.push(`Este pedido está abaixo do mínimo da loja (${usd(lojas[0])}).`);
    }
    if (!brasil && estado.itens.length) {
      if (estado.freteModo === "percentual" && !estado.fretePct) av.push("Confirme o percentual do frete antes de comprar.");
      if (estado.freteModo === "valor" && !estado.freteValor) av.push("Confirme o valor por unidade com o freteiro.");
    }
    return av;
  }

  function atualizarResumo() {
    const res = computar();
    for (const it of estado.itens) {
      const linha = res.itens.find((l) => String(l.id) === String(it.id));
      const cu = el("cu-" + it.id); if (cu && linha) cu.textContent = brl(linha.custo_unit);
    }

    const alvo = el("resumo"); if (!alvo) return;
    const av = alertas(res);
    alvo.innerHTML = `
      <h2>Resumo</h2>
      ${brasil ? "" : `<div class="res-linha"><span>Compra em US$</span><b>${usd(res.somaUsd)}</b></div>`}
      <div class="res-linha"><span>Mercadoria</span><b>${brl(res.mercadoria_brl)}</b></div>
      <div class="res-comp mt-2">
        ${brasil ? "" : compLinha("Freteiro", res.freteiro_total)}
        ${brasil || !estado.notaLigada ? "" : compLinha("Nota fiscal", res.nota_valor)}
        ${estado.embalagem ? compLinha("Embalagem", estado.embalagem) : ""}
        ${estado.frete_brasil ? compLinha("Frete Brasil", estado.frete_brasil) : ""}
        ${estado.transporte && !brasil ? compLinha("Transporte", estado.transporte) : ""}
        ${estado.outros ? compLinha("Outros", estado.outros) : ""}
      </div>
      <hr class="sep">
      <div class="res-linha grande"><span>Custo total</span><b>${brl(res.custo_total)}</b></div>
      <div class="res-linha destaque"><span>Custo por unidade</span><b>${brl(res.custo_medio)}</b></div>
      ${av.map((a) => `<span class="aviso mt-2">${esc(a)}</span>`).join("")}
      ${estado.itens.length ? blocoPreco(res) : '<p class="muted mt-3" style="font-size:13px">Adicione produtos para ver a conta.</p>'}
      <p class="muted mt-3" style="font-size:12px">Valores estimados. Confirme dólar, frete e taxas antes de comprar.</p>
      ${estado.itens.length ? `<div class="res-acoes mt-3">
        <button class="btn sm" data-acao="salvar">Salvar</button>
        <button class="btn plain sm" data-acao="abrir-pdf">Exportar PDF</button>
        <button class="btn plain sm" data-acao="compartilhar">Compartilhar</button>
        <button class="btn plain sm" data-acao="montar-pedido">Montar pedido</button></div>
        ${estado.pdfAberto ? painelPdf() : ""}` : ""}`;

    const barra = el("calc-barra");
    if (barra) barra.innerHTML = estado.itens.length
      ? `<span>Custo/un: <b>${brl(res.custo_medio)}</b></span><a class="link" href="#resumo">Ver resumo</a>` : "";
  }

  const compLinha = (rot, val) => `<div class="res-d"><span>${rot}</span><span>${brl(val)}</span></div>`;

  // Painel de opções do PDF. Abre dentro do resumo (não é modal: o resumo já
  // é redesenhado inteiro a cada mudança, e o painel acompanha).
  function painelPdf() {
    const p = estado.pdf;
    const atual = Object.entries(PDF_PRESETS).find(([, v]) =>
      v.indicadores === p.indicadores && v.parametros === p.parametros &&
      PDF_COLUNAS.every((c) => !!v.colunas[c.id] === !!p.colunas[c.id]))?.[0];

    const caixa = (id, rotulo, marcado, dica = "") => `
      <label class="pdf-opt"><input type="checkbox" data-sel="pdf" data-campo="${id}" ${marcado ? "checked" : ""}>
        <span>${rotulo}${dica ? `<small>${dica}</small>` : ""}</span></label>`;

    return `<div class="pdf-painel mt-3">
      <div class="row-between">
        <strong>O que vai no PDF</strong>
        <button class="link" data-acao="fechar-pdf">Fechar</button>
      </div>
      <div class="chips mt-2">${Object.entries(PDF_PRESETS).map(([id, v]) =>
        `<button class="chip-btn sm${atual === id ? " on" : ""}" data-acao="pdf-preset" data-val="${id}">${v.rotulo}</button>`).join("")}</div>
      <p class="muted mt-2" style="font-size:12px">Catálogo deixa só o produto e o preço de venda —
        é a versão que você mostra para o cliente.</p>

      <div class="pdf-opts mt-2">
        ${PDF_COLUNAS.map((c) => caixa(c.id, c.rotulo, p.colunas[c.id], c.interna ? "seu custo" : "")).join("")}
      </div>
      <div class="pdf-opts mt-2">
        ${caixa("indicadores", "Indicadores", p.indicadores, "totais e margem no rodapé")}
        ${caixa("parametros", "Parâmetros", p.parametros, "dólar, frete e margem usados")}
      </div>

      <div class="res-acoes mt-3">
        <button class="btn sm" data-acao="exportar-pdf">Gerar PDF</button>
      </div>
    </div>`;
  }

  function blocoPreco(res) {
    const seletor = `<div class="modo-sel mt-3">
      <button class="chip-btn sm${estado.modo === "margem" ? " on" : ""}" data-acao="modo" data-val="margem">Quero uma margem</button>
      <button class="chip-btn sm${estado.modo === "preco" ? " on" : ""}" data-acao="modo" data-val="preco">Já sei o preço</button></div>`;

    if (estado.modo === "margem") {
      const presets = [0.3, 0.5, 1].map((m) =>
        `<button class="chip-btn sm${estado.margem === m ? " on" : ""}" data-acao="margem" data-val="${m}">${m * 100}%</button>`).join("");
      const custom = `<label class="mt-2" style="display:block;font-size:13px">Outra margem (%)
        <input class="in-num" data-campo="margemCustom" type="number" min="0" step="1" value="${estado.margem != null ? n2(estado.margem * 100) : ""}"></label>`;
      let tabela = '<p class="muted mt-3" style="font-size:13px">Escolha uma margem para ver o preço sugerido.</p>';
      if (estado.margem != null) {
        tabela = `<table class="tabela mt-3"><thead><tr><th>Produto</th><th>Custo unitário</th><th>Sugerido</th></tr></thead><tbody>${
          estado.itens.map((it) => {
            const l = res.itens.find((x) => String(x.id) === String(it.id));
            const sug = precoSugerido(l.custo_unit, estado.margem, 0);
            return `<tr><td>${esc(it.nome)}</td><td>${brl(l.custo_unit)}</td>
              <td><b>${sug == null ? "—" : brl(sug)}</b></td></tr>`;
          }).join("")}</tbody></table>`;
      }
      return `<hr class="sep"><h2>Preço de venda</h2>${seletor}<div class="chips mt-2">${presets}</div>${custom}${tabela}`;
    }

    const linhas = estado.itens.map((it) => {
      const l = res.itens.find((x) => String(x.id) === String(it.id));
      const pv = estado.precosVenda[it.id];
      return `<tr><td>${esc(it.nome)}</td>
        <td><input class="in-num" data-campo="precoVenda" data-id="${esc(it.id)}" type="number" min="0" step="0.01" value="${pv ?? ""}"></td>
        <td id="lu-${esc(it.id)}">${pv ? celulaLucro(pv, l.custo_unit) : "—"}</td></tr>`;
    }).join("");
    return `<hr class="sep"><h2>Preço de venda</h2>${seletor}
      <table class="tabela mt-3"><thead><tr><th>Produto</th><th>Preço venda</th><th>Lucro/un</th></tr></thead><tbody>${linhas}</tbody></table>`;
  }

  const celulaLucro = (pv, custo_unit) =>
    `${brl(lucroUnit(pv, custo_unit, 0))} <span class="muted">(${n2(margemReal(pv, custo_unit, 0) * 100)}%)</span>`;

  async function atualizarSimulacoes() {
    const alvo = el("lista-sim"); if (!alvo) return;
    let sims = [];
    try { sims = (await listarSimulacoes()) || []; } catch { sims = []; }
    if (!sims.length) { alvo.innerHTML = vazio("Nenhuma simulação salva ainda."); return; }
    alvo.innerHTML = sims.map((s) => `<div class="sim-row">
      <div><b>${esc(s.nome || "Sem nome")}</b><span class="muted"> · ${data(s.criada_em)}</span></div>
      <div class="sim-acoes">
        <button class="link" data-acao="abrir-sim" data-id="${s.id}">Abrir</button>
        <button class="link" data-acao="dup-sim" data-id="${s.id}">Duplicar</button>
        <button class="link" data-acao="del-sim" data-id="${s.id}">Excluir</button></div></div>`).join("");
    estado._sims = sims;
  }

  // ----- ações -----
  function addProduto(prod) {
    estado.itens.push({
      id: "p" + prod.id + "-" + Date.now(), nome: prod.nome, marca: prod.marca, sku: prod.sku,
      loja: prod.lojas?.nome, lojaId: prod.loja_id, lojaWhats: prod.lojas?.whatsapp, lojaMin: prod.lojas?.minimo_usd,
      preco_usd: +prod.preco_usd || 0, qtd: 1, url: prod.url,
    });
    atualizarItens(); atualizarResumo();
  }

  const parametros = () => ({
    cotacao: estado.cotacao,
    freteModo: estado.freteModo, fretePct: estado.fretePct, freteValor: estado.freteValor,
    notaLigada: estado.notaLigada, notaValor: estado.notaValor,
    embalagem: estado.embalagem, frete_brasil: estado.frete_brasil,
    transporte: estado.transporte, outros: estado.outros,
  });

  async function salvar() {
    const nome = prompt("Nome da simulação:", "Minha simulação");
    if (nome === null) return;
    try {
      await salvarSimulacao({
        nome: nome.trim() || "Simulação", itens: estado.itens,
        parametros: parametros(), resultado: computar(),
      });
      toast("Simulação salva");
      atualizarSimulacoes();
    } catch (e) { toast(e.message); }
  }

  function carregarSim(s) {
    estado.itens = (s.itens || []).map((it) => ({ ...it }));
    const p = s.parametros || {};
    Object.assign(estado, {
      cotacao: p.cotacao ?? estado.cotacao,
      freteModo: p.freteModo ?? estado.freteModo,
      fretePct: p.fretePct ?? estado.fretePct,
      freteValor: p.freteValor ?? estado.freteValor,
      notaLigada: p.notaLigada ?? false,
      // Simulação antiga guardava só o percentual: vira valor na mercadoria dela.
      notaValor: p.notaValor ?? (p.notaPct ? n2((p.notaPct / 100) * (s.resultado?.mercadoria_brl || 0)) : 0),
      embalagem: p.embalagem ?? EMBALAGEM_PADRAO,
      frete_brasil: p.frete_brasil ?? 0,
      transporte: p.transporte ?? 0,
      outros: p.outros ?? 0,
      busca: "", produtos: [],
    });
    renderShell();
  }

  function textoResumo() {
    const res = computar();
    const linhas = estado.itens.map((it) => `• ${it.qtd}x ${it.nome} (${brasil ? brl(it.preco_usd) : usd(it.preco_usd)})`).join("\n");
    return `Simulação Paraguai Academy\n${linhas}\n\nCusto total: ${brl(res.custo_total)}\nCusto por unidade: ${brl(res.custo_medio)}\n\nValores estimados.`;
  }

  // ----- relatório em PDF -----
  // O preço de venda sai do jeito que o aluno escolheu na tela: pela margem,
  // ou digitado item a item. Sem preço definido não há relatório para montar.
  function precoVendaDoItem(it, custo_unit) {
    if (estado.modo === "margem") {
      return estado.margem != null ? precoSugerido(custo_unit, estado.margem, 0) : null;
    }
    const pv = +estado.precosVenda[it.id] || 0;
    return pv > 0 ? pv : null;
  }

  function linhasRelatorio(res) {
    return estado.itens.map((it) => {
      const l = res.itens.find((x) => String(x.id) === String(it.id));
      const custo_unit = l?.custo_unit || 0;
      const qtd = it.qtd || 1;
      const pv = precoVendaDoItem(it, custo_unit);
      return {
        nome: it.nome, qtd, custo_unit, preco_venda: pv,
        custo_total: custo_unit * qtd,
        venda_total: pv == null ? null : pv * qtd,
        lucro: pv == null ? null : (pv - custo_unit) * qtd,
      };
    });
  }

  function exportarPDF() {
    const res = computar();
    const linhas = linhasRelatorio(res);
    if (linhas.some((l) => l.preco_venda == null)) {
      toast(estado.modo === "margem"
        ? "Escolha uma margem antes de exportar."
        : "Preencha o preço de venda de cada produto.");
      return;
    }
    const col = estado.pdf.colunas;
    const visiveis = PDF_COLUNAS.filter((c) => col[c.id]);
    if (!visiveis.length && !estado.pdf.indicadores) {
      toast("Escolha pelo menos uma coluna para o PDF.");
      return;
    }
    // Sem nada de custo nem lucro à vista, o documento não é mais uma
    // simulação: é a lista que o aluno mostra para o cliente dele.
    const catalogo = !visiveis.some((c) => c.interna)
      && !estado.pdf.indicadores && !estado.pdf.parametros;

    // Soma as linhas em vez de reaproveitar res.custo_total: o total impresso
    // é sempre a soma do que está na tabela, nunca um número de outra conta.
    const soma = (c) => linhas.reduce((s, l) => s + (l[c] || 0), 0);
    const custoTotal = soma("custo_total");
    const vendaTotal = soma("venda_total");
    const lucroTotal = soma("lucro");
    const margemTotal = vendaTotal > 0 ? (lucroTotal / vendaTotal) * 100 : 0;
    const qtdTotal = linhas.reduce((s, l) => s + l.qtd, 0);

    const comoPreco = estado.modo === "margem"
      ? `margem de <b>${n2(estado.margem * 100)}%</b>`
      : "preço de venda digitado por produto";
    const comoFrete = brasil ? "caminho Brasil (sem freteiro)"
      : estado.freteModo === "percentual"
        ? `frete de <b>${n2(estado.fretePct)}%</b> da compra`
        : `frete de <b>${brl(estado.freteValor)}</b> por unidade`;

    // Rodapé da tabela: só faz sentido com alguma coluna que se some.
    const somaveis = ["custo_total", "venda_total", "lucro"];
    const temTotal = visiveis.some((c) => somaveis.includes(c.id));
    const totalDaColuna = {
      qtd: qtdTotal, custo_total: brl(custoTotal),
      venda_total: brl(vendaTotal), lucro: brl(lucroTotal),
    };

    const indicadores = [
      ["Custo total", brl(custoTotal)],
      ["Venda total", brl(vendaTotal)],
      ["Lucro líquido", brl(lucroTotal)],
      ["Margem sobre a venda", `${n2(margemTotal)}%`],
      ["Custo por unidade", brl(res.custo_medio)],
    ];

    const corpo = `
      <div class="pdf-topo">
        <div><b>Paraguai Academy</b><span>${catalogo ? "Catálogo de produtos" : "Simulação de custo e revenda"}</span></div>
        <div class="pdf-data">${data(new Date().toISOString())}</div>
      </div>
      ${estado.pdf.parametros ? `<p class="pdf-param">
        ${estado.itens.length} ${estado.itens.length === 1 ? "produto" : "produtos"} ·
        ${qtdTotal} ${qtdTotal === 1 ? "unidade" : "unidades"} ·
        ${brasil ? "" : `dólar a <b>${brl(estado.cotacao)}</b> · `}${comoFrete} ·
        ${comoPreco}${estado.notaLigada && !brasil ? ` · nota fiscal de <b>${brl(estado.notaValor)}</b>` : ""}
      </p>` : '<div class="pdf-espaco"></div>'}
      <table class="pdf-tabela">
        <thead><tr><th>Produto</th>${visiveis.map((c) => `<th>${c.rotulo}</th>`).join("")}</tr></thead>
        <tbody>${linhas.map((l) => `<tr>
          <td>${esc(l.nome)}</td>
          ${visiveis.map((c) => `<td${c.id === "lucro" ? ' class="pdf-lucro"' : ""}>${
            c.id === "qtd" ? l.qtd : brl(l[c.id])}</td>`).join("")}
        </tr>`).join("")}</tbody>
        ${temTotal ? `<tfoot><tr><td>Total</td>${visiveis.map((c) =>
          `<td>${totalDaColuna[c.id] ?? ""}</td>`).join("")}</tr></tfoot>` : ""}
      </table>
      ${estado.pdf.indicadores ? `<div class="pdf-resumo">${indicadores.map(([rot, val]) =>
        `<div><small>${rot}</small><b>${val}</b></div>`).join("")}</div>` : ""}
      <p class="pdf-obs">${catalogo
        ? "Preços sujeitos a alteração e à disponibilidade do fornecedor. Este documento não é nota fiscal nem orçamento."
        : `Valores estimados, calculados na plataforma da Paraguai Academy.
           O dólar, o frete, a nota e o preço de venda mudam a conta — confirme com a loja e com o
           freteiro antes de fechar a compra. Este documento não é nota fiscal nem orçamento.`}</p>`;

    imprimirDocumento(corpo, catalogo ? "Catalogo" : "Simulacao Paraguai Academy");
  }

  function montarPedido() {
    const linhas = estado.itens.map((it) => `• ${it.qtd}x ${it.nome}`).join("\n");
    const texto = `Olá! Sou do grupo do Paraguai Academy e quero fazer este pedido:\n${linhas}\n\nPode confirmar o total?`;
    const mesmaLoja = [...new Set(estado.itens.map((i) => i.lojaWhats).filter(Boolean))];
    if (mesmaLoja.length === 1) {
      window.open(`https://wa.me/${soDigitos(mesmaLoja[0])}?text=${encodeURIComponent(texto)}`, "_blank", "noopener");
    } else {
      navigator.clipboard?.writeText(texto); toast("Pedido copiado");
    }
  }

  // ----- eventos (delegados no container) -----
  let debBusca;
  container.oninput = (ev) => {
    const t = ev.target;
    if (t.id === "busca-prod") {
      estado.busca = t.value;
      clearTimeout(debBusca);
      debBusca = setTimeout(async () => { await carregarProdutos(); atualizarProdutos(); }, 250);
      return;
    }
    const campo = t.dataset?.campo;
    if (!campo) return;
    if (campo === "preco_usd") {
      const it = estado.itens.find((x) => String(x.id) === t.dataset.id); if (it) it.preco_usd = +t.value || 0;
      atualizarResumo(); return;
    }
    if (campo === "precoVenda") {
      estado.precosVenda[t.dataset.id] = +t.value || 0;
      const res = computar(); const l = res.itens.find((x) => String(x.id) === t.dataset.id);
      const cel = el("lu-" + t.dataset.id);
      const pv = +t.value || 0;
      if (cel && l) cel.innerHTML = pv ? celulaLucro(pv, l.custo_unit) : "—";
      return;
    }
    if (campo === "margemCustom") return;          // aplica no change
    estado[campo] = +t.value || 0;
    atualizarResumo();
    atualizarEspelhos();
  };

  // Atualiza só o "espelho" de valor do frete, sem redesenhar os inputs
  // (o aluno continua digitando).
  function atualizarEspelhos() {
    const f = el("esp-frete"); if (f) f.textContent = `dá ${brl(computar().freteiro_total)}`;
  }

  container.onchange = (ev) => {
    const t = ev.target;
    if (t.dataset?.campo === "margemCustom") { const v = +t.value; estado.margem = v > 0 ? v / 100 : null; atualizarResumo(); return; }
    if (t.dataset?.sel === "pdf") {
      const campo = t.dataset.campo;
      if (campo === "indicadores" || campo === "parametros") estado.pdf[campo] = t.checked;
      else estado.pdf.colunas[campo] = t.checked;
      gravarPrefPdf(estado.pdf);
      atualizarResumo();  // redesenha para o preset marcado acompanhar
      return;
    }
    if (t.dataset?.sel === "nota") { estado.notaLigada = t.checked; renderCustos(); atualizarResumo(); }
  };

  container.onclick = async (ev) => {
    const b = ev.target.closest("[data-acao]"); if (!b) return;
    const ac = b.dataset.acao;
    if (ac === "add") { const prod = estado.produtos.find((p) => String(p.id) === b.dataset.pid); if (prod) addProduto(prod); return; }
    if (ac === "add-manual") {
      const nome = prompt("Nome do produto:"); if (!nome) return;
      const preco = +prompt(brasil ? "Preço em R$:" : "Preço em US$:", "0") || 0;
      estado.itens.push({ id: "man" + Date.now(), nome, preco_usd: preco, qtd: 1 });
      atualizarItens(); atualizarResumo(); return;
    }
    if (ac === "rem") { estado.itens = estado.itens.filter((x) => String(x.id) !== b.dataset.id); atualizarItens(); atualizarResumo(); return; }
    if (ac === "qmais" || ac === "qmenos") {
      const it = estado.itens.find((x) => String(x.id) === b.dataset.id);
      if (it) { it.qtd = Math.max(1, it.qtd + (ac === "qmais" ? 1 : -1)); atualizarItens(); atualizarResumo(); }
      return;
    }
    if (ac === "frete-modo") { estado.freteModo = b.dataset.val; renderCustos(); atualizarResumo(); return; }
    if (ac === "modo") { estado.modo = b.dataset.val; atualizarResumo(); return; }
    if (ac === "margem") { estado.margem = +b.dataset.val; atualizarResumo(); return; }
    if (ac === "salvar") { salvar(); return; }
    if (ac === "abrir-pdf") { estado.pdfAberto = true; atualizarResumo(); return; }
    if (ac === "fechar-pdf") { estado.pdfAberto = false; atualizarResumo(); return; }
    if (ac === "pdf-preset") { estado.pdf = doPreset(b.dataset.val); gravarPrefPdf(estado.pdf); atualizarResumo(); return; }
    if (ac === "exportar-pdf") { exportarPDF(); return; }
    if (ac === "compartilhar") {
      const texto = textoResumo();
      try { await navigator.clipboard.writeText(texto); toast("Resumo copiado"); } catch {}
      window.open(`https://wa.me/?text=${encodeURIComponent(texto)}`, "_blank", "noopener");
      return;
    }
    if (ac === "montar-pedido") { montarPedido(); return; }
    if (ac === "abrir-sim") { const s = (estado._sims || []).find((x) => String(x.id) === b.dataset.id); if (s) carregarSim(s); return; }
    if (ac === "dup-sim") {
      const s = (estado._sims || []).find((x) => String(x.id) === b.dataset.id);
      if (s) { try { await salvarSimulacao({ nome: (s.nome || "Simulação") + " (cópia)", itens: s.itens, parametros: s.parametros, resultado: s.resultado }); toast("Duplicada"); atualizarSimulacoes(); } catch (e) { toast(e.message); } }
      return;
    }
    if (ac === "del-sim") {
      if (!confirm("Excluir esta simulação?")) return;
      try { await excluirSimulacao(b.dataset.id); atualizarSimulacoes(); } catch (e) { toast(e.message); }
      return;
    }
  };

  renderShell();
}
