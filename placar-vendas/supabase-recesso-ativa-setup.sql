-- META RECESSO ATIVA | Instalação ou atualização no SQL Editor do projeto do placar.
-- Execute o arquivo completo, inclusive se a rodada já estiver no ar.
-- A migração preserva TV, vendas, saldo, sequência e data de início.
begin;

create schema if not exists recesso_private;
revoke all on schema recesso_private from public, anon, authenticated;

-- Uma linha por instalação, compartilhada pelas telas dos dois departamentos.
-- revision muda apenas em ações dos líderes. seq ordena as vendas da rodada.
create table if not exists public.recesso_ativa (
  id integer primary key check (id = 1),
  revision bigint not null default 0,
  campaign bigint not null default 0,
  active boolean not null default false,
  goal_cents bigint not null default 0 check (goal_cents between 0 and 999999999999),
  sold_cents bigint not null default 0 check (sold_cents >= 0),
  seq bigint not null default 0,
  started_at timestamptz,
  check (not active or (goal_cents > 0 and started_at is not null))
);
alter table public.recesso_ativa add column if not exists target_tv text;
-- sold_cents inclui o valor vendido antes da ativação. Nas rodadas antigas,
-- a abertura é zero e o saldo continua exatamente como estava.
alter table public.recesso_ativa add column if not exists opening_sold_cents bigint
  not null default 0 check (opening_sold_cents between 0 and 999999999999);
insert into public.recesso_ativa (id) values (1) on conflict do nothing;

-- Os nomes refletem a equipe no momento da venda. Não há vínculo em cascata
-- com o relatório diário, que pode ser limpo independentemente da corrida.
create table if not exists public.recesso_ativa_vendas (
  campaign bigint not null,
  seq bigint not null,
  sale_id text not null,
  seller_id bigint not null,
  seller_name text not null,
  team_name text not null,
  delta_cents bigint not null,
  sold_cents bigint not null,
  goal_cents bigint not null,
  primary key (campaign, seq),
  unique (campaign, sale_id)
);
create index if not exists recesso_ativa_vendedor on public.recesso_ativa_vendas (campaign, seller_id);

alter table public.recesso_ativa enable row level security;
alter table public.recesso_ativa_vendas enable row level security;
revoke all on public.recesso_ativa, public.recesso_ativa_vendas from public, anon, authenticated;
grant select on public.recesso_ativa to anon, authenticated;
grant select (campaign,seq,seller_name,team_name,delta_cents,sold_cents,goal_cents)
  on public.recesso_ativa_vendas to anon, authenticated;
drop policy if exists leitura_placar on public.recesso_ativa;
create policy leitura_placar on public.recesso_ativa for select to anon, authenticated using (id = 1);
drop policy if exists leitura_rodada on public.recesso_ativa_vendas;
create policy leitura_rodada on public.recesso_ativa_vendas for select to anon, authenticated
  using (campaign = (select r.campaign from public.recesso_ativa r where r.id = 1 and r.active));


-- Desativa a interface antiga com código. Preserva as tabelas e os dados existentes.
drop function if exists public.configurar_recesso_ativa(text,bigint,text,bigint);
drop function if exists recesso_private.configurar(text,bigint,text,bigint);

-- Apenas estes quatro campos podem ser enviados pelo painel. O acumulado, a
-- revisão e o início da rodada são preenchidos pelo próprio banco.
grant update (active,goal_cents,target_tv,opening_sold_cents) on public.recesso_ativa to anon, authenticated;
drop policy if exists alterar_placar on public.recesso_ativa;
create policy alterar_placar on public.recesso_ativa for update to anon, authenticated
  using (id = 1) with check (id = 1);

create or replace function recesso_private.configurar_rodada()
returns trigger language plpgsql security invoker set search_path = ''
as $$
begin
  -- Verifica, com o papel e as políticas do solicitante, se ele pode editar
  -- as configurações do painel, sem escrever nada em placar_settings.
  perform 1 from public.placar_settings where category in ('INSS','CLT')
    order by category limit 1 for no key update;
  if not found then
    raise exception 'Sem permissão para configurar o placar.' using errcode = '42501';
  end if;
  if not new.active and not old.active then
    raise exception 'A rodada já está encerrada.';
  end if;
  if new.active then
    if new.goal_cents is null or new.goal_cents not between 1 and 999999999999 then
      raise exception 'Valor de meta inválido.';
    end if;
    if new.opening_sold_cents is null or new.opening_sold_cents not between 0 and new.goal_cents then
      raise exception 'Confira o total da meta e o saldo que falta.';
    end if;
    if new.target_tv is not null then
      new.target_tv := btrim(new.target_tv);
      if length(new.target_tv) not between 1 and 120 then
        raise exception 'Informe um nome válido para a TV.';
      end if;
    end if;
    if not old.active then
      new.campaign := old.campaign + 1;
      new.sold_cents := new.opening_sold_cents;
      new.seq := 0;
      new.started_at := clock_timestamp();
    elsif new.opening_sold_cents <> old.opening_sold_cents then
      -- Trocar o saldo de abertura mantém todas as vendas e estornos reais.
      -- Não crie uma venda fictícia nem altere a sequência dos anúncios.
      new.sold_cents := old.sold_cents - old.opening_sold_cents + new.opening_sold_cents;
      if new.sold_cents > new.goal_cents then
        raise exception 'O total já foi ultrapassado. Confira o saldo atualizado.';
      end if;
    end if;
  else
    new.goal_cents := old.goal_cents;
    new.opening_sold_cents := old.opening_sold_cents;
    new.target_tv := old.target_tv;
  end if;
  new.revision := old.revision + 1;
  return new;
