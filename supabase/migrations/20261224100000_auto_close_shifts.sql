-- Cierre automático de turnos olvidados, configurable por barbería.
-- Requiere 20261224090000_shift_close_core.sql.
--
-- Queda APAGADO para todas las barberías (auto_close_enabled = false) y esta
-- migración no programa nada: el programador se activa aparte, con autorización
-- (scripts/release/auto-close-scheduler-on.sql).
--
--   * auto_close_evaluate(): decide UN turno y explica por qué. Solo lee.
--   * auto_close_preview(): simulación. Solo lee; usa la misma decisión.
--   * auto_close_run(): la tarea programada. Bloquea cada turno, vuelve a decidir y
--     cierra con close_shift(), la misma función del cierre manual.
--
-- Reversión: scripts/release/revert-auto-close.sql.

ALTER TABLE public.tenants
  ADD COLUMN auto_close_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN auto_close_time time NOT NULL DEFAULT '02:00',
  ADD COLUMN auto_close_idle_minutes integer NOT NULL DEFAULT 90
    CONSTRAINT tenants_auto_close_idle_check CHECK (auto_close_idle_minutes BETWEEN 30 AND 480),
  ADD COLUMN timezone text NOT NULL DEFAULT 'America/Argentina/Buenos_Aires';

COMMENT ON COLUMN public.tenants.auto_close_time IS 'Hora local desde la que se intenta cerrar un turno olvidado.';

-- Registro de cada cierre automático y de cada turno que no se pudo cerrar.
CREATE TABLE public.shift_close_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  shift_id uuid NOT NULL REFERENCES public.shifts(id) ON DELETE CASCADE,
  barber_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('auto_closed', 'attention_needed')),
  reason text NOT NULL,
  issues text[] NOT NULL DEFAULT '{}',
  shift_started_at timestamptz NOT NULL,
  due_at timestamptz,
  last_activity_at timestamptz,
  total_services integer,
  total_revenue numeric(10,2),
  barber_earnings numeric(10,2),
  owner_earnings numeric(10,2),
  created_at timestamptz NOT NULL DEFAULT now(),
  -- Una tarea repetida no duplica avisos ni cierres.
  UNIQUE (shift_id, kind, reason)
);
CREATE INDEX idx_shift_close_events_tenant ON public.shift_close_events (tenant_id, created_at DESC);

ALTER TABLE public.shift_close_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.shift_close_events FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.shift_close_events TO authenticated;
CREATE POLICY shift_close_events_owner_read ON public.shift_close_events
  FOR SELECT TO authenticated USING (EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.user_id = (SELECT auth.uid()) AND p.role = 'owner' AND p.tenant_id = shift_close_events.tenant_id));

CREATE FUNCTION public.auto_close_evaluate(
  p_shift_id uuid,
  p_now timestamptz DEFAULT now(),
  -- Solo para simular una configuración que todavía no se guardó.
  p_assume_enabled boolean DEFAULT false,
  p_close_time time DEFAULT NULL,
  p_idle_minutes integer DEFAULT NULL
) RETURNS TABLE (
  decision text,           -- close | wait | blocked | skip
  reason text,
  due_at timestamptz,
  last_activity_at timestamptz,
  earliest_close_at timestamptz,
  total_services integer,
  total_revenue numeric,
  barber_earnings numeric,
  owner_earnings numeric,
  issues text[]
)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
#variable_conflict use_column
DECLARE
  v_shift shifts%ROWTYPE;
  v_tenant tenants%ROWTYPE;
  v_sum record;
  v_time time;
  v_idle interval;
  v_local timestamp;
