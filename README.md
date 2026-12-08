# Paraguai Academy

Plataforma do curso de importação do Paraguai: página de vendas, área do aluno
com 8 etapas, ferramentas (calculadora, fornecedores, freteiros, envio) e painel
de admin. HTML + JavaScript em módulos ES (sem build) + Supabase (login, dados,
RLS) + funções serverless no Vercel.

## Endereços

| Rota | O que é |
|---|---|
| `/` | Home institucional: o que é a Academy. **Não vende nada** |
| `/curso-basico` | Página de vendas (preço, oferta, garantia) |
| `/baixar` | Entrega do guia gratuito (não indexada) |
| `/app` | Área do aluno (SPA). Sem login, redireciona para `/` |
| `/app/#/entrar` | Login do aluno (número + senha) |
| `/app/admin.html` | Painel do admin |
| `/api/*` | Funções serverless (cotação, criar/resetar aluno) |

A separação é de propósito: aluno que digita o endereço principal cai na home,
nunca numa página de oferta. Quem decide o destino é `app/js/config.js` —
`PAGINA_INICIAL` (`/`) para quem não está logado e `PAGINA_VENDAS`
(`/curso-basico`) para quem está logado e ainda não tem acesso pago.

> A raiz do deploy na Vercel é a **raiz do repositório** (Root Directory vazio).
> Os arquivos da página de vendas moram na raiz justamente por isso.

## Planos do aluno

| | Standard | Pro |
|---|---|---|
| Preço | R$ 49,90 (pagamento único) | R$ 500 de entrada + R$ 49/trimestre |
| Trilha, calculadora, freteiros, envio | sim | sim |
| Fornecedores | só os abertos | todos, inclusive os premium |
| Compras coletivas, mentoria com chamadas, acompanhamento | — | sim |

O plano fica em `perfis.plano` e o admin troca em **Alunos → Virar Pro**. O que
é do Pro aparece com cadeado para o Standard e leva a `#/app/plano`. Os valores
ficam em **Configurações** (`plano_standard_valor`, `plano_pro_valor`,
`plano_pro_recorrencia`, `url_checkout`, `url_checkout_pro`).

Quem protege de verdade é a RLS: a view `fornecedores_lista` apaga o contato das
lojas premium e as chaves marcadas `so_pro` em `configuracoes` (link do grupo de
compras coletivas, contato da mentoria) nem são enviadas ao Standard.

Nicho: existe só o **Geral**. Nenhuma tela filtra por nicho.

## Até onde a conta vai (escopo)

Além do plano, `perfis.escopo` diz quanto da plataforma a conta abre:

| escopo | O que ele vê |
|---|---|
| `completo` | tudo (o padrão de todo aluno) |
| `calculadora` | só a calculadora e as próprias simulações |

O admin troca em **Alunos → Só calculadora / Abrir a plataforma**. Esconder o
menu não basta: a RLS do `0013` fecha no banco os fornecedores, os freteiros,
as regras de frete, os vídeos e o checklist das etapas. O admin nunca entra
nesse escopo, para conseguir conferir as telas.

## Senha de 4 dígitos

A turma da calculadora entra com o celular e os **4 últimos dígitos** como
senha. O Supabase exige 6+ caracteres, então `senhaAuth()` completa a senha
curta sempre do mesmo jeito (`0085` → `0085.pa0085`) e o aluno digita só os 4.
Senha de 6+ passa intacta. A função está repetida — e precisa continuar igual —
em `app/js/auth.js`, `api/admin/_comum.js` e `scripts/criar-turma.mjs`.

O login aceita o número com ou sem DDD: `telefonesCandidatos()` tenta as duas
formas antes de dizer que a senha está errada. Trocar de senha fica no menu
(**Conta → Trocar senha**, rota `#/trocar-senha`), além da troca obrigatória no
primeiro acesso quando `perfis.deve_trocar_senha` está ligado.

## Estrutura