end;
$$;
revoke all on function recesso_private.configurar_rodada() from public, anon, authenticated;
drop trigger if exists recesso_ativa_configurar on public.recesso_ativa;
create trigger recesso_ativa_configurar before update of active,goal_cents,target_tv,opening_sold_cents on public.recesso_ativa
  for each row execute function recesso_private.configurar_rodada();

-- A inserção no histórico é a confirmação da venda. O bloqueio serializa também
-- ativações simultâneas e evita perder incrementos ou inverter a ordem na TV.
create or replace function recesso_private.registrar_venda()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  r public.recesso_ativa;
  vendedor text;
  equipe text;
  valor bigint;
  credito bigint;
begin
  select * into r from public.recesso_ativa where id = 1 for update;
  if not r.active or new.amount is null or new.amount::text in ('NaN','Infinity','-Infinity') then
    return new;
  end if;
  select s.name, t.name into vendedor, equipe
  from public.sellers s join public.teams t on t.id = s.team_id
  where s.id = new.seller_id and t.category in ('INSS', 'CLT');
  if not found then return new; end if;
  valor := round(new.amount::numeric * 100);
  if valor < 0 then
    -- Um estorno não pode retirar vendas anteriores ao início ou de outra pessoa.
    select coalesce(sum(v.delta_cents), 0) into credito from public.recesso_ativa_vendas v
      where v.campaign = r.campaign and v.seller_id = new.seller_id;
    valor := greatest(valor, -credito);
  end if;
  if valor = 0 then return new; end if;
  insert into public.recesso_ativa_vendas
    (campaign,seq,sale_id,seller_id,seller_name,team_name,delta_cents,sold_cents,goal_cents)
  values (r.campaign,r.seq+1,new.id::text,new.seller_id,
          coalesce(nullif(btrim(vendedor),''),'Vendedor ' || new.seller_id),
          coalesce(nullif(btrim(equipe),''),'Equipe'),valor,r.sold_cents+valor,r.goal_cents)
  on conflict (campaign,sale_id) do nothing;
  if found then
    update public.recesso_ativa set sold_cents = r.sold_cents + valor, seq = r.seq + 1 where id = 1;
  end if;
  return new;
end;
$$;
revoke all on function recesso_private.registrar_venda() from public, anon, authenticated;
drop trigger if exists recesso_ativa_apos_venda on public.sales_history;
create trigger recesso_ativa_apos_venda after insert on public.sales_history
  for each row execute function recesso_private.registrar_venda();

-- Salvar o diário, a semana e o histórico em uma única transação. A função
-- usa as mesmas permissões e políticas de sellers e sales_history do painel.
create or replace function public.registrar_venda_placar(
  p_vendedor bigint, p_diario numeric, p_anterior numeric, p_semanal numeric
) returns boolean language plpgsql security invoker set search_path = ''
as $$
declare
  novo numeric := round(p_diario, 2);
  diferenca numeric := novo - coalesce(p_anterior, 0);
begin
  if novo is null or novo < 0 or novo::text in ('NaN','Infinity','-Infinity') then
    raise exception 'Total do dia inválido.';
  end if;
  if diferenca = 0 then return true; end if;
  update public.sellers set total_sales = novo,
    weekly_sales = greatest(0, coalesce(p_semanal, 0) + diferenca)
  where id = p_vendedor and total_sales is not distinct from p_anterior
    and weekly_sales is not distinct from p_semanal;
  if not found then return false; end if;
  insert into public.sales_history (seller_id, amount, created_at)
    values (p_vendedor, diferenca, clock_timestamp());
  return true;
end;
$$;
revoke all on function public.registrar_venda_placar(bigint,numeric,numeric,numeric) from public, anon, authenticated;
grant execute on function public.registrar_venda_placar(bigint,numeric,numeric,numeric) to anon, authenticated;

-- Só a linha de controle é publicada. Cada TV recupera os eventos faltantes por seq.
do $$
begin
  if exists (select from pg_publication where pubname = 'supabase_realtime')
    and not exists (select from pg_publication_tables where pubname = 'supabase_realtime'
                    and schemaname = 'public' and tablename = 'recesso_ativa') then
    alter publication supabase_realtime add table public.recesso_ativa;
  end if;
end;
$$;
notify pgrst, 'reload schema';
commit;

select active as ativa, target_tv as tv, goal_cents / 100.0 as meta_total,
  opening_sold_cents / 100.0 as vendido_antes, sold_cents / 100.0 as vendido_total,
  greatest(0, goal_cents - sold_cents) / 100.0 as falta, revision as revisao
from public.recesso_ativa where id = 1;
