"use strict";
/* Controle financeiro — versão estática/PWA (GitHub Pages).
   Dados só no aparelho (localStorage). Sem dependências externas.
   Regras de categorização e deduplicação reaproveitadas de
   financas/importador.py e financas/models.py da versão Django. */

const CATEGORIAS = {
  salario: "Salário",
  pix: "Pix",
  mercado: "Mercado",
  energia: "Energia",
  gas: "Gás",
  condominio: "Condomínio",
  combustivel: "Combustível",
  farmacia: "Farmácia",
  restaurante: "Restaurante",
  transporte: "Transporte",
  assinaturas: "Assinaturas",
  pagamento_fatura: "Pagamento de fatura",
  transferencia_propria: "Transferência entre contas próprias",
  outros: "Outros",
};

/* Salvas, mas fora dos totais, para não contar duas vezes. */
const CATEGORIAS_FORA_DO_TOTAL = new Set([
  "pagamento_fatura",
  "transferencia_propria",
]);

/* Ordem importa: fatura e transferência própria vêm antes das demais. */
const REGRAS = [
  ["pagamento_fatura", ["pagamento fatura", "pagto fatura", "pagamento cartao", "fatura cartao", "debito fatura"]],
  ["transferencia_propria", ["transferencia entre contas", "transf entre contas", "aplicacao automatica", "resgate aplicacao", "transferencia para conta propria"]],
  ["salario", ["salario", "provento", "folha de pagamento"]],
  ["mercado", ["mercado", "supermercado", "angeloni", "bistek", "imperatriz", "atacadao", "fort atacadista"]],
  ["energia", ["celesc", "energia eletrica", "conta de luz"]],
  ["gas", ["supergasbras", "gas encanado", "botijao"]],
  ["condominio", ["condominio", "taxa condominial"]],
  ["combustivel", ["posto", "combustivel", "gasolina", "shell", "ipiranga"]],
  ["farmacia", ["farmacia", "drogaria", "panvel", "droga raia"]],
  ["restaurante", ["restaurante", "lanchonete", "ifood", "pizzaria"]],
  ["transporte", ["uber", "99app", "estacionamento", "pedagio"]],
  ["assinaturas", ["netflix", "spotify", "amazon prime", "assinatura"]],
  ["pix", ["pix"]],
];

