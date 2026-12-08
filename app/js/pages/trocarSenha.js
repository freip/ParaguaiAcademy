// Troca de senha. Serve nos dois casos: a obrigatória do primeiro acesso e a
// voluntária, quando o aluno abre "Trocar senha" pelo menu.
import { trocarSenha, precisaTrocarSenha, soCalculadora } from "../auth.js";

const destino = (ctx) => (soCalculadora(ctx) ? "#/app/calculadora" : "#/app");

export function render(ctx) {
  const obrigatoria = precisaTrocarSenha(ctx);
  return `<div class="auth-wrap"><div class="card auth-card">
    <h1>${obrigatoria ? "Crie uma nova senha" : "Trocar senha"}</h1>
    <p class="sub">${obrigatoria
      ? "No primeiro acesso, defina uma senha só sua."
      : "Escolha uma senha nova. Da próxima vez, entre com ela."}</p>
    <form id="form-senha" novalidate>
      <div class="field">
        <label for="s1">Nova senha</label>
        <input id="s1" type="password" autocomplete="new-password" minlength="6" required>
        <span class="muted" style="font-size:13px">Pelo menos 6 caracteres.</span>
      </div>
      <div class="field">
        <label for="s2">Repita a senha</label>
        <input id="s2" type="password" autocomplete="new-password" minlength="6" required>
      </div>
      <button class="btn block" id="btn-senha" type="submit">Salvar e continuar</button>
      <p class="form-msg erro" id="msg-senha" role="alert"></p>
    </form>
    ${obrigatoria ? "" : `<p class="muted mt-3" style="font-size:14px">
      <a class="link" href="${destino(ctx)}">Voltar sem trocar</a>
    </p>`}
  </div></div>`;
}

export function aoMontar(ctx, app) {
  const form = document.getElementById("form-senha");
  const msg = document.getElementById("msg-senha");
  const btn = document.getElementById("btn-senha");
  form?.addEventListener("submit", async (e) => {
    e.preventDefault();
    msg.className = "form-msg erro"; msg.textContent = "";
    const s1 = document.getElementById("s1").value;
    const s2 = document.getElementById("s2").value;
    if (s1 !== s2) { msg.textContent = "As senhas não são iguais."; return; }
    btn.disabled = true; btn.textContent = "Salvando...";
    try {
      await trocarSenha(s1);
      await app.recarregar();
      app.navegar(destino(app.ctx() || ctx));
    } catch (err) {
      msg.textContent = err.message;
      btn.disabled = false; btn.textContent = "Salvar e continuar";
    }
  });
}
