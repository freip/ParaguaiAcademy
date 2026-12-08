// Autenticação do aluno: login por número + senha, troca obrigatória de
// senha no primeiro acesso e carregamento do contexto (perfil, acessos,
// progresso) usado pela área do aluno.
import {
  authToken, rest, rpc, atualizarUsuario, sessaoAtiva, limparSessao,
} from "./lib/supabase.js";

// Normaliza o número para o formato E.164 (+55...). Precisa bater com o
// número usado quando o admin cria a conta.
export function normalizarTelefone(entrada) {
  let d = String(entrada || "").replace(/\D/g, "").replace(/^0+/, "");
  if (!d) return "";
  if (d.length <= 11) d = "55" + d; // sem código do país: assume Brasil
  return "+" + d;
}

// O Supabase exige senha de 6+ caracteres, mas o aluno entra com os 4 últimos
// dígitos do celular. Senha curta é completada sempre do mesmo jeito — aqui e
// na criação da conta (api/admin/_comum.js e scripts/criar-turma.mjs) —, então
// o aluno digita só os 4 dígitos. Senha de 6+ passa intacta.
export const senhaAuth = (senha) => {
  const s = String(senha ?? "");
  return s.length >= 6 ? s : `${s}.pa${s}`;
};

// Números para tentar no login, na ordem. A conta é criada com o celular sem
// DDD (ex.: +55997650085), mas muita gente digita com DDD por costume: tentar
// as duas formas evita o "senha incorreta" que não é senha.
export function telefonesCandidatos(entrada) {
  let d = String(entrada || "").replace(/\D/g, "").replace(/^0+/, "");
  if (d.length < 8) return [];
  if (d.startsWith("55") && d.length > 11) d = d.slice(2); // digitou o +55
  const fones = ["+55" + d];
  if (d.length === 10 || d.length === 11) fones.push("+55" + d.slice(2)); // sem o DDD
  return fones;
}

export async function entrar(numero, senha) {
  const fones = telefonesCandidatos(numero);
  if (!fones.length) throw new Error("Informe seu número de celular.");
  if (!senha) throw new Error("Informe sua senha.");
  const password = senhaAuth(senha);
  let ultimoErro;
  for (const phone of fones) {
    try {
      await authToken("password", { phone, password });
      return carregarContexto();
    } catch (e) { ultimoErro = e; }
  }
  throw ultimoErro;
}

export function sair() { limparSessao(); }

// Reúne tudo que a área do aluno precisa para montar a navegação e as telas.
export async function carregarContexto() {
  const s = sessaoAtiva();
  if (!s) return null;
  const uid = s.user?.id;
  try { await rpc("inicializar_meu_progresso"); } catch {}
  const [perfilArr, acessos, progresso, nichosInfo] = await Promise.all([
    rest(`perfis?select=*&id=eq.${uid}`),
    rest(`acessos?select=nicho,liberado_em&usuario_id=eq.${uid}`),
    rest(`progresso_etapas?select=etapa,status,checklist,concluida_em&order=etapa.asc`),
    rest(`nichos?select=slug,nome,ordem&ativo=is.true&order=ordem.asc`),
  ]);
  const perfil = perfilArr?.[0] || null;
  return {
    uid,
    perfil,
    plano: perfil?.plano === "pro" ? "pro" : "standard",
    // O admin nunca fica preso à calculadora (precisa conferir as telas).
    escopo: perfil?.escopo === "calculadora" && perfil?.papel !== "admin"
      ? "calculadora" : "completo",
    acessos: acessos || [],
    progresso: progresso || [],
    nichos: (acessos || []).map((a) => a.nicho),
    nichosInfo: nichosInfo || [],
  };
}

export async function trocarSenha(novaSenha) {
  if (!novaSenha || novaSenha.length < 6) {
    throw new Error("A senha precisa ter pelo menos 6 caracteres.");
  }
  await atualizarUsuario({ password: senhaAuth(novaSenha) });
  await rpc("concluir_troca_senha");
}

// ---------- Leitura do contexto (usadas pela navegação e telas) ----------

export const temAcesso = (ctx) => !!ctx && ctx.nichos.length > 0;

export const precisaTrocarSenha = (ctx) => !!ctx?.perfil?.deve_trocar_senha;

// Conta liberada só para a calculadora: o resto da plataforma fica fechado.
// A tela só esconde; quem barra de verdade é a RLS (0013_escopo_calculadora).
export const soCalculadora = (ctx) => ctx?.escopo === "calculadora";

export const statusEtapa = (ctx, n) =>
  ctx?.progresso?.find((p) => p.etapa === n)?.status || "bloqueada";

export const etapaAtual = (ctx) =>
  ctx?.progresso?.find((p) => p.status === "atual")?.etapa || null;

export const etapaConcluida = (ctx, n) => statusEtapa(ctx, n) === "concluida";

// Certificado libera quando nenhuma etapa aplicável está pendente.
export const trilhaConcluida = (ctx) =>
  !!ctx?.progresso?.length &&
  ctx.progresso.every((p) => p.status === "concluida" || p.status === "nao_se_aplica");

export const nomeNicho = (ctx, slug) =>
  ctx?.nichosInfo?.find((n) => n.slug === slug)?.nome || slug;

// ---------- Plano do aluno ----------
// O admin vê tudo (precisa conferir as telas do Pro).
export const ehPro = (ctx) =>
  ctx?.plano === "pro" || ctx?.perfil?.papel === "admin";

export const nomePlano = (ctx) => (ehPro(ctx) ? "Pro" : "Standard");
