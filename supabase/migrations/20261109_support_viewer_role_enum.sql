-- Rol "pantalla" (viewer): cuenta de solo lectura para la TV del modo pantalla.
-- Va en su propio archivo: Postgres no deja usar un valor nuevo de un enum en la misma
-- transaccion en que se agrega. Despues aplicar 20261109_support_viewer_role.sql.
ALTER TYPE public.support_member_role ADD VALUE IF NOT EXISTS 'viewer';
