-- SOLO LECTURA. Línea base económica por barbería, antes y después de intervenir:
-- tiene que coincidir (salvo actividad real del intervalo) y los descuadres
-- tienen que ser 0.
SELECT a.tenant_id,
       count(DISTINCT a.id) AS atenciones,
       (SELECT count(*) FROM public.shifts s WHERE s.tenant_id = a.tenant_id AND s.status = 'open') AS turnos_abiertos,
       sum(l.price_charged + l.tip_amount + l.others_amount) AS cobrado,
       sum(l.barber_earning) AS barberos,
       sum(l.owner_earning) AS dueno,
       count(*) FILTER (WHERE round((l.price_charged + l.tip_amount + l.others_amount) * 100)
                              <> round((l.barber_earning + l.owner_earning) * 100)) AS lineas_descuadradas
FROM public.appointments a
JOIN public.service_logs l ON l.appointment_id = a.id
GROUP BY a.tenant_id
ORDER BY atenciones DESC;
