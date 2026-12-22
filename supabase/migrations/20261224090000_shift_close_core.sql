-- Cierre de turno y cierre del día con una única lógica económica (P-11).
--
-- Problema: el cierre del día pasa las líneas de 'completed' a 'closed' y el
-- cierre de turno sumaba solo 'completed'. En ese orden el turno quedaba en cero.
-- Repetir el cierre del día también reemplazaba el resumen por ceros.
--
-- Qué hace:
--   * shift_settlement(): el ÚNICO lugar que suma un turno. Solo suma líneas ya
--     guardadas; no calcula comisiones. La usan el cierre manual, el automático
--     y la simulación.
--   * close_shift(): cierra un turno de forma atómica e idempotente. Un turno ya
--     cerrado se devuelve tal como está, sin volver a escribirlo.
--   * close_day(): recalcula el día con todas las líneas válidas. Un cierre
--     repetido nunca reemplaza importes por ceros.
--   * guard_shift_open(): una venta no puede entrar en un turno cerrado, aunque el
--     cierre ocurra mientras se está cobrando.
--
-- No modifica turnos, líneas ni resúmenes existentes: close_source y
-- last_activity_at quedan en NULL en todo el historial.
-- Es compatible con el servidor anterior: puede aplicarse antes de publicarlo.
-- Reversión: scripts/release/revert-shift-close-core.sql (después de volver al
-- servidor anterior).

ALTER TABLE public.shifts
  ADD COLUMN close_source text CONSTRAINT shifts_close_source_check CHECK (close_source IN ('manual', 'auto')),
  ADD COLUMN last_activity_at timestamptz;

COMMENT ON COLUMN public.shifts.close_source IS 'Cómo se cerró: manual (la persona) o auto (cierre automático). NULL en turnos anteriores a esta columna.';
COMMENT ON COLUMN public.shifts.last_activity_at IS 'Última pausa o reanudación. Las ventas cuentan por su propia fecha.';

-- El cierre lee por turno y por atención; sin estos índices recorre tablas enteras.
CREATE INDEX idx_service_logs_shift ON public.service_logs (shift_id);
CREATE INDEX idx_appointments_shift ON public.appointments (shift_id);
CREATE INDEX idx_product_sales_appointment ON public.product_sales (appointment_id);

