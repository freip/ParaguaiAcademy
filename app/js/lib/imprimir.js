// Imprimir / salvar em PDF um documento montado na hora.
//
// A primeira versão disto escondia a página com `@media print` e chamava
// window.print() na própria janela. Saía em branco, por três motivos que
// valem registrar para ninguém tentar de novo:
//
//  1) O certificado já tinha um `@media print` em componentes.css com
//     `body *{visibility:hidden}`, mostrando só `#cert`. Essa regra vale para
//     QUALQUER impressão da janela do app: o bloco novo era posicionado e
//     ocupava espaço, mas invisível. Essa foi a causa da folha em branco.
//  2) app.css tem `html,body{height:100%}`. Na impressão isso prende o fluxo
//     numa página só e corta o resto — e a área do aluno ainda tem barra
//     fixa, sidebar sticky e sheet com position:fixed por cima.
//  3) window.print() não bloqueia em todo navegador (no Chrome nem sempre, no
//     celular quase nunca). Qualquer limpeza por setTimeout apaga o conteúdo
//     enquanto a janela de impressão ainda está aberta, e o PDF sai vazio.
//
// A solução é um iframe com documento próprio: nenhum CSS do app alcança o
// que vai ser impresso, e o ciclo de vida é o do iframe, não o da página.
// Quem precisar imprimir outra coisa da plataforma deve usar este módulo —
// competir com a regra do certificado não vai dar certo.

const ESTILO = `
  *{box-sizing:border-box;margin:0;padding:0}
  @page{size:A4 landscape;margin:12mm}
  html,body{background:#fff}
  body{color:#000;font:11.5px/1.45 "Helvetica Neue",Arial,Helvetica,sans-serif;
    -webkit-print-color-adjust:exact;print-color-adjust:exact}

  .pdf-topo{display:flex;justify-content:space-between;align-items:flex-end;
    border-bottom:2px solid #000;padding-bottom:10px}
  .pdf-topo b{display:block;font-size:17px;letter-spacing:.3px}
  .pdf-topo span{display:block;font-size:11.5px;color:#444;margin-top:2px}
  .pdf-topo .pdf-data{font-size:11.5px;color:#444;text-align:right}

  .pdf-param{font-size:11px;color:#444;margin:10px 0 14px}
  .pdf-param b{color:#000}

  .pdf-tabela{width:100%;border-collapse:collapse;font-size:11.5px}
  .pdf-tabela th,.pdf-tabela td{padding:7px 9px;border-bottom:1px solid #ccc;text-align:right}
  .pdf-tabela th:first-child,.pdf-tabela td:first-child{text-align:left}
  .pdf-tabela thead th{border-bottom:1.5px solid #000;font-size:10px;text-transform:uppercase;
    letter-spacing:.6px;color:#000}
  .pdf-tabela thead{display:table-header-group}
  .pdf-tabela tbody tr{page-break-inside:avoid}
  .pdf-tabela tfoot td{border-top:1.5px solid #000;border-bottom:0;font-weight:700;padding-top:10px}
  .pdf-tabela .pdf-lucro{font-weight:700}

  .pdf-resumo{margin-top:18px;display:flex;gap:28px;flex-wrap:wrap;
    border-top:1px solid #ccc;padding-top:12px;page-break-inside:avoid}
  .pdf-resumo div{min-width:120px}
  .pdf-resumo small{display:block;font-size:10px;text-transform:uppercase;letter-spacing:.6px;color:#444}
  .pdf-resumo b{display:block;font-size:15px;margin-top:3px}

  .pdf-obs{margin-top:16px;font-size:10px;color:#555;max-width:95ch}
`;

/**
 * Abre a janela de impressão com um documento próprio.
 * @param {string} corpo   HTML do miolo (já escapado por quem chama).
 * @param {string} titulo  Vira o nome sugerido do arquivo ao salvar em PDF.
 */
export function imprimirDocumento(corpo, titulo = "Documento") {
  const doc = `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8">
    <title>${titulo}</title><style>${ESTILO}</style></head><body>${corpo}</body></html>`;

  // Só um por vez: se o aluno clicar duas vezes, o anterior sai de cena.
  document.getElementById("pa-print-frame")?.remove();

  // Fora da tela, mas com tamanho real: iframe de 0x0 (ou com display:none)
  // não calcula layout e volta a imprimir em branco. A medida é a de uma A4
  // deitada a 96dpi.
  const frame = document.createElement("iframe");
  frame.id = "pa-print-frame";
  frame.setAttribute("aria-hidden", "true");
  frame.style.cssText = "position:fixed;left:-10000px;top:0;width:1123px;height:794px;border:0";
  document.body.appendChild(frame);

  const janela = frame.contentWindow;
  const d = frame.contentDocument || janela.document;
  d.open();
  d.write(doc);
  d.close();

  // O iframe se limpa quando a janela de impressão fecha. O prazo largo é
  // só para não deixar lixo no DOM se o afterprint não vier — nunca curto o
  // bastante para cortar quem ainda está escolhendo a impressora.
  let limpo = false;
  const limpar = () => { if (!limpo) { limpo = true; frame.remove(); } };
  janela.addEventListener("afterprint", limpar, { once: true });
  setTimeout(limpar, 120000);

  const imprimir = () => {
    try {
      janela.focus();
      janela.print();
    } catch {
      // Navegador que não deixa imprimir iframe: abre numa aba e deixa o
      // próprio usuário usar o menu de impressão.
      limpar();
      const aba = window.open("", "_blank", "noopener");
      if (aba) { aba.document.write(doc); aba.document.close(); }
    }
  };

  // document.write costuma deixar o iframe já pronto, mas não em todo
  // navegador: espera o load quando ainda não terminou.
  if (d.readyState === "complete") setTimeout(imprimir, 0);
  else frame.addEventListener("load", imprimir, { once: true });
}