```
index.html            HOME INSTITUCIONAL (a raiz do site). Estática, sem JS
home.css              Os poucos ajustes que a home faz por cima de vendas.css
curso-basico.html     PÁGINA DE VENDAS (serve em /curso-basico)
vendas.css            Estilo das duas páginas acima
vendas.js             Preço e links da venda (lê o Supabase, com fallback)
conteudo.js           O que você preenche: vídeo, prazo, prints, fotos, CNPJ

app/                  ÁREA DO ALUNO
  index.html          SPA do aluno
  admin.html          Painel do admin
  js/                 Código da SPA
    main.js           Roteador e orquestração
    auth.js           Login (número + senha), contexto e plano do aluno
    config.js         Constantes (Supabase, planos, rotas)
    content/trilha.js Conteúdo das 8 etapas (texto editável)
    components/       VideoSlot, MensagemPronta, Checklist, Upgrade
    tools/            Fornecedores, Freteiros, Envio, Calculadora
    pages/            inicio, trilha, etapa, plano, comprasColetivas,
                      mentoria, suporte, certificado...
    lib/              supabase, dados, calculadora, cotacao, format, icons, dom
    styles/           tokens.css, app.css, componentes.css
  admin/              Painel do admin (sb.js, app.js, admin.css)

midia/                Imagens compartilhadas (logo, fotos da fronteira)
                      NAO chamar de public/: a Vercel trata essa pasta como
                      a raiz do site e esconde todo o resto.
api/                  Funções serverless (Vercel)
  cotacao.js          Cotação USD-BRL (cache 1h)
  admin/              criar-aluno, resetar-senha (usam a service role)
supabase/             Migrações SQL (rode 0001..0013 em ordem)
test/                 Testes da calculadora (node --test)
scripts/              criar-aluno.mjs  um aluno pelo terminal (o admin faz pela tela)
                      criar-turma.mjs  a turma inteira de uma vez
                      turma.json       a lista que o criar-turma.mjs lê
```

## Rodar localmente

Precisa de um servidor estático (não abra por file://), na raiz do projeto:

```
python -m http.server 5500
```

Abra http://localhost:5500 (vendas) e http://localhost:5500/app (aluno).
As funções em `api/` NÃO rodam no servidor
estático local (cotação cai no fallback público; criar/resetar aluno só
funcionam publicado no Vercel). Testes: `npm test` (ou `node --test test/calculadora.test.js`).

## Banco de dados (Supabase)

1. No Supabase: SQL Editor → cole e rode `supabase/APLICAR-TUDO.sql`
   (junta as migrações 0001–0013 na ordem; em banco que já existe, rode só os
   arquivos que faltam, de `supabase/migrations/`).
2. Authentication → Providers → ative **Phone** (não precisa de SMS).
3. Crie o usuário admin (Authentication → Users, por e-mail) e promova:
   `update public.perfis set papel='admin' where id=(select id from auth.users where lower(email)='SEU_EMAIL');`

## Publicar no Vercel

- Root Directory na Vercel: **vazio** (a raiz do repositório já é o site).
- Variável de ambiente (Settings → Environment Variables):
  `SUPABASE_SERVICE_ROLE_KEY` = a service role (secret) do projeto Supabase.
  É usada só pelas funções em `api/admin/` (criar/resetar aluno). Nunca vai
  para o navegador.
- A chave pública (publishable) fica em `app/js/config.js` e `app/admin/sb.js` — é
  pública por design; a RLS do banco é quem protege os dados.

## Criar uma turma de uma vez

Para várias contas de uma vez (ex.: quem entra só na calculadora), monte a
lista a partir do modelo e rode, da raiz do projeto:

```
cp scripts/turma.exemplo.json scripts/turma.json    # edite com os alunos reais
$env:SUPABASE_SERVICE_ROLE_KEY = "a service role do Supabase"
node scripts/criar-turma.mjs --teste   # mostra a tabela, não grava nada
node scripts/criar-turma.mjs           # cria de verdade
```

No `turma.json`, `login` é o número que o aluno digita (a conta vira
`+55<login>` e a senha são os 4 últimos dígitos) e `whatsapp` é o número de
verdade, guardado só para você saber de quem é a conta. Rodar duas vezes não
duplica: quem já existe tem senha, nome e escopo atualizados.

> `scripts/turma.json` **não vai para o Git**: tem telefone de gente de
> verdade e, como a senha são os 4 últimos dígitos do próprio número,
> versioná-lo seria versionar as senhas. Ele fica só na sua máquina.

## Nada que não seja site pode ser commitado sem pensar

A Root Directory na Vercel é a raiz do repositório: **todo arquivo versionado
vira URL pública**. O `.vercelignore` tira do deploy o que não é site
(`scripts/`, `supabase/`, `test/`, `README.md`). Pasta nova que não seja site
entra lá antes do primeiro deploy.

## Admin

Acesse `/app/admin.html`, entre com o e-mail/senha de uma conta com `papel='admin'`.
Seções: Alunos (criar conta, mudar o plano, abrir/fechar a plataforma,
liberar/revogar acesso, resetar senha), Vídeos (colar URL), Fornecedores
(marcar **Premium** = só Pro), Freteiros, Nota fiscal, Lojas, Produtos
(importar CSV) e Configurações.
```
CSV de produtos — colunas: loja, nome, marca, sku, nicho, preco_usd, imagem_url, url, em_estoque
```
