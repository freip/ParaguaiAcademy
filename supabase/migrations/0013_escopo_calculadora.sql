-- =====================================================================
-- Paraguai Academy — 0013_escopo_calculadora.sql
-- Conta que entra só para usar a calculadora.
--
-- `perfis.escopo` diz até onde a conta vai:
--   'completo'    → a plataforma inteira (o que todo aluno sempre teve);
--   'calculadora' → só a calculadora e as próprias simulações.
--
-- Esconder o menu não basta: quem tem login pode chamar a API direto. As
-- políticas abaixo fecham no banco as tabelas que a calculadora não usa
-- (fornecedores, freteiros, regras de frete, vídeos e checklist das etapas).
--
-- O que continua liberado para esse escopo, porque a calculadora precisa:
--   produtos, lojas, cotacoes, nichos, configuracoes, simulacoes, perfis,
--   acessos e progresso_etapas (o próprio).
--
-- Rode no SQL Editor do Supabase, depois do 0012.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1) A coluna
-- ---------------------------------------------------------------------
alter table public.perfis add column if not exists escopo text not null default 'completo';
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'perfis_escopo_check') then
    alter table public.perfis add constraint perfis_escopo_check
      check (escopo in ('completo', 'calculadora'));
  end if;
end $$;

comment on column public.perfis.escopo is
  'completo = plataforma inteira; calculadora = só a calculadora';

-- ---------------------------------------------------------------------
-- 2) Quem está preso à calculadora?
-- ---------------------------------------------------------------------
-- O admin nunca entra aqui: ele precisa abrir todas as telas para conferir.
-- Visitante sem login também dá false, então as políticas que usam
-- `not so_calculadora()` continuam valendo para o anon como antes.
create or replace function public.so_calculadora()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.perfis
    where id = auth.uid() and escopo = 'calculadora' and papel <> 'admin'
  );
$$;
grant execute on function public.so_calculadora() to anon, authenticated;

-- ---------------------------------------------------------------------
-- 3) Fecha o que não é calculadora
-- ---------------------------------------------------------------------
-- Fornecedores: mantém a regra do premium (0008) e soma o escopo.
drop policy if exists "aluno le fornecedores" on public.fornecedores;
create policy "aluno le fornecedores" on public.fornecedores
  for select to authenticated
  using (ativo and (not premium or public.sou_pro()) and not public.so_calculadora());

-- A vitrine roda com os direitos do dono (security_invoker = false), então
-- não cai na política acima: o filtro precisa estar dentro da view.
-- Mantém a máscara de contato do premium que veio do 0008 e o fecho do 0009.
drop view if exists public.fornecedores_lista;
create view public.fornecedores_lista as
  select
    f.id, f.nome, f.pais, f.cidade, f.nichos, f.descricao,
    f.minimo_valor, f.minimo_moeda, f.verificado, f.destaque,
    f.loja_dos_socios, f.premium, f.atualizado_em,
    (f.premium and not public.sou_pro())             as bloqueado,
    case when f.premium and not public.sou_pro() then null else f.contato_nome end as contato_nome,
    case when f.premium and not public.sou_pro() then null else f.whatsapp     end as whatsapp,
    case when f.premium and not public.sou_pro() then null else f.pagamento    end as pagamento,
    case when f.premium and not public.sou_pro() then null else f.prazo        end as prazo
  from public.fornecedores f
  where f.ativo
    and public.tem_acesso_aluno()     -- sem login/sem acesso, vem vazia (0009)
    and not public.so_calculadora();  -- escopo calculadora não vê nada

-- A máscara do contato só funciona se a view ignorar a RLS da tabela base.
alter view public.fornecedores_lista set (security_invoker = false);

-- View nova nasce com privilégio para `anon`: repete o revoke do 0009.
revoke all on public.fornecedores_lista from anon;
revoke all on public.fornecedores_lista from public;
grant select on public.fornecedores_lista to authenticated;

-- Freteiros e as regras de frete: a calculadora não lê mais nenhum dos dois
-- (o aluno digita o percentual ou o valor por unidade na mão).
do $$
declare t text;
begin
  foreach t in array array['freteiros','regras_freteiro'] loop
    execute format('drop policy if exists "aluno le" on public.%I', t);
    execute format('create policy "aluno le" on public.%I for select to authenticated using (not public.so_calculadora())', t);
  end loop;
end $$;

-- Aulas e checklist da trilha.
do $$
declare t text;
begin
  foreach t in array array['videos','etapa_checklist'] loop
    execute format('drop policy if exists "todos leem" on public.%I', t);
    execute format('create policy "todos leem" on public.%I for select to anon, authenticated using (not public.so_calculadora())', t);
  end loop;
end $$;

-- =====================================================================
-- Para prender (ou soltar) uma conta, use Admin → Alunos → Acesso. No SQL:
--   update public.perfis set escopo = 'calculadora' where id = 'UUID';
--   update public.perfis set escopo = 'completo'    where id = 'UUID';
-- =====================================================================