BEGIN
  SELECT * INTO v_shift FROM shifts WHERE id = p_shift_id;
  IF NOT FOUND THEN RETURN; END IF;
  SELECT * INTO v_tenant FROM tenants WHERE id = v_shift.tenant_id;
  v_time := coalesce(p_close_time, v_tenant.auto_close_time);
  v_idle := make_interval(mins => coalesce(p_idle_minutes, v_tenant.auto_close_idle_minutes));

  SELECT * INTO v_sum FROM shift_settlement(p_shift_id, p_now);
  total_services := v_sum.total_services;
  total_revenue := v_sum.total_revenue;
  barber_earnings := v_sum.barber_earnings;
  owner_earnings := v_sum.owner_earnings;
  issues := v_sum.issues;
  SELECT greatest(v_shift.started_at, v_shift.paused_at, v_shift.last_activity_at,
                  (SELECT max(a.created_at) FROM appointments a WHERE a.shift_id = p_shift_id),
                  (SELECT max(l.created_at) FROM service_logs l WHERE l.shift_id = p_shift_id))
    INTO last_activity_at;

  IF v_shift.status = 'closed' THEN
    decision := 'skip'; reason := 'already_closed'; RETURN NEXT; RETURN;
  END IF;
  IF NOT coalesce(v_tenant.is_active, false) THEN
    decision := 'skip'; reason := 'tenant_inactive'; RETURN NEXT; RETURN;
  END IF;
  IF NOT (v_tenant.auto_close_enabled OR p_assume_enabled) THEN
    decision := 'skip'; reason := 'disabled'; RETURN NEXT; RETURN;
  END IF;

  -- Primera vez que el reloj del local marca la hora de cierre DESPUÉS de abrir el
  -- turno. Un turno abierto pasada esa hora vence recién al día siguiente.
  BEGIN
    v_local := v_shift.started_at AT TIME ZONE v_tenant.timezone;
    due_at := (v_local::date + CASE WHEN v_local::time < v_time THEN 0 ELSE 1 END + v_time) AT TIME ZONE v_tenant.timezone;
  EXCEPTION WHEN invalid_parameter_value THEN
    decision := 'blocked'; reason := 'invalid_timezone'; RETURN NEXT; RETURN;
  END;
  earliest_close_at := greatest(due_at, last_activity_at + v_idle);

  IF p_now < due_at THEN
    decision := 'wait'; reason := 'not_due';
  -- La hora de cierre tiene que caer con el local cerrado (contempla horarios nocturnos).
  -- Sin horario cargado no se puede saber: tampoco se cierra.
  ELSIF v_tenant.opening_time IS NULL OR v_tenant.closing_time IS NULL
     OR v_tenant.opening_time = v_tenant.closing_time
     OR (v_tenant.opening_time < v_tenant.closing_time AND v_time >= v_tenant.opening_time AND v_time < v_tenant.closing_time)
     OR (v_tenant.opening_time > v_tenant.closing_time AND (v_time >= v_tenant.opening_time OR v_time < v_tenant.closing_time)) THEN
    decision := 'blocked'; reason := 'invalid_schedule';
  ELSIF v_sum.charge_in_progress THEN
    decision := 'wait'; reason := 'charge_in_progress';
  ELSIF p_now < earliest_close_at THEN
    decision := 'wait'; reason := 'recent_activity';
  ELSIF cardinality(v_sum.issues) > 0 THEN
    decision := 'blocked'; reason := 'economic_inconsistency';
  ELSE
    decision := 'close'; reason := 'forgotten_shift';
  END IF;
  RETURN NEXT;
END;
$$;

