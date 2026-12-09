// Cria (ou atualiza) de uma vez todas as contas de scripts/turma.json.
// Cada aluno entra com o número dele e os 4 últimos dígitos como senha.
//
// Como usar (PowerShell), a partir da raiz do projeto:
//   $env:SUPABASE_SERVICE_ROLE_KEY = "COLE_AQUI_A_SERVICE_ROLE_KEY"
//   node scripts/criar-turma.mjs                 # a turma toda
//   node scripts/criar-turma.mjs --teste         # só mostra o que faria
//   node scripts/criar-turma.mjs --so=988421515  # só esses logins (virgula separa)
//
// A service role key fica em: Supabase > Project Settings > API > service_role
// (secret). Ela é secreta: nao suba no git nem compartilhe.
//
// Rodar duas vezes nao duplica nada: quem ja existe tem a senha, o nome e o
// escopo atualizados.
//
// CUIDADO: "senha atualizada" vale para TODO MUNDO da lista. Depois que os
// acessos ja foram distribuidos, rodar o script inteiro devolve a senha de
// quem ja trocou a dela para os 4 digitos. Para acrescentar alguem novo (ou
// mexer num aluno so), use --so= e nao encoste em quem ja esta usando.

import { readFile } from "node:fs/promises";

const SB_URL = process.env.SB_URL || "https://jflqyoshiwiiwrjsmmzv.supabase.co";
const KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
const TESTE = process.argv.includes("--teste");
const ARQUIVO = new URL("./turma.json", import.meta.url);

// --so=988421515,997650085 → mexe so nesses; vazio = turma toda.
const SO = new Set(
  (process.argv.find((a) => a.startsWith("--so=")) || "")
    .slice(5).split(",").map((s) => s.replace(/\D/g, "")).filter(Boolean),
);

const sair = (msg) => { console.error("\n  " + msg + "\n"); process.exit(1); };

if (!KEY && !TESTE) sair("Defina a variavel SUPABASE_SERVICE_ROLE_KEY antes de rodar.");

const headers = {
  apikey: KEY,
  Authorization: "Bearer " + KEY,
  "Content-Type": "application/json",
};

// Mesma regra de app/js/auth.js e api/admin/_comum.js: o Supabase exige 6+
// caracteres, entao a senha de 4 digitos e completada sempre do mesmo jeito.
const senhaAuth = (s) => (String(s).length >= 6 ? String(s) : `${s}.pa${s}`);

const soDigitos = (s) => String(s || "").replace(/\D/g, "");

// Le a lista toda de usuarios do Auth para saber quem ja existe (a Admin API
// nao filtra por telefone).
async function usuariosPorTelefone() {
  const mapa = new Map();
  for (let pagina = 1; pagina <= 50; pagina++) {
    const r = await fetch(`${SB_URL}/auth/v1/admin/users?page=${pagina}&per_page=200`, { headers });
    if (!r.ok) sair("Nao consegui listar os usuarios: " + (await r.text()));
    const { users = [] } = await r.json();
    for (const u of users) if (u.phone) mapa.set("+" + soDigitos(u.phone), u.id);
    if (users.length < 200) break;
  }
  return mapa;
}

