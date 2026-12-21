-- Endurece permisos: la caja (turnos, atenciones, servicios registrados y cierres
-- del día) solo se escribe desde las Netlify Functions, con service_role, que no
-- pasa por RLS. Desde la app los usuarios autenticados conservan EXACTAMENTE la
-- misma lectura que antes (mismo filtro por barbería), pero ya no pueden
-- insertar, modificar ni borrar esas filas por la API.
--
-- El cliente no escribe en estas tablas (todo pasa por open-shift, pause-shift,
-- close-shift, log-service, close-day y void-attention), así que ninguna pantalla
-- cambia. Los gastos del día (daily_expenses) los carga el dueño desde el panel:
-- siguen permitidos solo para el rol owner de esa barbería.
--
-- Reversión: el bloque comentado al final restaura las políticas anteriores.

BEGIN;

-- service_logs ---------------------------------------------------------------
DROP POLICY IF EXISTS tenant_own_logs ON public.service_logs;
DROP POLICY IF EXISTS service_logs_tenant_read ON public.service_logs;
CREATE POLICY service_logs_tenant_read ON public.service_logs
  FOR SELECT TO authenticated
  USING (tenant_id IN (SELECT profiles.tenant_id FROM public.profiles WHERE profiles.user_id = auth.uid()));

-- appointments ---------------------------------------------------------------
DROP POLICY IF EXISTS tenant_isolation ON public.appointments;
DROP POLICY IF EXISTS appointments_tenant_read ON public.appointments;
CREATE POLICY appointments_tenant_read ON public.appointments
  FOR SELECT TO authenticated
  USING (tenant_id = (SELECT profiles.tenant_id FROM public.profiles WHERE profiles.user_id = auth.uid()));

-- shifts ---------------------------------------------------------------------
DROP POLICY IF EXISTS tenant_isolation ON public.shifts;
DROP POLICY IF EXISTS shifts_tenant_read ON public.shifts;
CREATE POLICY shifts_tenant_read ON public.shifts
  FOR SELECT TO authenticated
  USING (tenant_id = (SELECT profiles.tenant_id FROM public.profiles WHERE profiles.user_id = auth.uid()));

-- daily_summaries ------------------------------------------------------------
DROP POLICY IF EXISTS tenant_own_summaries ON public.daily_summaries;
DROP POLICY IF EXISTS daily_summaries_tenant_read ON public.daily_summaries;
CREATE POLICY daily_summaries_tenant_read ON public.daily_summaries
  FOR SELECT TO authenticated
  USING (tenant_id IN (SELECT profiles.tenant_id FROM public.profiles WHERE profiles.user_id = auth.uid()));

-- daily_expenses: lectura igual que antes; escritura solo el dueño ------------
DROP POLICY IF EXISTS owners_manage_own_expenses ON public.daily_expenses;
DROP POLICY IF EXISTS daily_expenses_tenant_read ON public.daily_expenses;
DROP POLICY IF EXISTS daily_expenses_owner_write ON public.daily_expenses;
CREATE POLICY daily_expenses_tenant_read ON public.daily_expenses
  FOR SELECT TO authenticated
  USING (tenant_id IN (SELECT profiles.tenant_id FROM public.profiles WHERE profiles.user_id = auth.uid()));
CREATE POLICY daily_expenses_owner_write ON public.daily_expenses
  FOR ALL TO authenticated
  USING (tenant_id IN (SELECT profiles.tenant_id FROM public.profiles WHERE profiles.user_id = auth.uid() AND profiles.role = 'owner'))
  WITH CHECK (tenant_id IN (SELECT profiles.tenant_id FROM public.profiles WHERE profiles.user_id = auth.uid() AND profiles.role = 'owner'));

COMMIT;

-- Reversión (restaura exactamente las políticas anteriores):
-- BEGIN;
-- DROP POLICY IF EXISTS service_logs_tenant_read ON public.service_logs;
-- CREATE POLICY tenant_own_logs ON public.service_logs FOR ALL TO authenticated
--   USING (tenant_id IN (SELECT profiles.tenant_id FROM profiles WHERE profiles.user_id = auth.uid()))
--   WITH CHECK (tenant_id IN (SELECT profiles.tenant_id FROM profiles WHERE profiles.user_id = auth.uid()));
-- DROP POLICY IF EXISTS appointments_tenant_read ON public.appointments;
-- CREATE POLICY tenant_isolation ON public.appointments FOR ALL TO public
--   USING (tenant_id = (SELECT profiles.tenant_id FROM profiles WHERE profiles.user_id = auth.uid()));
-- DROP POLICY IF EXISTS shifts_tenant_read ON public.shifts;
-- CREATE POLICY tenant_isolation ON public.shifts FOR ALL TO public
--   USING (tenant_id = (SELECT profiles.tenant_id FROM profiles WHERE profiles.user_id = auth.uid()));
-- DROP POLICY IF EXISTS daily_summaries_tenant_read ON public.daily_summaries;
-- CREATE POLICY tenant_own_summaries ON public.daily_summaries FOR ALL TO authenticated
--   USING (tenant_id IN (SELECT profiles.tenant_id FROM profiles WHERE profiles.user_id = auth.uid()))
--   WITH CHECK (tenant_id IN (SELECT profiles.tenant_id FROM profiles WHERE profiles.user_id = auth.uid()));
-- DROP POLICY IF EXISTS daily_expenses_tenant_read ON public.daily_expenses;
-- DROP POLICY IF EXISTS daily_expenses_owner_write ON public.daily_expenses;
-- CREATE POLICY owners_manage_own_expenses ON public.daily_expenses FOR ALL TO authenticated
--   USING (tenant_id IN (SELECT profiles.tenant_id FROM profiles WHERE profiles.user_id = auth.uid()))
--   WITH CHECK (tenant_id IN (SELECT profiles.tenant_id FROM profiles WHERE profiles.user_id = auth.uid()));
-- COMMIT;