-- Simulación. STABLE: PostgreSQL rechaza cualquier escritura desde acá.
CREATE FUNCTION public.auto_close_preview(
  p_tenant_id uuid DEFAULT NULL,
  p_now timestamptz DEFAULT now(),
  p_assume_enabled boolean DEFAULT false,
  p_close_time time DEFAULT NULL,
  p_idle_minutes integer DEFAULT NULL
) RETURNS TABLE (
  tenant_name text, barber_name text, shift_id uuid, shift_status text, started_at timestamptz,
  decision text, reason text, due_at timestamptz, last_activity_at timestamptz, earliest_close_at timestamptz,
  total_services integer, total_revenue numeric, barber_earnings numeric, owner_earnings numeric, issues text[]
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT t.name, p.display_name, s.id, s.status, s.started_at, e.*
  FROM shifts s
  JOIN tenants t ON t.id = s.tenant_id
  LEFT JOIN profiles p ON p.id = s.barber_id
  CROSS JOIN LATERAL auto_close_evaluate(s.id, p_now, p_assume_enabled, p_close_time, p_idle_minutes) e
  WHERE s.status <> 'closed' AND (p_tenant_id IS NULL OR s.tenant_id = p_tenant_id)
  ORDER BY t.name, s.started_at;
$$;

CREATE FUNCTION public.auto_close_run(p_now timestamptz DEFAULT now())
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_id uuid;
  v_shift shifts%ROWTYPE;
  v_eval record;
  v_kind text;
  v_closed integer := 0;
  v_waiting integer := 0;
  v_blocked integer := 0;
  v_failed integer := 0;
BEGIN
  -- Dos ejecuciones a la vez: la segunda no hace nada.
  IF NOT pg_try_advisory_xact_lock(hashtextextended('barberos:auto_close_run', 0)) THEN
    RETURN jsonb_build_object('skipped', 'already_running');
  END IF;

  FOR v_id IN
    SELECT s.id FROM shifts s JOIN tenants t ON t.id = s.tenant_id
    WHERE s.status <> 'closed' AND t.auto_close_enabled AND t.is_active
    ORDER BY s.id
  LOOP
    -- Cada turno por separado: un error en uno no frena a los demás.
    BEGIN
      v_kind := NULL;
      -- Si alguien está usando el turno (venta, pausa, cierre, anulación), se deja
      -- para la próxima ejecución en vez de esperar.
      SELECT * INTO v_shift FROM shifts WHERE id = v_id AND status <> 'closed' FOR UPDATE SKIP LOCKED;
      IF NOT FOUND THEN
        v_waiting := v_waiting + 1;
        CONTINUE;
      END IF;

      -- La decisión se toma con el turno ya bloqueado, inmediatamente antes de cerrar.
      SELECT * INTO v_eval FROM auto_close_evaluate(v_id, p_now);
      IF v_eval.decision = 'close' THEN
        IF close_shift(v_id, v_shift.tenant_id, v_shift.barber_id, 'auto', p_now)->>'result' <> 'closed' THEN
          v_waiting := v_waiting + 1;
          CONTINUE;
        END IF;
        v_kind := 'auto_closed';
        v_closed := v_closed + 1;
      ELSIF v_eval.decision = 'blocked' THEN
        v_kind := 'attention_needed';
        v_blocked := v_blocked + 1;
      ELSE
        v_waiting := v_waiting + 1;
      END IF;

      IF v_kind IS NOT NULL THEN
        INSERT INTO shift_close_events AS e
          (tenant_id, shift_id, barber_id, kind, reason, issues, shift_started_at, due_at, last_activity_at,
           total_services, total_revenue, barber_earnings, owner_earnings)
        VALUES (v_shift.tenant_id, v_id, v_shift.barber_id, v_kind, v_eval.reason, v_eval.issues, v_shift.started_at,
                v_eval.due_at, v_eval.last_activity_at, v_eval.total_services, v_eval.total_revenue,
                v_eval.barber_earnings, v_eval.owner_earnings)
        ON CONFLICT (shift_id, kind, reason) DO UPDATE SET
          issues = EXCLUDED.issues, total_services = EXCLUDED.total_services, total_revenue = EXCLUDED.total_revenue,
          barber_earnings = EXCLUDED.barber_earnings, owner_earnings = EXCLUDED.owner_earnings
        WHERE e.issues IS DISTINCT FROM EXCLUDED.issues;
      END IF;
    EXCEPTION WHEN OTHERS THEN
      -- El bloque deshizo todo lo de este turno: sigue abierto y se reintenta.
      v_failed := v_failed + 1;
      IF v_kind = 'auto_closed' THEN v_closed := v_closed - 1; END IF;
      IF v_kind = 'attention_needed' THEN v_blocked := v_blocked - 1; END IF;
      RAISE WARNING 'auto_close_run: turno % sin cerrar: % (%)', v_id, SQLERRM, SQLSTATE;
      BEGIN
        INSERT INTO shift_close_events (tenant_id, shift_id, barber_id, kind, reason, issues, shift_started_at)
        VALUES (v_shift.tenant_id, v_id, v_shift.barber_id, 'attention_needed', 'internal_error', ARRAY[SQLSTATE], v_shift.started_at)
        ON CONFLICT (shift_id, kind, reason) DO NOTHING;
      EXCEPTION WHEN OTHERS THEN
        RAISE WARNING 'auto_close_run: no se pudo avisar del turno %: %', v_id, SQLERRM;
      END;
    END;
  END LOOP;

  RETURN jsonb_build_object('closed', v_closed, 'waiting', v_waiting, 'blocked', v_blocked, 'failed', v_failed);
END;
$$;

-- Ninguna es accesible por la API: las corre el programador dentro de la base.
REVOKE ALL ON FUNCTION public.auto_close_evaluate(uuid, timestamptz, boolean, time, integer) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.auto_close_preview(uuid, timestamptz, boolean, time, integer) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.auto_close_run(timestamptz) FROM PUBLIC, anon, authenticated, service_role;
