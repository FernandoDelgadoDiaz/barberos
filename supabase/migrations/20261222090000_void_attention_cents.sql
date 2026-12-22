-- P-5: void_attention recalcula las atenciones posteriores con la misma regla de
-- centavos enteros que log-service (src/utils/commissionSplit.ts): comisión del
-- barbero redondeada al centavo, dueño = resto, reparto entre líneas por mayor
-- resto. Solo reemplaza la función; no toca datos existentes ni la tabla de
-- anulaciones. Las operaciones históricas no se recalculan: esto solo actúa
-- cuando el dueño anula una atención, y solo sobre las posteriores de ese turno.
--
-- Reversión: restaurar la copia exacta de la función vigente tomada antes de
-- aplicar (scripts/release/capture-void-attention.sql, R-8).
--
-- Sin BEGIN/COMMIT propios: así un ensayo puede envolverla en BEGIN ... ROLLBACK
-- sin dejarla aplicada. Para aplicarla de forma atómica, ver scripts/release/README.md.

CREATE OR REPLACE FUNCTION public.void_attention(
  p_appointment_id uuid,
  p_owner_profile_id uuid,
  p_reason text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_appt public.appointments%ROWTYPE;
  v_owner public.profiles%ROWTYPE;
  v_barber public.profiles%ROWTYPE;
  v_rules jsonb;
  v_owner_100 boolean;
  v_snapshot jsonb;
  v_shift public.shifts%ROWTYPE;
  v_day date;
  r record;
  l record;
  v_number integer := 0;
  v_tier integer := 0;
  v_service_number integer := 0;
  v_after boolean := false;
  v_rule jsonb;
  v_barber_pct numeric;
  v_owner_pct numeric;
  v_comm_barber numeric;
  v_comm_owner numeric;
  v_tips numeric;
  v_others numeric;
  v_recalculated integer := 0;
  v_total_cents bigint;
  v_cb_cents bigint;
  v_co_cents bigint;
  v_line_barber bigint;
BEGIN
  -- 1. La atención existe y el que anula es dueño de ESA barbería.
  SELECT * INTO v_appt FROM public.appointments WHERE id = p_appointment_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'appointment_not_found' USING ERRCODE = 'P0002';
  END IF;

  SELECT * INTO v_owner FROM public.profiles WHERE id = p_owner_profile_id;
  IF NOT FOUND OR v_owner.role <> 'owner' OR v_owner.tenant_id IS DISTINCT FROM v_appt.tenant_id THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_barber FROM public.profiles WHERE id = v_appt.barber_id;
  SELECT commission_rules -> 'rules' INTO v_rules FROM public.tenants WHERE id = v_appt.tenant_id;
  -- Mismo criterio que log-service: owner_100 solo aplica a un dueño que trabaja de barbero.
  v_owner_100 := v_barber.role = 'owner' AND v_barber.earning_mode = 'owner_100';

  -- Turno bloqueado durante el recálculo: dos anulaciones simultáneas en el mismo
  -- turno no pueden pisarse la numeración.
  SELECT * INTO v_shift FROM public.shifts WHERE id = v_appt.shift_id FOR UPDATE;

  -- 2. Copia completa para auditoría.
  v_snapshot := jsonb_build_object(
    'appointment', to_jsonb(v_appt),
    'service_logs', COALESCE((SELECT jsonb_agg(to_jsonb(s) ORDER BY s.created_at, s.id) FROM public.service_logs s WHERE s.appointment_id = v_appt.id), '[]'::jsonb),
    'product_sales', COALESCE((SELECT jsonb_agg(to_jsonb(p) ORDER BY p.created_at, p.id) FROM public.product_sales p WHERE p.appointment_id = v_appt.id), '[]'::jsonb),
    'barber_name', v_barber.display_name
  );

  INSERT INTO public.voided_attentions (tenant_id, appointment_id, barber_id, shift_id, voided_by, reason, snapshot)
  VALUES (v_appt.tenant_id, v_appt.id, v_appt.barber_id, v_appt.shift_id, p_owner_profile_id, NULLIF(btrim(p_reason), ''), v_snapshot);

  -- 3. Borrar la atención.
  DELETE FROM public.product_sales WHERE appointment_id = v_appt.id;
  DELETE FROM public.service_logs WHERE appointment_id = v_appt.id;
  DELETE FROM public.appointments WHERE id = v_appt.id;

  -- 4. Renumerar el turno y recalcular la comisión de las atenciones posteriores.
  FOR r IN
    SELECT * FROM public.appointments
    WHERE shift_id = v_appt.shift_id AND barber_id = v_appt.barber_id
    -- Mismo orden en que log-service numera: el de creación.
    ORDER BY created_at, id
  LOOP
    v_number := v_number + 1;
    IF r.total_price > 0 THEN
      v_tier := v_tier + 1;
    END IF;

    v_after := v_after OR (r.created_at, r.id) > (v_appt.created_at, v_appt.id);

    IF NOT v_after THEN
      -- Anterior a la anulada: queda igual, solo se cuentan sus servicios.
      SELECT v_service_number + count(*) INTO v_service_number
      FROM public.service_logs WHERE appointment_id = r.id AND price_charged > 0;
      IF r.attention_number <> v_number THEN
        UPDATE public.appointments SET attention_number = v_number WHERE id = r.id;
      END IF;
      CONTINUE;
    END IF;

    SELECT COALESCE(sum(tip_amount), 0), COALESCE(sum(others_amount), 0) INTO v_tips, v_others
    FROM public.service_logs WHERE appointment_id = r.id;

    IF r.total_price > 0 THEN
      IF v_owner_100 THEN
        v_barber_pct := 100; v_owner_pct := 0;
        v_comm_barber := round(r.total_price * 100) / 100.0;
        v_comm_owner := 0;
      ELSE
        -- Primera regla que encaja, en el orden del arreglo (como rules.find en log-service).
        SELECT e INTO v_rule FROM jsonb_array_elements(COALESCE(v_rules, '[]'::jsonb)) WITH ORDINALITY AS x(e, ord)
        WHERE (e ->> 'from_service')::int <= v_tier
          AND (e -> 'to_service' IS NULL OR jsonb_typeof(e -> 'to_service') = 'null' OR v_tier <= (e ->> 'to_service')::int)
        ORDER BY ord
        LIMIT 1;
        IF v_rule IS NULL THEN
          -- Sin regla: todo al barbero (mismo default que log-service).
          v_barber_pct := 100; v_owner_pct := 0;
        ELSE
          v_barber_pct := (v_rule ->> 'barber_pct')::numeric;
          v_owner_pct := (v_rule ->> 'owner_pct')::numeric;
        END IF;
        -- P-5: misma regla que src/utils/commissionSplit.ts. Barbero redondeado
        -- al centavo (medio centavo hacia arriba); si suman 100, dueño = resto.
        v_total_cents := round(r.total_price * 100);
        v_cb_cents := round(v_total_cents * v_barber_pct / 100);
        IF v_barber_pct + v_owner_pct = 100 THEN
          v_co_cents := v_total_cents - v_cb_cents;
        ELSE
          v_co_cents := round(v_total_cents * v_owner_pct / 100);
        END IF;
        v_comm_barber := v_cb_cents / 100.0;
        v_comm_owner := v_co_cents / 100.0;
      END IF;
    ELSE
      v_comm_barber := 0;
      v_comm_owner := 0;
    END IF;

    -- Reparto entre líneas por mayor resto, en centavos (como log-service): cada
    -- línea recibe su parte entera y los centavos sobrantes van a las de mayor
    -- fracción; a igual fracción, a la primera cargada. El dueño de la línea recibe
    -- el resto de la línea cuando los porcentajes suman 100.
    -- Producto en numeric (centavos × centavos supera bigint con importes
    -- grandes: 50 millones al 50% da 1,25e19), con división entera explícita
    -- (div) y resto exacto (mod). Todo es entero y no negativo.
    -- Orden de carga: service_number_today, que log-service asigna en el orden
    -- en que guarda las líneas (después fecha e id, solo por si hubiera empates).
    FOR l IN
      WITH lines AS (
        SELECT s.*, round(s.price_charged * 100)::numeric AS pc,
               row_number() OVER (ORDER BY s.service_number_today, s.created_at, s.id) AS pos
        FROM public.service_logs s WHERE s.appointment_id = r.id AND s.price_charged > 0
      ), parts AS (
        SELECT lines.*,
               div(round(v_comm_barber * 100)::numeric * pc, NULLIF(sum(pc) OVER (), 0)) AS b_floor,
               mod(round(v_comm_barber * 100)::numeric * pc, NULLIF(sum(pc) OVER (), 0)) AS b_rem,
               div(round(v_comm_owner * 100)::numeric * pc, NULLIF(sum(pc) OVER (), 0)) AS o_floor,
               mod(round(v_comm_owner * 100)::numeric * pc, NULLIF(sum(pc) OVER (), 0)) AS o_rem
        FROM lines
      ), ranked AS (
        SELECT parts.*,
               round(v_comm_barber * 100)::numeric - sum(b_floor) OVER () AS b_left,
               round(v_comm_owner * 100)::numeric - sum(o_floor) OVER () AS o_left,
               row_number() OVER (ORDER BY b_rem DESC, pos) AS b_rank,
               row_number() OVER (ORDER BY o_rem DESC, pos) AS o_rank
        FROM parts
      )
      SELECT id, pc, pos, tip_amount, others_amount,
             b_floor + CASE WHEN b_rank <= b_left THEN 1 ELSE 0 END AS b_cents,
             o_floor + CASE WHEN o_rank <= o_left THEN 1 ELSE 0 END AS o_cents
      FROM ranked ORDER BY pos
    LOOP
      v_service_number := v_service_number + 1;
      v_line_barber := l.b_cents;
      UPDATE public.service_logs SET
        service_number_today = v_service_number,
        barber_earning = (v_line_barber + round(COALESCE(l.tip_amount, 0) * 100)) / 100.0,
        owner_earning = (CASE WHEN v_barber_pct + v_owner_pct = 100
                              THEN l.pc - v_line_barber ELSE l.o_cents END
                         + round(COALESCE(l.others_amount, 0) * 100)) / 100.0
      WHERE id = l.id;
    END LOOP;
    -- La fila portadora de una venta suelta (price_charged 0) no cambia: es solo
    -- propina y productos.

    UPDATE public.appointments SET
      attention_number = v_number,
      total_barber_earning = v_comm_barber + v_tips,
      total_owner_earning = v_comm_owner + v_others
    WHERE id = r.id;
    v_recalculated := v_recalculated + 1;
  END LOOP;

  -- 5. Totales ya guardados: turno cerrado y cierre del día (mismas fórmulas que
  -- close-shift y close-day).
  IF v_shift.status = 'closed' THEN
    UPDATE public.shifts s SET
      total_services = agg.services,
      total_revenue = agg.revenue,
      barber_earnings = agg.barber,
      owner_earnings = agg.owner
    FROM (
      SELECT count(*) FILTER (WHERE price_charged > 0) AS services,
             COALESCE(sum(price_charged), 0) AS revenue,
             COALESCE(sum(barber_earning), 0) AS barber,
             COALESCE(sum(owner_earning), 0) AS owner
      FROM public.service_logs
      WHERE shift_id = v_appt.shift_id AND barber_id = v_appt.barber_id AND status IN ('completed', 'closed')
    ) agg
    WHERE s.id = v_appt.shift_id;
  END IF;

  v_day := (v_appt.started_at AT TIME ZONE 'America/Argentina/Buenos_Aires')::date;
  UPDATE public.daily_summaries d SET
    total_services = agg.services,
    total_revenue = agg.revenue,
    barber_earnings = agg.barber,
    owner_earnings = agg.owner
  FROM (
    SELECT count(*) FILTER (WHERE price_charged > 0) AS services,
           COALESCE(sum(price_charged), 0) AS revenue,
           COALESCE(sum(barber_earning), 0) AS barber,
           COALESCE(sum(owner_earning), 0) AS owner
    FROM public.service_logs
    WHERE barber_id = v_appt.barber_id AND tenant_id = v_appt.tenant_id AND status IN ('completed', 'closed')
      AND (started_at AT TIME ZONE 'America/Argentina/Buenos_Aires')::date = v_day
  ) agg
  WHERE d.tenant_id = v_appt.tenant_id AND d.barber_id = v_appt.barber_id AND d.summary_date = v_day;

  RETURN jsonb_build_object(
    'voided_appointment_id', v_appt.id,
    'barber_name', v_barber.display_name,
    'recalculated_appointments', v_recalculated,
    'shift_closed', v_shift.status = 'closed'
  );
END;
$$;

-- Solo el servidor (service_role) la ejecuta; nunca anon/authenticated vía /rpc.
REVOKE EXECUTE ON FUNCTION public.void_attention(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.void_attention(uuid, uuid, text) TO service_role;

