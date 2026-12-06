-- Minimal copy of the production tables void_attention() touches (same column
-- names and types), so its migration can be tested against a real Postgres.
-- Used by scripts/test-void-attention-sql.mjs. Never applied to production.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN; END IF;
END $$;

CREATE SCHEMA IF NOT EXISTS auth;
CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT NULL::uuid $$;

CREATE TABLE public.tenants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  commission_rules jsonb NOT NULL
);
CREATE TABLE public.profiles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid REFERENCES public.tenants(id),
  user_id uuid,
  role text NOT NULL,
  display_name text NOT NULL,
  works_as_barber boolean NOT NULL DEFAULT false,
  earning_mode text NOT NULL DEFAULT 'tenant_rules'
);
CREATE TABLE public.shifts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id),
  barber_id uuid NOT NULL REFERENCES public.profiles(id),
  started_at timestamptz NOT NULL DEFAULT now(),
  closed_at timestamptz,
  status text NOT NULL DEFAULT 'open',
  total_services integer NOT NULL DEFAULT 0,
  total_revenue numeric NOT NULL DEFAULT 0,
  barber_earnings numeric NOT NULL DEFAULT 0,
  owner_earnings numeric NOT NULL DEFAULT 0,
  created_at timestamptz DEFAULT now()
);
CREATE TABLE public.appointments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id),
  barber_id uuid NOT NULL REFERENCES public.profiles(id),
  shift_id uuid NOT NULL REFERENCES public.shifts(id),
  attention_number integer NOT NULL,
  total_price numeric NOT NULL DEFAULT 0,
  total_barber_earning numeric NOT NULL DEFAULT 0,
  total_owner_earning numeric NOT NULL DEFAULT 0,
  started_at timestamptz DEFAULT now(),
  status text NOT NULL DEFAULT 'completed',
  created_at timestamptz DEFAULT now(),
  ended_at timestamptz
);
CREATE TABLE public.service_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid,
  barber_id uuid REFERENCES public.profiles(id),
  service_id uuid,
  price_charged numeric NOT NULL,
  barber_earning numeric NOT NULL,
  owner_earning numeric NOT NULL,
  service_number_today integer NOT NULL,
  started_at timestamptz NOT NULL,
  ended_at timestamptz,
  status text DEFAULT 'completed',
  created_at timestamptz DEFAULT now(),
  shift_id uuid REFERENCES public.shifts(id),
  appointment_id uuid REFERENCES public.appointments(id),
  payment_method text NOT NULL DEFAULT 'efectivo',
  tip_amount numeric DEFAULT 0,
  tip_payment_method text DEFAULT 'efectivo',
  others_amount numeric DEFAULT 0,
  others_payment_method text DEFAULT 'efectivo'
);
CREATE TABLE public.product_sales (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  appointment_id uuid REFERENCES public.appointments(id) ON DELETE CASCADE,
  barber_id uuid,
  product_id uuid,
  product_name text NOT NULL,
  unit_price numeric NOT NULL,
  quantity integer NOT NULL DEFAULT 1,
  line_total numeric NOT NULL,
  payment_method text NOT NULL DEFAULT 'efectivo',
  sold_at timestamptz NOT NULL,
  created_at timestamptz DEFAULT now()
);
CREATE TABLE public.daily_summaries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid,
  barber_id uuid,
  summary_date date NOT NULL,
  total_services integer DEFAULT 0,
  total_revenue numeric DEFAULT 0,
  barber_earnings numeric DEFAULT 0,
  owner_earnings numeric DEFAULT 0,
  UNIQUE (tenant_id, barber_id, summary_date)
);

-- As in Supabase: API roles can see the schema (EXECUTE is decided per function).
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