CREATE FUNCTION public.shift_settlement(p_shift_id uuid, p_now timestamptz DEFAULT now())
RETURNS TABLE (
  total_services integer,
  total_revenue numeric,
  barber_earnings numeric,
  owner_earnings numeric,
  charge_in_progress boolean,
  issues text[]
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  WITH s AS (
    SELECT id, tenant_id, barber_id FROM shifts WHERE id = p_shift_id
  ), lines AS (
    SELECT l.*, coalesce(l.status IN ('completed', 'closed'), false) AS valid
    FROM service_logs l WHERE l.shift_id = p_shift_id
  ), totals AS (
    -- La venta de productos sin servicio viaja en una línea con price_charged 0:
    -- suma plata pero no cuenta como servicio.
    SELECT count(*) FILTER (WHERE price_charged > 0)::integer AS services,
           coalesce(sum(price_charged), 0) AS revenue,
           coalesce(sum(barber_earning), 0) AS barber,
           coalesce(sum(owner_earning), 0) AS owner
    FROM lines WHERE valid
  ), attention AS (
    SELECT a.created_at,
           coalesce(l.price, 0) = a.total_price
             AND coalesce(l.barber, 0) = a.total_barber_earning
             AND coalesce(l.owner, 0) = a.total_owner_earning
             AND l.n IS NOT NULL AS lines_ok,
           p.total IS NULL OR p.total = coalesce(l.others, 0) AS products_ok,
           -- log-service guarda el detalle de productos al final.
           coalesce(l.others, 0) > 0 AND p.total IS NULL AS products_pending,
           a.tenant_id = s.tenant_id AND a.barber_id = s.barber_id AS owner_ok
    FROM s
    JOIN appointments a ON a.shift_id = s.id
    LEFT JOIN LATERAL (
      SELECT count(*) AS n, sum(x.price_charged) AS price, sum(x.barber_earning) AS barber,
             sum(x.owner_earning) AS owner, sum(x.others_amount) AS others
      FROM lines x WHERE x.appointment_id = a.id AND x.valid HAVING count(*) > 0
    ) l ON true
    LEFT JOIN LATERAL (
      SELECT sum(ps.line_total) AS total FROM product_sales ps WHERE ps.appointment_id = a.id
    ) p ON true
  ), checks AS (
    SELECT
      -- Un cobro tarda menos de un segundo; dos minutos cubren el límite del servidor.
      EXISTS (SELECT 1 FROM attention
              WHERE created_at > p_now - interval '2 minutes'
                AND NOT (lines_ok AND products_ok AND NOT products_pending)) AS busy,
      EXISTS (SELECT 1 FROM attention
              WHERE created_at <= p_now - interval '2 minutes' AND NOT lines_ok) AS attention_mismatch,
      EXISTS (SELECT 1 FROM attention
              WHERE created_at <= p_now - interval '2 minutes' AND NOT products_ok) AS products_mismatch,
      EXISTS (SELECT 1 FROM lines
              WHERE valid AND (price_charged + coalesce(tip_amount, 0) + coalesce(others_amount, 0)
                               <> barber_earning + owner_earning)) AS split_mismatch,
      EXISTS (SELECT 1 FROM lines, s
              WHERE lines.tenant_id IS DISTINCT FROM s.tenant_id
                 OR lines.barber_id IS DISTINCT FROM s.barber_id)
        OR EXISTS (SELECT 1 FROM attention WHERE NOT owner_ok) AS foreign_rows,
      EXISTS (SELECT 1 FROM lines l LEFT JOIN appointments a ON a.id = l.appointment_id
              WHERE a.id IS NULL OR a.shift_id <> p_shift_id) AS orphan_lines,
      EXISTS (SELECT 1 FROM lines WHERE NOT valid) AS unknown_status
  )
  SELECT t.services, t.revenue, t.barber, t.owner, c.busy,
         array_remove(ARRAY[
           CASE WHEN c.attention_mismatch THEN 'attention_mismatch' END,
           CASE WHEN c.products_mismatch THEN 'products_mismatch' END,
           CASE WHEN c.split_mismatch THEN 'split_mismatch' END,
           CASE WHEN c.foreign_rows THEN 'foreign_rows' END,
           CASE WHEN c.orphan_lines THEN 'orphan_lines' END,
           CASE WHEN c.unknown_status THEN 'unknown_status' END
         ], NULL)
  FROM s CROSS JOIN totals t CROSS JOIN checks c;
$$;

CREATE FUNCTION public.close_shift(
  p_shift_id uuid,
  p_tenant_id uuid,
  p_barber_id uuid,
  p_source text DEFAULT 'manual',
  p_now timestamptz DEFAULT now()
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_shift shifts%ROWTYPE;
  v_sum record;
BEGIN
  -- El bloqueo de la fila ordena cierres, ventas (guard_shift_open), anulaciones
  -- (void_attention) y pausas del mismo turno.
  SELECT * INTO v_shift FROM shifts
  WHERE id = p_shift_id AND tenant_id = p_tenant_id AND barber_id = p_barber_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('result', 'not_found');
  END IF;
  IF v_shift.status = 'closed' THEN
    RETURN jsonb_build_object('result', 'already_closed', 'shift', to_jsonb(v_shift));
  END IF;

  SELECT * INTO v_sum FROM shift_settlement(p_shift_id, p_now);
  IF v_sum.charge_in_progress THEN
    RETURN jsonb_build_object('result', 'charge_in_progress');
  END IF;

  UPDATE shifts SET
    status = 'closed',
    closed_at = p_now,
    close_source = p_source,
    total_services = v_sum.total_services,
    total_revenue = v_sum.total_revenue,
    barber_earnings = v_sum.barber_earnings,
    owner_earnings = v_sum.owner_earnings
  WHERE id = p_shift_id
  RETURNING * INTO v_shift;

  RETURN jsonb_build_object('result', 'closed', 'shift', to_jsonb(v_shift), 'issues', to_jsonb(v_sum.issues));
END;
$$;

CREATE FUNCTION public.close_day(p_tenant_id uuid, p_barber_id uuid, p_date date)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  -- La misma zona que usan los paneles y void_attention para el día calendario.
  v_from timestamptz := p_date::timestamp AT TIME ZONE 'America/Argentina/Buenos_Aires';
  v_to timestamptz := (p_date + 1)::timestamp AT TIME ZONE 'America/Argentina/Buenos_Aires';
  v_summary daily_summaries%ROWTYPE;
  v_shift_id uuid;
  v_lines integer;
  v_services integer;
  v_revenue numeric;
  v_barber numeric;
  v_owner numeric;
BEGIN
  -- Dos cierres del mismo día, uno detrás del otro.
  PERFORM pg_advisory_xact_lock(hashtextextended('close_day:' || p_tenant_id || ':' || p_barber_id || ':' || p_date, 0));
  -- Primero los turnos (siempre en el mismo orden), como el cierre y la anulación.
  -- Los abiertos se incluyen siempre: puede haber un cobro que todavía no guardó líneas.
  FOR v_shift_id IN
    SELECT id FROM shifts
    WHERE tenant_id = p_tenant_id AND barber_id = p_barber_id
      AND (status <> 'closed'
           OR id IN (SELECT shift_id FROM service_logs
                     WHERE tenant_id = p_tenant_id AND barber_id = p_barber_id
                       AND started_at >= v_from AND started_at < v_to))
    ORDER BY id FOR UPDATE
  LOOP
    IF (SELECT charge_in_progress FROM shift_settlement(v_shift_id)) THEN
      RETURN jsonb_build_object('result', 'charge_in_progress');
    END IF;
  END LOOP;

  SELECT count(*), count(*) FILTER (WHERE price_charged > 0),
         coalesce(sum(price_charged), 0), coalesce(sum(barber_earning), 0), coalesce(sum(owner_earning), 0)
    INTO v_lines, v_services, v_revenue, v_barber, v_owner
  FROM service_logs
  WHERE tenant_id = p_tenant_id AND barber_id = p_barber_id
    AND started_at >= v_from AND started_at < v_to
    AND status IN ('completed', 'closed');

  INSERT INTO daily_summaries AS d
    (tenant_id, barber_id, summary_date, total_services, total_revenue, barber_earnings, owner_earnings)
  VALUES (p_tenant_id, p_barber_id, p_date, v_services, v_revenue, v_barber, v_owner)
  ON CONFLICT (tenant_id, barber_id, summary_date) DO UPDATE SET
    total_services = EXCLUDED.total_services,
    total_revenue = EXCLUDED.total_revenue,
    barber_earnings = EXCLUDED.barber_earnings,
    owner_earnings = EXCLUDED.owner_earnings
  -- Sin líneas no hay nada que recalcular: el resumen existente queda como está.
  WHERE v_lines > 0
  RETURNING * INTO v_summary;
  IF NOT FOUND THEN
    SELECT * INTO v_summary FROM daily_summaries
    WHERE tenant_id = p_tenant_id AND barber_id = p_barber_id AND summary_date = p_date;
  END IF;

  UPDATE service_logs SET status = 'closed'
  WHERE tenant_id = p_tenant_id AND barber_id = p_barber_id
    AND started_at >= v_from AND started_at < v_to
    AND status = 'completed';

  RETURN jsonb_build_object('result', 'closed', 'summary', to_jsonb(v_summary));
END;
$$;

-- Una venta nueva toma el turno en modo compartido: espera a un cierre en curso y,
-- si el turno quedó cerrado, se rechaza sin guardar nada.
CREATE FUNCTION public.guard_shift_open() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE v_status text;
BEGIN
  IF NEW.shift_id IS NULL THEN RETURN NEW; END IF;
  SELECT status INTO v_status FROM shifts WHERE id = NEW.shift_id FOR SHARE;
  IF v_status = 'closed' THEN
    RAISE EXCEPTION 'shift_closed' USING ERRCODE = 'P0001', HINT = 'El turno ya está cerrado.';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_appointments_shift_open BEFORE INSERT ON public.appointments
  FOR EACH ROW EXECUTE FUNCTION public.guard_shift_open();
CREATE TRIGGER trg_service_logs_shift_open BEFORE INSERT ON public.service_logs
  FOR EACH ROW EXECUTE FUNCTION public.guard_shift_open();

-- Solo el servidor. Supabase concede EXECUTE por defecto: hay que quitarlo.
REVOKE ALL ON FUNCTION public.shift_settlement(uuid, timestamptz) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.close_shift(uuid, uuid, uuid, text, timestamptz) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.close_day(uuid, uuid, date) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.guard_shift_open() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.close_shift(uuid, uuid, uuid, text, timestamptz) TO service_role;
GRANT EXECUTE ON FUNCTION public.close_day(uuid, uuid, date) TO service_role;
