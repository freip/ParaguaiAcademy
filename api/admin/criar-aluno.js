// Cria uma conta de aluno (telefone + senha, sem SMS), libera o acesso e
// define o plano (standard por padrão) e o escopo (plataforma inteira ou só a
// calculadora). Só funciona para quem está logado como admin.
import { SB_URL, SECRET, admH, exigirAdmin, normalizarTelefone, senhaAuth, lerBody } from "./_comum.js";

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ erro: "Método não permitido." });
  if (!SECRET) return res.status(500).json({ erro: "Service role não configurada no servidor." });
  if (!(await exigirAdmin(req))) return res.status(403).json({ erro: "Sem permissão." });

  const { numero, senha, nicho, nome, plano, escopo, trocar_senha } = await lerBody(req);
  const phone = normalizarTelefone(numero);
  // 11 = "+55" + 8 dígitos: aceita celular com ou sem DDD, com ou sem o nono.
  if (phone.length < 11) return res.status(400).json({ erro: "Número inválido." });
  if (!senha || senha.length < 4) return res.status(400).json({ erro: "Senha precisa de 4+ caracteres." });

  const rc = await fetch(`${SB_URL}/auth/v1/admin/users`, {
    method: "POST", headers: admH(),
    body: JSON.stringify({ phone, password: senhaAuth(senha), phone_confirm: true }),
  });
  const novo = await rc.json();
  if (!rc.ok) return res.status(400).json({ erro: novo.msg || novo.message || "Falha ao criar (número já existe?)." });

  if (nicho) {
    // on_conflict aponta a unique (usuario_id, nicho); sem ele o PostgREST
    // tentaria resolver pela chave primaria e estouraria 23505 no repeteco.
    await fetch(`${SB_URL}/rest/v1/acessos?on_conflict=usuario_id,nicho`, {
      method: "POST", headers: { ...admH(), Prefer: "resolution=merge-duplicates,return=minimal" },
      body: JSON.stringify({ usuario_id: novo.id, nicho }),
    });
  }
  const patch = {
    nicho_principal: nicho || null,
    plano: plano === "pro" ? "pro" : "standard",
    escopo: escopo === "calculadora" ? "calculadora" : "completo",
    // Senha de 4 dígitos é para usar como está: só força a troca se pedirem.
    deve_trocar_senha: trocar_senha !== false,
  };
  if (nome) patch.nome = nome;
  await fetch(`${SB_URL}/rest/v1/perfis?id=eq.${novo.id}`, {
    method: "PATCH", headers: { ...admH(), Prefer: "return=minimal" }, body: JSON.stringify(patch),
  });

  res.status(200).json({ id: novo.id, phone });
}
