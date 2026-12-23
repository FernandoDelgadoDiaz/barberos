-- Completa void-attention-schema.sql con lo que usan los cierres, como está en
-- producción: columnas, tipos numeric(10,2), permisos por defecto de Supabase y RLS.
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO anon, authenticated, service_role;
GRANT ALL ON ALL TABLES IN SCHEMA public TO anon, authenticated, service_role;
GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;
CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.uid', true), '')::uuid $$;

ALTER TABLE public.tenants
  ADD COLUMN is_active boolean DEFAULT true,
  ADD COLUMN opening_time time DEFAULT '09:00',
  ADD COLUMN closing_time time DEFAULT '21:00';
ALTER TABLE public.profiles ADD COLUMN is_active boolean DEFAULT true;
ALTER TABLE public.shifts
  ADD COLUMN paused_at timestamptz,
  ADD CONSTRAINT shifts_status_check CHECK (status IN ('open', 'paused', 'closed')),
  ALTER COLUMN total_revenue TYPE numeric(10,2), ALTER COLUMN barber_earnings TYPE numeric(10,2), ALTER COLUMN owner_earnings TYPE numeric(10,2);
ALTER TABLE public.appointments
  ALTER COLUMN total_price TYPE numeric(10,2), ALTER COLUMN total_barber_earning TYPE numeric(10,2), ALTER COLUMN total_owner_earning TYPE numeric(10,2);
ALTER TABLE public.service_logs
  ALTER COLUMN price_charged TYPE numeric(10,2), ALTER COLUMN barber_earning TYPE numeric(10,2), ALTER COLUMN owner_earning TYPE numeric(10,2);
ALTER TABLE public.daily_summaries
  ALTER COLUMN total_revenue TYPE numeric(10,2), ALTER COLUMN barber_earnings TYPE numeric(10,2), ALTER COLUMN owner_earnings TYPE numeric(10,2);
CREATE TABLE public.services_catalog (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid REFERENCES public.tenants(id),
  name text NOT NULL, base_price numeric(10,2) NOT NULL, category text NOT NULL DEFAULT 'servicio', is_active boolean DEFAULT true
);
CREATE INDEX idx_shifts_tenant_barber ON public.shifts (tenant_id, barber_id);
CREATE INDEX idx_service_logs_tenant_started ON public.service_logs (tenant_id, started_at);
ALTER TABLE public.tenants ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenants_select_member ON public.tenants FOR SELECT TO authenticated
  USING (id IN (SELECT tenant_id FROM public.profiles WHERE user_id = auth.uid()));
CREATE POLICY owner_update_own_tenant ON public.tenants FOR UPDATE TO authenticated
  USING (id IN (SELECT tenant_id FROM public.profiles WHERE user_id = auth.uid() AND role = 'owner'))
  WITH CHECK (id IN (SELECT tenant_id FROM public.profiles WHERE user_id = auth.uid() AND role = 'owner'));