async function main() {
  let cru;
  try { cru = await readFile(ARQUIVO, "utf8"); }
  catch {
    sair("Nao achei scripts/turma.json (ele fica fora do Git, de proposito).\n"
      + "  Monte o seu a partir do modelo:\n"
      + "      cp scripts/turma.exemplo.json scripts/turma.json");
  }
  const cfg = JSON.parse(cru);
  const todos = cfg.alunos || [];
  const escopo = cfg.escopo === "calculadora" ? "calculadora" : "completo";
  const plano = cfg.plano === "pro" ? "pro" : "standard";
  const nicho = cfg.nicho || "geral";

  // Confere a lista inteira antes de tocar no banco, mesmo com --so: login
  // repetido no arquivo criaria confusao mais tarde.
  const vistos = new Set();
  for (const a of todos) {
    const login = soDigitos(a.login);
    if (login.length < 8) sair(`Login curto demais: "${a.login}" (${a.nome || "sem nome"}).`);
    if (vistos.has(login)) sair(`Login repetido na lista: ${login}.`);
    vistos.add(login);
  }

  if (SO.size) {
    for (const l of SO) if (!vistos.has(l)) sair(`--so=${l} nao esta em turma.json.`);
  }
  const alunos = SO.size ? todos.filter((a) => SO.has(soDigitos(a.login))) : todos;

  console.log(`\n  ${alunos.length} de ${todos.length} alunos · escopo "${escopo}" · plano ${plano}`
    + `${SO.size ? `  [--so: o resto da turma nao e tocado]` : ""}`
    + `${TESTE ? "  [TESTE: nada e gravado]" : ""}\n`);

  const existentes = TESTE ? new Map() : await usuariosPorTelefone();
  let criados = 0, atualizados = 0, falhas = 0;
  const tabela = [];

  for (const a of alunos) {
    const login = soDigitos(a.login);
    const phone = "+55" + login;
    const senha = login.slice(-4);
    const nome = (a.nome || "").trim();
    const whatsapp = a.whatsapp || null;

    if (TESTE) {
      tabela.push({ nome: nome || "—", entra_com: login, senha, conta: phone });
      continue;
    }

    try {
      let uid = existentes.get(phone);
      if (uid) {
        const r = await fetch(`${SB_URL}/auth/v1/admin/users/${uid}`, {
          method: "PUT", headers, body: JSON.stringify({ password: senhaAuth(senha) }),
        });
        if (!r.ok) throw new Error(await r.text());
        atualizados++;
      } else {
        const r = await fetch(`${SB_URL}/auth/v1/admin/users`, {
          method: "POST", headers,
          body: JSON.stringify({ phone, password: senhaAuth(senha), phone_confirm: true }),
        });
        const novo = await r.json();
        if (!r.ok) throw new Error(novo.msg || novo.message || JSON.stringify(novo));
        uid = novo.id;
        criados++;
      }

      // Libera o nicho (a area do aluno exige pelo menos um acesso).
      // on_conflict e obrigatorio: sem ele o PostgREST resolve o conflito pela
      // chave primaria (acessos.id), nao pela unique (usuario_id, nicho), e a
      // segunda rodada estoura 23505 em vez de nao fazer nada.
      const rAcesso = await fetch(`${SB_URL}/rest/v1/acessos?on_conflict=usuario_id,nicho`, {
        method: "POST",
        headers: { ...headers, Prefer: "resolution=merge-duplicates,return=minimal" },
        body: JSON.stringify({ usuario_id: uid, nicho }),
      });
      if (!rAcesso.ok) throw new Error("acesso: " + (await rAcesso.text()));

      // Perfil. deve_trocar_senha = false: a senha de 4 digitos e para usar
      // como esta; a troca fica disponivel no menu quando ele quiser.
      const patch = {
        nicho_principal: nicho, plano, escopo,
        deve_trocar_senha: false, whatsapp,
      };
      if (nome) patch.nome = nome;
      const rPerfil = await fetch(`${SB_URL}/rest/v1/perfis?id=eq.${uid}`, {
        method: "PATCH", headers: { ...headers, Prefer: "return=minimal" },
        body: JSON.stringify(patch),
      });
      if (!rPerfil.ok) throw new Error("perfil: " + (await rPerfil.text()));

      tabela.push({ nome: nome || "—", entra_com: login, senha, conta: phone });
    } catch (e) {
      falhas++;
      console.error(`  FALHOU ${login} (${nome || "sem nome"}): ${e.message}`);
    }
  }

  console.table(tabela);
  if (TESTE) {
    console.log("\n  Teste: nada foi gravado. Tire o --teste para criar.\n");
    return;
  }
  console.log(`\n  Criados: ${criados} · Atualizados: ${atualizados} · Falhas: ${falhas}`);
  console.log("  Cada um entra em /app com o numero da coluna 'entra_com' e a senha ao lado.");
  console.log("  Eles so enxergam a calculadora; a troca de senha fica no menu.\n");
}

main().catch((e) => sair("Erro: " + e.message));
