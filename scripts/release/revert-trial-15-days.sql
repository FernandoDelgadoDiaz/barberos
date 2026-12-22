-- Reversión de 20261222110000_trial_15_days_new_tenants.sql. Solo cambia el valor
-- por defecto: las barberías creadas mientras rigió 15 conservan su fecha.
ALTER TABLE public.tenants ALTER COLUMN trial_days SET DEFAULT 14;
