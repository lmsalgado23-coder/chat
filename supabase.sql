-- =====================================================================
-- Chat efímero — correr UNA vez en el SQL Editor del proyecto lmsalgado
-- =====================================================================
--
-- Cómo está pensado:
--
-- * No hay login. Cada sala se abre con un CÓDIGO que se inventan los dos
--   (tipo contraseña). El navegador lo convierte en un hash SHA-256 y solo
--   ese hash viaja y se guarda; el código en sí nunca llega a la base.
--
-- * Las tablas NO se leen directo desde la página: tienen RLS activado y
--   ninguna política, así que la llave pública (anon) no ve nada. Todo pasa
--   por funciones `security definer` que exigen el hash de la sala. Quien no
--   sepa el código no puede leer ni escribir en esa sala.
--
-- * El tiempo real NO usa la base: va por Realtime Broadcast, un canal por
--   sala. Por ahí solo pasan avisos ("hay mensaje nuevo", "la foto ya se
--   vio"); la foto en sí nunca pasa por el canal.
--
-- * Fotos de una sola vista: la imagen vive en `chat_fotos`, separada del
--   mensaje. `ver_foto()` la BORRA y la devuelve en la misma instrucción
--   (delete ... returning), y borra también el mensaje. Si dos pestañas
--   piden la misma foto a la vez, solo una la recibe: la otra recibe null.
--   Después de eso no queda ni la foto, ni el mensaje, ni rastro en el chat.
--   El que la envió tampoco puede abrirla (solo "el otro").
--
-- * Fotos que nadie abre se borran solas a los 7 días (cada vez que alguien
--   entra a cualquier sala se hace la limpieza; no hace falta cron).
-- =====================================================================

create extension if not exists pgcrypto;

create table if not exists public.chat_mensajes (
  id          uuid primary key default gen_random_uuid(),
  sala        text not null check (length(sala) = 64),      -- sha256 hex
  autor       text not null check (length(autor) between 8 and 64),
  nombre      text not null check (length(nombre) between 1 and 40),
  tipo        text not null default 'texto' check (tipo in ('texto','foto')),
  texto       text check (texto is null or length(texto) <= 4000),
  creado      timestamptz not null default now()
);
create index if not exists chat_mensajes_sala_creado on public.chat_mensajes (sala, creado desc);

create table if not exists public.chat_fotos (
  mensaje     uuid primary key references public.chat_mensajes(id) on delete cascade,
  sala        text not null,
  autor       text not null,
  datos       text not null check (length(datos) <= 3000000), -- data URL jpeg, ~2 MB máx
  creado      timestamptz not null default now()
);

alter table public.chat_mensajes enable row level security;
alter table public.chat_fotos    enable row level security;
-- Sin políticas a propósito: nadie lee las tablas directo.
revoke all on public.chat_mensajes from anon, authenticated;
revoke all on public.chat_fotos    from anon, authenticated;


-- Leer el historial de una sala (los últimos 200).
create or replace function public.chat_leer(p_sala text)
returns setof public.chat_mensajes
language plpgsql security definer set search_path = public
as $$
begin
  -- limpieza barata de fotos que nadie abrió
  delete from chat_mensajes m
   where m.tipo = 'foto' and m.creado < now() - interval '7 days';

  return query
    select * from (
      select * from chat_mensajes where sala = p_sala
       order by creado desc limit 200
    ) t order by creado;
end $$;


create or replace function public.chat_enviar(
  p_sala text, p_autor text, p_nombre text, p_texto text)
returns public.chat_mensajes
language plpgsql security definer set search_path = public
as $$
declare r chat_mensajes;
begin
  if coalesce(btrim(p_texto), '') = '' then
    raise exception 'Mensaje vacío';
  end if;
  insert into chat_mensajes (sala, autor, nombre, tipo, texto)
  values (p_sala, p_autor, btrim(p_nombre), 'texto', p_texto)
  returning * into r;
  return r;
end $$;


create or replace function public.chat_enviar_foto(
  p_sala text, p_autor text, p_nombre text, p_datos text)
returns public.chat_mensajes
language plpgsql security definer set search_path = public
as $$
declare r chat_mensajes;
begin
  if p_datos not like 'data:image/%' then
    raise exception 'No es una imagen';
  end if;
  insert into chat_mensajes (sala, autor, nombre, tipo)
  values (p_sala, p_autor, btrim(p_nombre), 'foto')
  returning * into r;
  insert into chat_fotos (mensaje, sala, autor, datos)
  values (r.id, p_sala, p_autor, p_datos);
  return r;
end $$;


-- Ver una foto: se entrega UNA vez y desaparece de la base en el acto.
create or replace function public.chat_ver_foto(
  p_sala text, p_mensaje uuid, p_autor text)
returns text
language plpgsql security definer set search_path = public
as $$
declare v_datos text;
begin
  delete from chat_fotos
   where mensaje = p_mensaje and sala = p_sala and autor <> p_autor
  returning datos into v_datos;

  if v_datos is null then
    return null;            -- ya se vio, no existe, o eres quien la mandó
  end if;

  delete from chat_mensajes where id = p_mensaje;
  return v_datos;
end $$;


-- Vaciar la sala completa (botón "Borrar chat").
create or replace function public.chat_vaciar(p_sala text)
returns void
language sql security definer set search_path = public
as $$ delete from chat_mensajes where sala = p_sala; $$;


revoke all on function public.chat_leer(text)                        from public;
revoke all on function public.chat_enviar(text,text,text,text)       from public;
revoke all on function public.chat_enviar_foto(text,text,text,text)  from public;
revoke all on function public.chat_ver_foto(text,uuid,text)          from public;
revoke all on function public.chat_vaciar(text)                      from public;
grant execute on function public.chat_leer(text)                       to anon, authenticated;
grant execute on function public.chat_enviar(text,text,text,text)      to anon, authenticated;
grant execute on function public.chat_enviar_foto(text,text,text,text) to anon, authenticated;
grant execute on function public.chat_ver_foto(text,uuid,text)         to anon, authenticated;
grant execute on function public.chat_vaciar(text)                     to anon, authenticated;
