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
  moradia: "Moradia",
  educacao: "Educação",
  saude: "Saúde",
  lazer: "Lazer",
  vestuario: "Vestuário",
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
  ["assinaturas", ["netflix", "spotify", "amazon prime", "assinatura", "internet", "celular", "vivo", "claro"]],
  ["moradia", ["aluguel", "apto", "apartamento", "financiamento", "iptu", "seguro residencial"]],
  ["educacao", ["escolinha", "escola", "matricula", "material escolar", "curso", "faculdade", "pos "]],
  ["saude", ["unimed", "plano de saude", "medico", "dentista", "exame", "fisioterapia"]],
  ["lazer", ["cinema", "viagem", "hotel", "passagem", "show", "jogo", "steam"]],
  ["vestuario", ["renner", "riachuelo", "cea", "hering", "calcado", "roupa"]],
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


/* ---- Métricas, série mensal e curva ABC ---- */
function somarMeses(mes, delta) {
  const [ano, m] = mes.split("-").map(Number);
  const d = new Date(ano, m - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

function serieMensal(lancamentos, mesFinal, quantidade) {
  const serie = [];
  for (let i = quantidade - 1; i >= 0; i--) {
    const mes = somarMeses(mesFinal, -i);
    const t = totais(lancamentos.filter((l) => l.data.startsWith(mes)));
    serie.push({ mes, ...t });
  }
  return serie;
}

function serieAcumulada(lancamentos) {
  const meses = [...new Set(lancamentos.map((l) => l.data.slice(0, 7)))].sort();
  let acumulado = 0;
  return meses.map((mes) => {
    acumulado += totais(lancamentos.filter((l) => l.data.startsWith(mes))).saldo;
    return { mes, acumulado };
  });
}

function metricasDoMes(lancamentos, mes) {
  const doMes = lancamentos.filter((l) => l.data.startsWith(mes));
  const t = totais(doMes);
  const taxaPoupanca = t.receitas > 0 ? t.saldo / t.receitas : null;
  const comprometimento = t.receitas > 0 ? Math.abs(t.despesas) / t.receitas : null;
  const anteriores = serieMensal(lancamentos, somarMeses(mes, -1), 3);
  const mediaDespesas3m = anteriores.reduce((soma, m) => soma + Math.abs(m.despesas), 0) / 3;
  const anoAnterior = totais(lancamentos.filter((l) => l.data.startsWith(somarMeses(mes, -12))));
  const variacaoDespesas = anoAnterior.despesas !== 0
    ? (Math.abs(t.despesas) - Math.abs(anoAnterior.despesas)) / Math.abs(anoAnterior.despesas)
    : null;
  const despesas = doMes.filter((l) => contaNoTotal(l) && l.valorCentavos < 0)
    .sort((a, b) => a.valorCentavos - b.valorCentavos);
  return {
    ...t, taxaPoupanca, comprometimento, mediaDespesas3m, variacaoDespesas,
    maiorDespesa: despesas[0] || null,
  };
}

/* Agrupa descrições parecidas: tira parcela "3/12" e espaços extras. */
function descricaoBase(descricao) {
  return normalizar(descricao).replace(/\s*\d+\s*\/\s*\d+\s*$/, "").trim();
}

/* Curva ABC: A = itens até 80% do gasto, B até 95%, C o restante. */
function curvaAbc(lancamentos) {
  const mapa = new Map();
  for (const l of lancamentos) {
    if (!contaNoTotal(l) || l.valorCentavos >= 0) continue;
    const chave = descricaoBase(l.descricao);
    const atual = mapa.get(chave) || { descricao: l.descricao.replace(/\s*\d+\s*\/\s*\d+\s*$/, "").trim(), totalCentavos: 0, ocorrencias: 0 };
    atual.totalCentavos += Math.abs(l.valorCentavos);
    atual.ocorrencias++;
    mapa.set(chave, atual);
  }
  const itens = [...mapa.values()].sort((a, b) => b.totalCentavos - a.totalCentavos);
  const total = itens.reduce((soma, i) => soma + i.totalCentavos, 0);
  let acumulado = 0;
  for (const item of itens) {
    item.percentual = total ? item.totalCentavos / total : 0;
    acumulado += item.percentual;
    item.acumulado = acumulado;
    item.classe = acumulado - item.percentual < 0.8 ? "A" : acumulado - item.percentual < 0.95 ? "B" : "C";
  }
  return { itens, totalCentavos: total };
}


/* Recorrentes: descrição presente em pelo menos 4 dos últimos 6 meses. */
function detectarRecorrentes(lancamentos, mesFinal) {
  const meses = serieMensal(lancamentos, mesFinal, 6).map((m) => m.mes);
  const mapa = new Map();
  for (const l of lancamentos) {
    if (!contaNoTotal(l) || !meses.includes(l.data.slice(0, 7))) continue;
    const chave = descricaoBase(l.descricao);
    const atual = mapa.get(chave) || { descricao: l.descricao, meses: new Set(), valores: [] };
    atual.meses.add(l.data.slice(0, 7));
    atual.valores.push(l.valorCentavos);
    mapa.set(chave, atual);
  }
  return [...mapa.values()]
    .filter((r) => r.meses.size >= 4)
    .map((r) => {
      const ordenados = [...r.valores].sort((a, b) => a - b);
      return { descricao: r.descricao, meses: r.meses.size, valorTipicoCentavos: ordenados[Math.floor(ordenados.length / 2)] };
    })
    .sort((a, b) => Math.abs(b.valorTipicoCentavos) - Math.abs(a.valorTipicoCentavos));
}

/* Projeção: mediana dos últimos 6 meses completos (sem o mês atual,
   para 13º e gastos pontuais não distorcerem). */
function preverFluxo(lancamentos, mesFinal, quantidade = 6) {
  const recorrentes = detectarRecorrentes(lancamentos, mesFinal);
  const serie = serieMensal(lancamentos, somarMeses(mesFinal, -1), 6);
  const mediana = (valores) => {
    const ordenados = [...valores].sort((a, b) => a - b);
    return ordenados[Math.floor(ordenados.length / 2)] || 0;
  };
  const receitas = mediana(serie.map((m) => m.receitas));
  const despesas = mediana(serie.map((m) => m.despesas));
  const projecao = [];
  for (let i = 1; i <= quantidade; i++) {
    projecao.push({ mes: somarMeses(mesFinal, i), receitas, despesas, saldo: receitas + despesas });
  }
  return { recorrentes, projecao };
}

function statusOrcamento(gastoCentavos, tetoCentavos) {
  const fracao = tetoCentavos > 0 ? gastoCentavos / tetoCentavos : 0;
  return { fracao, nivel: fracao >= 1 ? "estourado" : fracao >= 0.8 ? "alerta" : "ok" };
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = {
    CATEGORIAS, CATEGORIAS_FORA_DO_TOTAL, normalizar, categorizar,
    parseValorCentavos, parseData, chaveDe, lerCsv, lerOfx, lerExtrato,
    preparar, totais, totaisPorCategoria, contaNoTotal, formatarReais,
    somarMeses, serieMensal, serieAcumulada, metricasDoMes, curvaAbc, descricaoBase,
    detectarRecorrentes, preverFluxo, statusOrcamento,
  };
}

/* ---------------- Interface (só no navegador) ---------------- */
if (typeof document !== "undefined") {
  const CHAVE_STORAGE = "controle-financeiro-v1";
  let lancamentos = carregar();
  let extras = carregarExtras(); // { orcamentos, contas, metas, regras }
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

  function carregarExtras() {
    try {
      const dados = JSON.parse(localStorage.getItem(CHAVE_STORAGE) || "null");
      return {
        orcamentos: (dados && dados.orcamentos) || {},
        contas: (dados && dados.contas) || [],
        metas: (dados && dados.metas) || [],
        regras: (dados && dados.regras) || {},
      };
    } catch { return { orcamentos: {}, contas: [], metas: [], regras: {} }; }
  }

  function salvar() {
    try {
      localStorage.setItem(CHAVE_STORAGE, JSON.stringify({ versao: 2, lancamentos, ...extras }));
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


  function formatarPercentual(fracao) {
    if (fracao === null || fracao === undefined) return "—";
    return (fracao * 100).toLocaleString("pt-BR", { maximumFractionDigits: 1 }) + "%";
  }

  function graficoEvolucao(serie) {
    const largura = 640, altura = 220, margem = 8, base = altura - 28;
    const maximo = Math.max(1, ...serie.flatMap((m) => [m.receitas, Math.abs(m.despesas), Math.abs(m.saldo)]));
    const passo = (largura - margem * 2) / serie.length;
    const larguraBarra = Math.min(16, passo / 3);
    const y = (valor) => base - (Math.abs(valor) / maximo) * (base - 16);
    let svg = `<svg class="grafico" viewBox="0 0 ${largura} ${altura}" role="img" aria-label="Gráfico de evolução mensal">`;
    svg += `<line x1="${margem}" y1="${base}" x2="${largura - margem}" y2="${base}" stroke="#dde5e1"/>`;
    const pontos = [];
    serie.forEach((m, i) => {
      const centro = margem + passo * i + passo / 2;
      svg += `<rect x="${centro - larguraBarra - 1}" y="${y(m.receitas)}" width="${larguraBarra}" height="${base - y(m.receitas)}" rx="3" fill="#137547"><title>${nomeMes(m.mes)} receitas ${formatarReais(m.receitas)}</title></rect>`;
      svg += `<rect x="${centro + 1}" y="${y(m.despesas)}" width="${larguraBarra}" height="${base - y(m.despesas)}" rx="3" fill="#b3261e"><title>${nomeMes(m.mes)} despesas ${formatarReais(m.despesas)}</title></rect>`;
      pontos.push(`${centro},${m.saldo >= 0 ? y(m.saldo) : base + Math.min(20, (Math.abs(m.saldo) / maximo) * 20)}`);
      const rotulo = m.mes.slice(5) + "/" + m.mes.slice(2, 4);
      svg += `<text x="${centro}" y="${altura - 8}" font-size="11" fill="#5c6b67" text-anchor="middle">${rotulo}</text>`;
    });
    svg += `<polyline points="${pontos.join(" ")}" fill="none" stroke="#17635a" stroke-width="2.5"/>`;
    return svg + "</svg>";
  }

  function graficoAcumulado(serie) {
    if (!serie.length) return `<p class="ajuda">Sem dados ainda.</p>`;
    const largura = 640, altura = 180, margem = 10, topo = 14, base = altura - 26;
    const valores = serie.map((m) => m.acumulado);
    const minimo = Math.min(0, ...valores), maximo = Math.max(0, ...valores);
    const faixa = Math.max(1, maximo - minimo);
    const x = (i) => margem + (serie.length === 1 ? (largura - margem * 2) / 2 : (i / (serie.length - 1)) * (largura - margem * 2));
    const y = (v) => topo + (1 - (v - minimo) / faixa) * (base - topo);
    const pontos = serie.map((m, i) => `${x(i)},${y(m.acumulado)}`).join(" ");
    const ultimo = serie[serie.length - 1];
    return `<svg class="grafico" viewBox="0 0 ${largura} ${altura}" role="img" aria-label="Gráfico de saldo acumulado">
      <line x1="${margem}" y1="${y(0)}" x2="${largura - margem}" y2="${y(0)}" stroke="#dde5e1"/>
      <polyline points="${pontos}" fill="none" stroke="#17635a" stroke-width="2.5"/>
      <text x="${margem}" y="${altura - 8}" font-size="11" fill="#5c6b67">${serie[0].mes}</text>
      <text x="${largura - margem}" y="${altura - 8}" font-size="11" fill="#5c6b67" text-anchor="end">${ultimo.mes}</text>
      <text x="${largura - margem}" y="${Math.max(12, y(ultimo.acumulado) - 8)}" font-size="13" font-weight="700" fill="#0f2e2b" text-anchor="end">${formatarReais(ultimo.acumulado)}</text>
    </svg>`;
  }

  function renderizarPainel() {
    const m = metricasDoMes(lancamentos, mesAtual);
    const cartoes = [
      ["Taxa de poupança", formatarPercentual(m.taxaPoupanca), "do que entrou, quanto sobrou"],
      ["Comprometimento da renda", formatarPercentual(m.comprometimento), "despesas sobre receitas"],
      ["Média de despesas (3 meses)", formatarReais(-Math.round(m.mediaDespesas3m)), "meses anteriores a este"],
      ["Despesas vs. ano anterior", m.variacaoDespesas === null ? "—" : (m.variacaoDespesas > 0 ? "+" : "") + formatarPercentual(m.variacaoDespesas), "mesmo mês do ano passado"],
      ["Maior despesa do mês", m.maiorDespesa ? formatarReais(m.maiorDespesa.valorCentavos) : "—", m.maiorDespesa ? escaparHtml(m.maiorDespesa.descricao) : "sem despesas"],
      ["Lançamentos no mês", String(lancamentos.filter((l) => l.data.startsWith(mesAtual)).length), "entradas e saídas"],
    ];
    $("metricas").innerHTML = cartoes.map(([rotulo, valor, detalhe]) =>
      `<div class="cartao"><div class="rotulo">${rotulo}</div><div class="valor">${valor}</div><div class="detalhe">${detalhe}</div></div>`).join("");
    $("grafico-evolucao").innerHTML = graficoEvolucao(serieMensal(lancamentos, mesAtual, 12));
    $("grafico-acumulado").innerHTML = graficoAcumulado(serieAcumulada(lancamentos));

    const periodo = $("periodo-abc").value;
    const limite = periodo === "mes" ? mesAtual : periodo === "12" ? somarMeses(mesAtual, -11) : null;
    const doPeriodo = lancamentos.filter((l) => {
      const mes = l.data.slice(0, 7);
      return periodo === "mes" ? mes === mesAtual : periodo === "12" ? mes >= limite && mes <= mesAtual : true;
    });
    const abc = curvaAbc(doPeriodo);
    const porClasse = ["A", "B", "C"].map((classe) => {
      const itens = abc.itens.filter((i) => i.classe === classe);
      return `${classe}: ${itens.length} item(ns), ${formatarPercentual(itens.reduce((s, i) => s + i.percentual, 0))} do gasto`;
    }).join(" · ");
    $("abc-resumo").textContent = abc.itens.length
      ? `Total de despesas no período: ${formatarReais(-abc.totalCentavos)}. ${porClasse}.`
      : "Sem despesas neste período.";
    $("abc-lista").innerHTML = abc.itens.slice(0, 15).map((item) => `
      <li class="item-abc">
        <div class="linha">
          <span class="descricao">${escaparHtml(item.descricao)}<span class="selo classe-${item.classe.toLowerCase()}">classe ${item.classe}</span></span>
          <strong class="negativo">${formatarReais(-item.totalCentavos)}</strong>
        </div>
        <div class="linha meta"><span>${item.ocorrencias}x no período</span>
          <span>${formatarPercentual(item.percentual)} · acumulado ${formatarPercentual(item.acumulado)}</span></div>
        <div class="barra-fundo"><div class="barra classe-${item.classe.toLowerCase()}" style="width:${Math.max(2, item.percentual * 100)}%"></div></div>
      </li>`).join("");
  }


  function renderizarExtras() {
    // Orçamentos
    const doMes = lancamentos.filter((l) => l.data.startsWith(mesAtual));
    const gastos = {};
    for (const l of doMes) if (contaNoTotal(l) && l.valorCentavos < 0) gastos[l.categoria] = (gastos[l.categoria] || 0) + Math.abs(l.valorCentavos);
    const entradasOrcamento = Object.entries(extras.orcamentos).filter(([, teto]) => teto > 0);
    $("orcamentos").innerHTML = entradasOrcamento.length ? `<ul class="lista simples">` + entradasOrcamento.map(([categoria, teto]) => {
      const gasto = gastos[categoria] || 0;
      const st = statusOrcamento(gasto, teto);
      return `<li class="item-abc"><div class="linha"><span class="descricao">${CATEGORIAS[categoria] || categoria}</span>
        <strong>${formatarReais(-gasto)} de ${formatarReais(-teto)}</strong></div>
        <div class="linha meta"><span>${formatarPercentual(st.fracao)} do teto</span>
        <span>${st.nivel === "estourado" ? "teto estourado" : st.nivel === "alerta" ? "perto do teto" : "dentro do teto"}</span></div>
        <div class="barra-fundo"><div class="barra orcamento-${st.nivel}" style="width:${Math.min(100, st.fracao * 100)}%"></div></div></li>`;
    }).join("") + `</ul>` : `<p class="ajuda">Nenhum teto definido ainda. Defina abaixo ou peça a sugestão pela média.</p>`;

    // Recorrentes e previsão
    const { recorrentes, projecao } = preverFluxo(lancamentos, mesAtual, 6);
    $("previsao").innerHTML = `<table class="relatorio"><tr><th>Mês</th><th>Entradas previstas</th><th>Saídas previstas</th><th>Saldo previsto</th></tr>` +
      projecao.map((m) => `<tr><td>${nomeMes(m.mes)}</td><td>${formatarReais(m.receitas)}</td><td>${formatarReais(m.despesas)}</td><td>${formatarReais(m.saldo)}</td></tr>`).join("") + `</table>`;
    $("recorrentes").innerHTML = recorrentes.length
      ? recorrentes.slice(0, 12).map((r) => `<li><span>${escaparHtml(r.descricao)} <span class="selo">${r.meses}/6 meses</span></span><strong class="${r.valorTipicoCentavos < 0 ? "negativo" : "positivo"}">${formatarReais(r.valorTipicoCentavos)}</strong></li>`).join("")
      : `<li class="vazio">Nenhum recorrente detectado ainda.</li>`;

    // Patrimônio
    const ativos = extras.contas.filter((c) => c.tipo === "ativo").reduce((soma, c) => soma + c.valorCentavos, 0);
    const dividas = extras.contas.filter((c) => c.tipo === "divida").reduce((soma, c) => soma + c.valorCentavos, 0);
    $("patrimonio-resumo").textContent = extras.contas.length
      ? `Você tem ${formatarReais(ativos)}, deve ${formatarReais(dividas)} e seu patrimônio líquido é ${formatarReais(ativos - dividas)}.`
      : "Cadastre poupança, investimentos, financiamento e outras dívidas para ver seu patrimônio líquido.";
    $("contas").innerHTML = extras.contas.map((c, i) =>
      `<li><span>${escaparHtml(c.nome)} <span class="selo">${c.tipo === "ativo" ? "tenho" : "devo"}</span></span>
       <span><strong class="${c.tipo === "ativo" ? "positivo" : "negativo"}">${formatarReais(c.tipo === "ativo" ? c.valorCentavos : -c.valorCentavos)}</strong>
       <button type="button" class="excluir" data-excluir-conta="${i}">Excluir</button></span></li>`).join("");

    // Metas
    $("metas").innerHTML = extras.metas.length ? extras.metas.map((meta, i) => {
      const fracao = meta.alvoCentavos > 0 ? meta.atualCentavos / meta.alvoCentavos : 0;
      let detalhe = `${formatarPercentual(fracao)} da meta`;
      if (meta.prazo) {
        const mesesRestantes = Math.max(1, (Number(meta.prazo.slice(0, 4)) - Number(mesAtual.slice(0, 4))) * 12 + Number(meta.prazo.slice(5, 7)) - Number(mesAtual.slice(5, 7)));
        const falta = Math.max(0, meta.alvoCentavos - meta.atualCentavos);
        detalhe += falta ? ` · guardar ${formatarReais(Math.ceil(falta / mesesRestantes))}/mês até ${meta.prazo}` : " · meta atingida";
      }
      return `<li class="item-abc"><div class="linha"><span class="descricao">${escaparHtml(meta.nome)}</span>
        <span><strong>${formatarReais(meta.atualCentavos)} de ${formatarReais(meta.alvoCentavos)}</strong>
        <button type="button" class="excluir" data-excluir-meta="${i}">Excluir</button></span></div>
        <div class="linha meta"><span>${detalhe}</span></div>
        <div class="barra-fundo"><div class="barra meta" style="width:${Math.min(100, fracao * 100)}%"></div></div></li>`;
    }).join("") : `<li class="vazio">Nenhuma meta ainda.</li>`;

    // Relatório anual
    const anos = [...new Set(lancamentos.map((l) => l.data.slice(0, 4)))].sort().reverse();
    const seletor = $("ano-relatorio");
    const anoAtual = seletor.value || anos[0] || mesAtual.slice(0, 4);
    seletor.innerHTML = anos.map((ano) => `<option value="${ano}"${ano === anoAtual ? " selected" : ""}>${ano}</option>`).join("");
    const doAno = lancamentos.filter((l) => l.data.startsWith(anoAtual));
    const t = totais(doAno);
    const cats = totaisPorCategoria(doAno);
    $("relatorio-anual").innerHTML = `<table class="relatorio">
      <tr><th>${anoAtual}</th><th>Valor</th></tr>
      <tr><td>Receitas</td><td>${formatarReais(t.receitas)}</td></tr>
      <tr><td>Despesas</td><td>${formatarReais(t.despesas)}</td></tr>
      <tr><td><strong>Saldo do ano</strong></td><td><strong>${formatarReais(t.saldo)}</strong></td></tr>
      ${cats.map((c) => `<tr><td>${CATEGORIAS[c.categoria] || c.categoria}</td><td>${formatarReais(c.valorCentavos)}</td></tr>`).join("")}
      </table>`;
  }

  function renderizar() {
    $("nome-mes").textContent = nomeMes(mesAtual);
    const doMes = lancamentos
      .filter((l) => l.data.startsWith(mesAtual))
      .sort((a, b) => b.data.localeCompare(a.data));
    const busca = normalizar(($("busca") || {}).value || "");
    const filtroCategoria = ($("filtro-categoria") || {}).value || "";
    const todosMeses = ($("busca-todos-meses") || {}).checked;
    const visiveis = (todosMeses ? [...lancamentos].sort((a, b) => b.data.localeCompare(a.data)) : doMes)
      .filter((l) => (!busca || normalizar(l.descricao).includes(busca)) && (!filtroCategoria || l.categoria === filtroCategoria))
      .slice(0, 300);
    const t = totais(doMes);
    $("receitas").textContent = formatarReais(t.receitas);
    $("despesas").textContent = formatarReais(t.despesas);
    $("saldo").textContent = formatarReais(t.saldo);

    renderizarPainel();
    renderizarExtras();
    const cats = totaisPorCategoria(doMes);
    $("categorias").innerHTML = cats.length
      ? cats.map((c) => `<li><span>${CATEGORIAS[c.categoria] || c.categoria}</span>
          <strong class="${c.valorCentavos < 0 ? "negativo" : "positivo"}">${formatarReais(c.valorCentavos)}</strong></li>`).join("")
      : `<li class="vazio">Nenhum lançamento neste mês.</li>`;

    $("lista").innerHTML = visiveis.length
      ? visiveis.map((l) => `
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
      const tipo = $("tipo-importacao").value;
      for (const item of itens) {
        const regra = extras.regras[descricaoBase(item.descricao)];
        if (regra && CATEGORIAS[regra]) item.categoria = regra;
        if (tipo.startsWith("cartao")) {
          // Na fatura, compra costuma vir positiva; pagamento/crédito, negativo.
          item.valorCentavos = -item.valorCentavos;
          item.cartao = tipo === "cartao-na" ? "Ná" : "Edu";
          if (/pagamento|credito|estorno/i.test(item.descricao) && item.valorCentavos > 0) item.categoria = "pagamento_fatura";
        }
      }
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
      if (categoria !== item.categoria) extras.regras[descricaoBase(item.descricao)] = categoria;
      lancamentos.push({
        id: novoId(), chave: item.chave, data: item.data,
        descricao: item.descricao, valorCentavos: item.valorCentavos,
        categoria, origem: item.cartao ? "cartao" : "importacao", cartao: item.cartao || null,
      });
      existentes.add(item.chave);
      adicionados++;
    });
    const tipoImportacao = $("tipo-importacao").value;
    if (adicionados && tipoImportacao.startsWith("cartao")) {
      const mesFatura = $("mes-fatura").value || mesAtual;
      const rotulo = tipoImportacao === "cartao-na" ? "cartao na" : "cartao edu";
      for (const l of lancamentos) {
        if (l.data.startsWith(mesFatura) && descricaoBase(l.descricao) === rotulo) l.categoria = "pagamento_fatura";
      }
    }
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
      { app: "controle-financeiro", versao: 2, exportadoEm: new Date().toISOString(), lancamentos, ...extras },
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
          origem: l.origem || "importacao", cartao: l.cartao || null,
        });
        existentes.add(l.chave);
        adicionados++;
      }
      if (dados && typeof dados === "object") {
        if (dados.orcamentos) extras.orcamentos = { ...extras.orcamentos, ...dados.orcamentos };
        if (Array.isArray(dados.contas) && dados.contas.length) extras.contas = dados.contas;
        if (Array.isArray(dados.metas) && dados.metas.length) extras.metas = dados.metas;
        if (dados.regras) extras.regras = { ...extras.regras, ...dados.regras };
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
    $("periodo-abc").addEventListener("change", renderizar);
    $("orcamento-categoria").innerHTML = opcoesCategoria("mercado");
    $("filtro-categoria").innerHTML = `<option value="">Todas</option>` + opcoesCategoria("");
    $("mes-fatura").value = mesAtual;
    $("busca").addEventListener("input", renderizar);
    $("filtro-categoria").addEventListener("change", renderizar);
    $("busca-todos-meses").addEventListener("change", renderizar);
    $("ano-relatorio").addEventListener("change", renderizar);
    $("imprimir-relatorio").addEventListener("click", () => window.print());
    $("form-orcamento").addEventListener("submit", (e) => {
      e.preventDefault();
      try {
        const teto = Math.abs(parseValorCentavos($("orcamento-valor").value));
        if (!teto) throw new Error("informe um teto maior que zero");
        extras.orcamentos[$("orcamento-categoria").value] = teto;
        salvar(); renderizar(); mostrarMensagem("Teto salvo.");
      } catch (erro) { mostrarMensagem(erro.message, true); }
    });
    $("sugerir-orcamentos").addEventListener("click", () => {
      const meses = serieMensal(lancamentos, somarMeses(mesAtual, -1), 6).map((m) => m.mes);
      const somas = {};
      for (const l of lancamentos) {
        if (!contaNoTotal(l) || l.valorCentavos >= 0 || !meses.includes(l.data.slice(0, 7))) continue;
        somas[l.categoria] = (somas[l.categoria] || 0) + Math.abs(l.valorCentavos);
      }
      let criados = 0;
      for (const [categoria, soma] of Object.entries(somas)) {
        extras.orcamentos[categoria] = Math.round(soma / 6);
        criados++;
      }
      salvar(); renderizar();
      mostrarMensagem(criados ? `Tetos sugeridos pela média de 6 meses para ${criados} categoria(s). Ajuste os que quiser.` : "Sem histórico suficiente para sugerir tetos.");
    });
    $("form-conta").addEventListener("submit", (e) => {
      e.preventDefault();
      try {
        const valor = Math.abs(parseValorCentavos($("conta-valor").value));
        const nome = $("conta-nome").value.trim();
        if (!nome || !valor) throw new Error("informe nome e valor");
        const existente = extras.contas.find((c) => normalizar(c.nome) === normalizar(nome));
        if (existente) { existente.tipo = $("conta-tipo").value; existente.valorCentavos = valor; }
        else extras.contas.push({ nome, tipo: $("conta-tipo").value, valorCentavos: valor });
        salvar(); renderizar(); e.target.reset(); mostrarMensagem("Conta salva.");
      } catch (erro) { mostrarMensagem(erro.message, true); }
    });
    $("contas").addEventListener("click", (e) => {
      const botao = e.target.closest("[data-excluir-conta]");
      if (!botao) return;
      extras.contas.splice(Number(botao.dataset.excluirConta), 1);
      salvar(); renderizar();
    });
    $("form-meta").addEventListener("submit", (e) => {
      e.preventDefault();
      try {
        const alvo = Math.abs(parseValorCentavos($("meta-alvo").value));
        const atual = Math.abs(parseValorCentavos($("meta-atual").value || "0"));
        const nome = $("meta-nome").value.trim();
        if (!nome || !alvo) throw new Error("informe nome e valor-alvo");
        extras.metas.push({ nome, alvoCentavos: alvo, atualCentavos: atual, prazo: $("meta-prazo").value || null });
        salvar(); renderizar(); e.target.reset(); $("meta-atual").value = "0"; mostrarMensagem("Meta salva.");
      } catch (erro) { mostrarMensagem(erro.message, true); }
    });
    $("metas").addEventListener("click", (e) => {
      const botao = e.target.closest("[data-excluir-meta]");
      if (!botao) return;
      extras.metas.splice(Number(botao.dataset.excluirMeta), 1);
      salvar(); renderizar();
    });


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