function normalizar(texto) {
  return String(texto || "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

function categorizar(descricao) {
  const d = normalizar(descricao);
  for (const [categoria, termos] of REGRAS) {
    if (termos.some((t) => d.includes(t))) return categoria;
  }
  return "outros";
}

/* Aceita 1.234,56 / -45,90 / R$ 89,90 / 1234.56 / (45,90).
   Retorna centavos (inteiro), para não ter erro de ponto flutuante. */
function parseValorCentavos(bruto) {
  let s = String(bruto == null ? "" : bruto).trim().replace(/R\$/g, "").replace(/\u00a0/g, "").trim();
  const negativo = s.startsWith("-") || (s.startsWith("(") && s.endsWith(")"));
  s = s.replace(/^[()\-+ ]+|[()\-+ ]+$/g, "").replace(/ /g, "");
  if (s.includes(",")) s = s.replace(/\./g, "").replace(",", ".");
  if (!/^\d+(\.\d{1,2})?$/.test(s)) throw new Error("valor não reconhecido: " + bruto);
  const [inteiro, decimal = ""] = s.split(".");
  const centavos = parseInt(inteiro, 10) * 100 + parseInt((decimal + "00").slice(0, 2), 10);
  return negativo ? -centavos : centavos;
}

/* Retorna data ISO yyyy-mm-dd. */
function parseData(bruto) {
  const s = String(bruto || "").trim();
  let m = s.match(/^(\d{2})[\/\-](\d{2})[\/\-](\d{4})/);
  if (m) return `${m[3]}-${m[2]}-${m[1]}`;
  m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = s.match(/^(\d{2})[\/\-](\d{2})[\/\-](\d{2})(?!\d)/);
  if (m) return `20${m[3]}-${m[2]}-${m[1]}`;
  m = s.match(/^(\d{4})(\d{2})(\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  throw new Error("data não reconhecida: " + bruto);
}

/* Hash estável (cyrb53) para a chave de deduplicação. */
function hashTexto(texto) {
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  for (let i = 0; i < texto.length; i++) {
    const ch = texto.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (h2 >>> 0).toString(16).padStart(8, "0") + (h1 >>> 0).toString(16).padStart(8, "0");
}

function chaveDe(lanc) {
  if (lanc.fitid) return hashTexto("fitid|" + lanc.fitid);
  return hashTexto(`${lanc.data}|${normalizar(lanc.descricao)}|${lanc.valorCentavos}`);
}

const COLUNAS = {
  data: new Set(["data", "date", "dtposted", "data lancamento", "data do lancamento"]),
  descricao: new Set(["descricao", "historico", "memo", "name", "lancamento", "detalhe"]),
  valor: new Set(["valor", "amount", "trnamt", "montante", "quantia"]),
};

/* Parser CSV mínimo com suporte a campos entre aspas. */
function dividirCsv(texto, delimitador) {
  const linhas = [];
  let linha = [], campo = "", entreAspas = false;
  const t = texto.replace(/\r\n?/g, "\n");
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (entreAspas) {
      if (c === '"') {
        if (t[i + 1] === '"') { campo += '"'; i++; } else entreAspas = false;
      } else campo += c;
    } else if (c === '"') entreAspas = true;
    else if (c === delimitador) { linha.push(campo); campo = ""; }
    else if (c === "\n") { linha.push(campo); campo = ""; linhas.push(linha); linha = []; }
    else campo += c;
  }
  if (campo !== "" || linha.length) { linha.push(campo); linhas.push(linha); }
  return linhas.filter((l) => l.some((c) => c.trim() !== ""));
}

function lerCsv(texto) {
  const primeiraLinha = texto.split(/\r?\n/, 1)[0] || "";
  const candidatos = [";", ",", "\t"];
  const delimitador = candidatos.reduce((a, b) =>
    primeiraLinha.split(b).length > primeiraLinha.split(a).length ? b : a);
  const linhas = dividirCsv(texto.replace(/^\ufeff/, ""), delimitador);
  if (!linhas.length) return [];
  const cabecalho = linhas[0].map(normalizar);
  const mapa = {};
  for (const [campo, nomes] of Object.entries(COLUNAS)) {
    const idx = cabecalho.findIndex((c) => nomes.has(c));
    if (idx >= 0) mapa[campo] = idx;
  }
  const faltando = Object.keys(COLUNAS).filter((c) => !(c in mapa));
  if (faltando.length) {
    throw new Error(
      `não achei as colunas ${faltando.join(", ")} no CSV; colunas encontradas: ` +
      `${linhas[0].join(", ")}. Ajuste o cabeçalho para data/descricao/valor.`);
  }
  const lancamentos = [];
  linhas.slice(1).forEach((linha, i) => {
    const descricao = (linha[mapa.descricao] || "").trim();
    if (!descricao) return;
    try {
      lancamentos.push({
        data: parseData(linha[mapa.data]),
        descricao: descricao.slice(0, 255),
        valorCentavos: parseValorCentavos(linha[mapa.valor]),
      });
    } catch (erro) {
      throw new Error(`linha ${i + 2} do CSV: ${erro.message}`);
    }
  });
  return lancamentos;
}

function lerOfx(texto) {
  const lancamentos = [];
  const blocos = texto.match(/<STMTTRN>[\s\S]*?<\/STMTTRN>/gi) || [];
  for (const bloco of blocos) {
    const campo = (tag) => {
      const m = bloco.match(new RegExp(`<${tag}>([^<\\r\\n]+)`, "i"));
      return m ? m[1].trim() : "";
    };
    const descricao = campo("MEMO") || campo("NAME");
    if (!descricao) continue;
    lancamentos.push({
      data: parseData(campo("DTPOSTED")),
      descricao: descricao.slice(0, 255),
      valorCentavos: parseValorCentavos(campo("TRNAMT")),
      fitid: campo("FITID") || null,
    });
  }
  return lancamentos;
}

/* Categoriza, marca fora-do-total e remove duplicados do próprio arquivo. */
function preparar(lancamentos) {
  const vistos = new Set();
  const resultado = [];
  let duplicados = 0;
  for (const lanc of lancamentos) {
    const chave = chaveDe(lanc);
    if (vistos.has(chave)) { duplicados++; continue; }
    vistos.add(chave);
    const categoria = categorizar(lanc.descricao);
    resultado.push({
      data: lanc.data,
      descricao: lanc.descricao,
      valorCentavos: lanc.valorCentavos,
      categoria,
      contaNoTotal: !CATEGORIAS_FORA_DO_TOTAL.has(categoria),
      chave,
    });
  }
  resultado.sort((a, b) => a.data.localeCompare(b.data));
  return { lancamentos: resultado, duplicados };
}

function lerExtrato(nomeArquivo, texto) {
  const nome = String(nomeArquivo || "").toLowerCase();
  let lancamentos;
  if (nome.endsWith(".ofx") || /<OFX/i.test(texto.slice(0, 2048)) || /<STMTTRN>/i.test(texto)) {
    lancamentos = lerOfx(texto);
  } else if (nome.endsWith(".csv") || nome.endsWith(".txt")) {
    lancamentos = lerCsv(texto);
  } else {
    throw new Error("Formato não suportado: envie um arquivo .csv ou .ofx.");
  }
  if (!lancamentos.length) throw new Error("Não encontrei lançamentos nesse arquivo.");
  return preparar(lancamentos);
}

function contaNoTotal(lanc) {
  return !CATEGORIAS_FORA_DO_TOTAL.has(lanc.categoria);
}

/* Receitas/despesas/saldo em centavos, ignorando o que está fora do total. */
function totais(lancamentos) {
  let receitas = 0, despesas = 0;
  for (const l of lancamentos) {
    if (!contaNoTotal(l)) continue;
    if (l.valorCentavos > 0) receitas += l.valorCentavos;
    else if (l.valorCentavos < 0) despesas += l.valorCentavos;
  }
  return { receitas, despesas, saldo: receitas + despesas };
}

function totaisPorCategoria(lancamentos) {
  const mapa = new Map();
  for (const l of lancamentos) {
    if (!contaNoTotal(l)) continue;
    mapa.set(l.categoria, (mapa.get(l.categoria) || 0) + l.valorCentavos);
  }
  return [...mapa.entries()]
    .map(([categoria, valorCentavos]) => ({ categoria, valorCentavos }))
    .sort((a, b) => Math.abs(b.valorCentavos) - Math.abs(a.valorCentavos));
}

function formatarReais(centavos) {
  return (centavos / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = {
    CATEGORIAS, CATEGORIAS_FORA_DO_TOTAL, normalizar, categorizar,
    parseValorCentavos, parseData, chaveDe, lerCsv, lerOfx, lerExtrato,
    preparar, totais, totaisPorCategoria, contaNoTotal, formatarReais,
  };
}

/* ---------------- Interface (só no navegador) ---------------- */
if (typeof document !== "undefined") {
  const CHAVE_STORAGE = "controle-financeiro-v1";
  let lancamentos = carregar();
  let mesAtual = mesDeHoje();
  let preview = null; // { itens: [...], duplicadosArquivo: n }

  const $ = (id) => document.getElementById(id);

  function mesDeHoje() {
    const hoje = new Date();
    return `${hoje.getFullYear()}-${String(hoje.getMonth() + 1).padStart(2, "0")}`;
  }

  function carregar() {
    try {
      const bruto = localStorage.getItem(CHAVE_STORAGE);
      const dados = bruto ? JSON.parse(bruto) : null;
      return dados && Array.isArray(dados.lancamentos) ? dados.lancamentos : [];
    } catch { return []; }
  }

  function salvar() {
    try {
      localStorage.setItem(CHAVE_STORAGE, JSON.stringify({ versao: 1, lancamentos }));
    } catch {
      mostrarMensagem("Não consegui salvar no aparelho (armazenamento cheio ou bloqueado). Exporte um backup.", true);
    }
  }

  function novoId() {
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
  }

  function mostrarMensagem(texto, erro) {
    const el = $("mensagem");
    el.textContent = texto;
    el.className = "mensagem" + (erro ? " erro" : "");
    el.hidden = false;
    clearTimeout(mostrarMensagem._t);
    mostrarMensagem._t = setTimeout(() => { el.hidden = true; }, 6000);
  }

  function nomeMes(mes) {
    const [ano, m] = mes.split("-").map(Number);
    const nome = new Date(ano, m - 1, 1).toLocaleDateString("pt-BR", { month: "long", year: "numeric" });
    return nome.charAt(0).toUpperCase() + nome.slice(1);
  }

  function mudarMes(delta) {
    const [ano, m] = mesAtual.split("-").map(Number);
    const d = new Date(ano, m - 1 + delta, 1);
    mesAtual = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
    renderizar();
  }

  function opcoesCategoria(selecionada) {
    return Object.entries(CATEGORIAS)
      .map(([valor, rotulo]) =>
        `<option value="${valor}"${valor === selecionada ? " selected" : ""}>${rotulo}</option>`)
      .join("");
  }

  function escaparHtml(texto) {
    return String(texto).replace(/[&<>"']/g, (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  function dataBr(iso) {
    const [ano, m, d] = iso.split("-");
    return `${d}/${m}/${ano}`;
  }

  function renderizar() {
    $("nome-mes").textContent = nomeMes(mesAtual);
    const doMes = lancamentos
      .filter((l) => l.data.startsWith(mesAtual))
      .sort((a, b) => b.data.localeCompare(a.data));
    const t = totais(doMes);
    $("receitas").textContent = formatarReais(t.receitas);
    $("despesas").textContent = formatarReais(t.despesas);
    $("saldo").textContent = formatarReais(t.saldo);

    const cats = totaisPorCategoria(doMes);
    $("categorias").innerHTML = cats.length
      ? cats.map((c) => `<li><span>${CATEGORIAS[c.categoria] || c.categoria}</span>
          <strong class="${c.valorCentavos < 0 ? "negativo" : "positivo"}">${formatarReais(c.valorCentavos)}</strong></li>`).join("")
      : `<li class="vazio">Nenhum lançamento neste mês.</li>`;

    $("lista").innerHTML = doMes.length
      ? doMes.map((l) => `
        <li class="${contaNoTotal(l) ? "" : "fora-total"}">
          <div>
            <div class="descricao">${escaparHtml(l.descricao)}
              ${contaNoTotal(l) ? "" : '<span class="selo">fora dos totais</span>'}</div>
            <div class="meta">${dataBr(l.data)} · ${CATEGORIAS[l.categoria] || l.categoria}</div>
          </div>
          <div class="valor-acoes">
            <span class="valor-lancamento ${l.valorCentavos < 0 ? "negativo" : "positivo"}">${formatarReais(l.valorCentavos)}</span>
            <button type="button" class="excluir" data-excluir="${l.id}" aria-label="Excluir lançamento">Excluir</button>
          </div>
        </li>`).join("")
      : `<li class="vazio">Nada por aqui ainda. Importe um extrato ou lance manualmente.</li>`;
  }

  function renderizarPreview() {
    const secao = $("secao-preview");
    if (!preview) { secao.hidden = true; return; }
    secao.hidden = false;
    const existentes = new Set(lancamentos.map((l) => l.chave));
    const jaImportados = preview.itens.filter((i) => existentes.has(i.chave)).length;
    $("preview-resumo").textContent =
      `${preview.itens.length} lançamento(s) no arquivo` +
      (preview.duplicadosArquivo ? `, ${preview.duplicadosArquivo} duplicado(s) dentro do arquivo ignorado(s)` : "") +
      (jaImportados ? `, ${jaImportados} já importado(s) antes` : "") +
      ". Confira as categorias e desmarque o que não quiser importar.";
    $("preview-lista").innerHTML = preview.itens.map((item, idx) => {
      const jaExiste = existentes.has(item.chave);
      return `<li class="${jaExiste ? "fora-total" : ""}">
        <label class="preview-item">
          <input type="checkbox" data-preview="${idx}" ${jaExiste ? "disabled" : "checked"}>
          <span>
            <span class="descricao">${escaparHtml(item.descricao)}</span>
            ${jaExiste ? '<span class="selo">já importado</span>' : ""}
            ${CATEGORIAS_FORA_DO_TOTAL.has(item.categoria) ? '<span class="selo">fora dos totais</span>' : ""}
            <span class="meta">${dataBr(item.data)} ·
              <strong class="${item.valorCentavos < 0 ? "negativo" : "positivo"}">${formatarReais(item.valorCentavos)}</strong>
            </span>
          </span>
        </label>
        <select data-preview-categoria="${idx}" ${jaExiste ? "disabled" : ""} aria-label="Categoria">
          ${opcoesCategoria(item.categoria)}
        </select>
      </li>`;
    }).join("");
    secao.scrollIntoView({ behavior: "smooth" });
  }

  async function importarExtrato(arquivo) {
    try {
      const texto = await arquivo.text();
      const { lancamentos: itens, duplicados } = lerExtrato(arquivo.name, texto);
      preview = { itens, duplicadosArquivo: duplicados };
      renderizarPreview();
    } catch (erro) {
      mostrarMensagem(erro.message, true);
    }
  }

  function confirmarImportacao() {
    if (!preview) return;
    const existentes = new Set(lancamentos.map((l) => l.chave));
    let adicionados = 0;
    document.querySelectorAll("[data-preview]").forEach((checkbox) => {
      if (!checkbox.checked || checkbox.disabled) return;
      const idx = Number(checkbox.dataset.preview);
      const item = preview.itens[idx];
      if (existentes.has(item.chave)) return;
      const categoria = document.querySelector(`[data-preview-categoria="${idx}"]`).value;
      lancamentos.push({
        id: novoId(), chave: item.chave, data: item.data,
        descricao: item.descricao, valorCentavos: item.valorCentavos,
        categoria, origem: "importacao",
      });
      existentes.add(item.chave);
      adicionados++;
    });
    preview = null;
    salvar();
    renderizarPreview();
    if (adicionados) {
      const ultimo = lancamentos[lancamentos.length - 1];
      mesAtual = ultimo.data.slice(0, 7);
    }
    renderizar();
    mostrarMensagem(adicionados
      ? `${adicionados} lançamento(s) importado(s).`
      : "Nenhum lançamento novo para importar.");
  }

  function exportarBackup() {
    const dados = JSON.stringify(
      { app: "controle-financeiro", versao: 1, exportadoEm: new Date().toISOString(), lancamentos },
      null, 2);
    const url = URL.createObjectURL(new Blob([dados], { type: "application/json" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `controle-financeiro-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  async function importarBackup(arquivo) {
    try {
      const dados = JSON.parse(await arquivo.text());
      const lista = Array.isArray(dados) ? dados : dados.lancamentos;
      if (!Array.isArray(lista)) throw new Error("arquivo de backup não reconhecido");
      const existentes = new Set(lancamentos.map((l) => l.chave));
      let adicionados = 0;
      for (const l of lista) {
        if (!l || typeof l.data !== "string" || typeof l.valorCentavos !== "number" || !l.chave) continue;
        if (existentes.has(l.chave)) continue;
        lancamentos.push({
          id: l.id || novoId(), chave: l.chave, data: l.data,
          descricao: String(l.descricao || "").slice(0, 255),
          valorCentavos: Math.round(l.valorCentavos),
          categoria: CATEGORIAS[l.categoria] ? l.categoria : "outros",
          origem: l.origem || "importacao",
        });
        existentes.add(l.chave);
        adicionados++;
      }
      salvar();
      renderizar();
      mostrarMensagem(`Backup importado: ${adicionados} lançamento(s) novo(s), duplicados ignorados.`);
    } catch (erro) {
      mostrarMensagem("Não consegui importar o backup: " + erro.message, true);
    }
  }

  document.addEventListener("DOMContentLoaded", () => {
    $("categoria-manual").innerHTML = opcoesCategoria("outros");
    $("data-manual").value = new Date().toISOString().slice(0, 10);
    renderizar();

    $("mes-anterior").addEventListener("click", () => mudarMes(-1));
    $("mes-seguinte").addEventListener("click", () => mudarMes(1));

    $("arquivo-extrato").addEventListener("change", (e) => {
      if (e.target.files[0]) importarExtrato(e.target.files[0]);
      e.target.value = "";
    });
    $("confirmar-importacao").addEventListener("click", confirmarImportacao);
    $("cancelar-importacao").addEventListener("click", () => { preview = null; renderizarPreview(); });

    $("form-manual").addEventListener("submit", (e) => {
      e.preventDefault();
      try {
        const tipo = document.querySelector('input[name="tipo"]:checked').value;
        const valor = Math.abs(parseValorCentavos($("valor-manual").value));
        if (!valor) throw new Error("informe um valor maior que zero");
        const data = $("data-manual").value;
        if (!data) throw new Error("informe a data");
        lancamentos.push({
          id: novoId(), chave: "manual|" + novoId(), data,
          descricao: $("descricao-manual").value.trim().slice(0, 255) || "Lançamento manual",
          valorCentavos: tipo === "receita" ? valor : -valor,
          categoria: $("categoria-manual").value, origem: "manual",
        });
        salvar();
        mesAtual = data.slice(0, 7);
        renderizar();
        e.target.reset();
        $("data-manual").value = new Date().toISOString().slice(0, 10);
        document.querySelector('input[name="tipo"][value="despesa"]').checked = true;
        mostrarMensagem("Lançamento salvo.");
      } catch (erro) {
        mostrarMensagem(erro.message, true);
      }
    });

    $("lista").addEventListener("click", (e) => {
      const botao = e.target.closest("[data-excluir]");
      if (!botao) return;
      const lanc = lancamentos.find((l) => l.id === botao.dataset.excluir);
      if (!lanc) return;
      if (!confirm(`Excluir "${lanc.descricao}" (${formatarReais(lanc.valorCentavos)})?`)) return;
      lancamentos = lancamentos.filter((l) => l.id !== lanc.id);
      salvar();
      renderizar();
      mostrarMensagem("Lançamento excluído.");
    });

    $("exportar-backup").addEventListener("click", exportarBackup);
    $("arquivo-backup").addEventListener("change", (e) => {
      if (e.target.files[0]) importarBackup(e.target.files[0]);
      e.target.value = "";
    });

    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("sw.js").catch(() => {});
    }
  });
}
