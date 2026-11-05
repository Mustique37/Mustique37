-- Chauffeursstatistieken per periode (Europe/Brussels), gebruikt door reports/driver_report.py
-- Aangemaakt in de Supabase-database van "Intercargo x Krefel" op 23/10/2026, uitgebreid op 05/11/2026:
--  * "niet uitgepakt" leest ook de notities: commentaarveld, stopnotities en afwijkingsnotities
--    (bv. "klant wil met verpakking", "niet uitverpakt") -> bron 'notitie' als het vinkje op uitgepakt stond;
--  * "niet correct afgesloten": ritten die het systeem afsloot (20:00, 16:30, 10 min na laatste foto)
--    of die achteraf door dispatch gecorrigeerd werden;
--  * klacht- en schadedossiers met omschrijving;
--  * afw_ch: afwijkingen die aan de ploeg liggen (enkel code 301), de rest is ter info.
CREATE OR REPLACE FUNCTION public.driver_stats(p_from date, p_to date)
RETURNS json LANGUAGE sql STABLE SET search_path = public AS $fn$
WITH rides_p AS (
  SELECT r.*, to_char(r.end_time AT TIME ZONE 'Europe/Brussels','HH24:MI:SS') AS eind,
    (coalesce(r.manual_crew_names::text,'') ~* '(achteraf ingevoerd|toegevoegd door dispatch|rechtgezet|aangemeld door dispatch)'
      OR r.vehicle_plate IN ('RETRO-2026','CORR-2026')) AS dc
  FROM rides r
  WHERE r.deleted_at IS NULL
    AND r.start_time >= (p_from::timestamp AT TIME ZONE 'Europe/Brussels')
    AND r.start_time <  ((p_to + 1)::timestamp AT TIME ZONE 'Europe/Brussels')
), crew AS (
  SELECT id AS ride_id, user_id AS pid, 'chauffeur'::text AS rol FROM rides_p WHERE user_id IS NOT NULL
  UNION ALL SELECT id, second_driver_id, 'bijrijder' FROM rides_p WHERE second_driver_id IS NOT NULL
), s0 AS (
  SELECT d.id, d.ride_id, d.is_installation, d.is_unpacked, d.status, d.is_deviation, d.not_unpacked_reason, d.deviation_code_id,
    d.rating_delivery, d.stop_number, d.customer_name, d.city, r.start_time, r.ride_number, r.end_time AS r_end, r.dc,
    nullif(trim(d.rating_comment),'') AS c_rc, nullif(trim(d.notes),'') AS c_notes,
    (SELECT string_agg(nullif(trim(sd.notes),''), ' | ') FROM stop_deviations sd WHERE sd.delivery_stop_id = d.id) AS c_dev,
    nullif(trim(d.deviation_notes),'') AS c_devnote,
    (SELECT count(*) FROM delivery_photos ph WHERE ph.delivery_stop_id = d.id) AS n_fotos
  FROM delivery_stops d JOIN rides_p r ON r.id = d.ride_id WHERE r.ride_type <> 'click_collect'
), pat AS (
  -- tekst die zegt dat het toestel NIET uitgepakt werd ("uitverpakt" alleen = wel uitgepakt)
  SELECT ('(niet|nıet|geen)\s*(uit\s*-?\s*(ver)?pa?k|uitverpak|uitgepakt|uitpak|uit te pakken)'
       || '|(verpa?k+ing|doos|doosa|karton|toestel|het|artikel)\s+(was\s+|is\s+)?niet\s+(ge)?open'
       || '|niet\s+open\s+doos|met\s+(de\s+)?verpa?k+ing|verpakt\s+(te\s+)?(houden|laten|gelaten|gebleven)'
       || '|verpa?k+ing\s+dicht|wilt?\s+de\s+verpa?k+ing|in\s+(de\s+)?(doos|verpakking)')::text AS p
), s1 AS (
  SELECT s0.*, concat_ws(' | ', nullif(trim(s0.not_unpacked_reason),''), s0.c_rc, s0.c_notes, s0.c_dev) AS txt,
    (s0.is_unpacked = false) AS nu_v,
    (s0.status <> 'deviation' AND s0.is_unpacked IS DISTINCT FROM false
      AND concat_ws(' | ', s0.c_rc, s0.c_notes, s0.c_dev) ~* pat.p) AS nu_t,
    CASE WHEN coalesce(s0.c_rc,'') ~* pat.p THEN s0.c_rc WHEN coalesce(s0.c_notes,'') ~* pat.p THEN s0.c_notes
         WHEN coalesce(s0.c_dev,'') ~* pat.p THEN s0.c_dev END AS treffer
  FROM s0 CROSS JOIN pat
), sf AS (
  SELECT id, ride_id, is_installation, (nu_v OR nu_t) AS nu,
    CASE WHEN nu_v THEN 'vinkje' WHEN nu_t THEN 'notitie' END AS bron,
    CASE WHEN NOT (nu_v OR nu_t) THEN NULL
      WHEN nu_t THEN CASE WHEN coalesce(treffer,'') ~* '(klant|wenst|wil|wou|verhuis|zelf)' THEN 'klant' ELSE 'andere' END
      WHEN coalesce(nullif(trim(not_unpacked_reason),''), txt, '') ~* '(niet van toepassing|nvt|opgehaald|ophalen in de winkel|opgegalt|ophepakt|(van|in|uit) (de )?winkel|interventie|geen toestel|installeert|istalaci|instalaci|installatie uitgevoerd|tussenkader|geen delicaat|geopend|uitverpakt maar)' THEN 'nvt'
      WHEN coalesce(nullif(trim(not_unpacked_reason),''), txt, '') ~* '(buur|komşu|komsu|bıraktık|biraktik|bırakıldı|niet thuis|afwezig|eigenaar was niet)' THEN 'buren'
      WHEN coalesce(nullif(trim(not_unpacked_reason),''), txt, '') ~* '(klant|wenst|wil |wou|verpak|cadeau|cadeu|kadeu|kado|verbouw|renovatie|bouw|verhuis|transport|verplaats|bedrijf|export|buitenland|maroc|boot|inşa|insa|kocas|açma|açtır|istemedi|şyer|syer|sipari|man doet|zelf)' THEN 'klant'
      ELSE 'andere' END AS cat,
    left(coalesce(nullif(trim(not_unpacked_reason),''), treffer, c_rc, txt), 300) AS reden,
    (status='deviation' OR coalesce(is_deviation,false) OR EXISTS (SELECT 1 FROM stop_deviations sd WHERE sd.delivery_stop_id=s1.id)) AS afw,
    -- enkel code 301 (chauffeur te laat, klant afwezig) ligt aan de ploeg; andere afwijkingen (buitenlift, klant afwezig, trap te smal...) niet
    (EXISTS (SELECT 1 FROM stop_deviations sd JOIN deviation_codes c ON c.id = sd.deviation_code_id WHERE sd.delivery_stop_id = s1.id AND c.code = 301)
      OR EXISTS (SELECT 1 FROM deviation_codes c WHERE c.id = s1.deviation_code_id AND c.code = 301)) AS afw_ch,
    (status='pending' AND r_end IS NOT NULL AND NOT dc) AS pend,
    coalesce((SELECT c.code FROM deviation_codes c WHERE c.id = s1.deviation_code_id),
             (SELECT c.code FROM stop_deviations sd JOIN deviation_codes c ON c.id = sd.deviation_code_id WHERE sd.delivery_stop_id = s1.id ORDER BY sd.created_at DESC LIMIT 1)) AS dev_code,
    coalesce(c_devnote, c_dev) AS dev_notitie, n_fotos,
    rating_delivery, start_time, ride_number, stop_number, customer_name, city
  FROM s1
), sfa AS (
  SELECT sf.*, (sf.afw AND sf.dev_code IN (200, 301)) AS afw_afwezig, (sf.afw AND sf.dev_code IN (200, 301) AND sf.n_fotos = 0) AS afw_geen_bewijs FROM sf
), pr AS (
  SELECT r.id, r.ride_type, r.dc, r.start_time, r.ride_number, r.user_id, r.second_driver_id,
    (r.end_time IS NOT NULL AND NOT r.dc AND (
         (r.ride_type <> 'click_collect' AND r.eind IN ('20:00:00','21:00:00'))
      OR (r.ride_type = 'click_collect' AND r.eind = '16:30:00')
      OR EXISTS (SELECT 1 FROM ride_events e WHERE e.ride_id = r.id AND (e.remark LIKE 'Rit automatisch afgesloten%' OR e.remark LIKE 'Eindtijd gecorrigeerd op %'))
      OR EXISTS (SELECT 1 FROM ride_auto_closures a WHERE a.ride_id = r.id))) AS auto_dicht,
    CASE
      WHEN EXISTS (SELECT 1 FROM ride_events e WHERE e.ride_id = r.id AND e.remark LIKE 'Eindtijd gecorrigeerd op %') THEN 'automatisch om 20:00, achteraf gecorrigeerd'
      WHEN r.ride_type <> 'click_collect' AND r.eind IN ('20:00:00','21:00:00') THEN 'automatisch om ' || left(r.eind,5)
      WHEN r.ride_type = 'click_collect' AND r.eind = '16:30:00' THEN 'automatisch om 16:30'
      ELSE 'automatisch na laatste foto' END AS hoe,
    r.closing_started_by IS NOT NULL AS begonnen, r.end_time IS NULL AS open
  FROM rides_p r
), kl AS (
  SELECT dz.id, dz.dossier_type AS type, dz.created_at, dz.status, dz.title, left(dz.description, 400) AS beschrijving, dz.customer_name,
    dz.driver_id, dz.second_driver_id, dz.second_driver_name, r.ride_number,
    coalesce(r.start_time, dz.incident_date::timestamp AT TIME ZONE 'Europe/Brussels') AS ritdatum,
    (coalesce(r.start_time, dz.incident_date::timestamp AT TIME ZONE 'Europe/Brussels') >= (p_from::timestamp AT TIME ZONE 'Europe/Brussels')
     AND coalesce(r.start_time, dz.incident_date::timestamp AT TIME ZONE 'Europe/Brussels') < ((p_to + 1)::timestamp AT TIME ZONE 'Europe/Brussels')) AS rit_in_periode
  FROM dossiers dz LEFT JOIN rides r ON r.id=dz.ride_id
  WHERE dz.dossier_type IN ('klacht','schade') AND (
     (coalesce(r.start_time, dz.incident_date::timestamp AT TIME ZONE 'Europe/Brussels') >= (p_from::timestamp AT TIME ZONE 'Europe/Brussels')
      AND coalesce(r.start_time, dz.incident_date::timestamp AT TIME ZONE 'Europe/Brussels') < ((p_to + 1)::timestamp AT TIME ZONE 'Europe/Brussels'))
     OR (dz.created_at >= (p_from::timestamp AT TIME ZONE 'Europe/Brussels') AND dz.created_at < ((p_to + 1)::timestamp AT TIME ZONE 'Europe/Brussels')))
), klp AS (
  SELECT k.id, k.type, x.pid, k.rit_in_periode FROM kl k CROSS JOIN LATERAL (VALUES (k.driver_id),(k.second_driver_id)) x(pid) WHERE x.pid IS NOT NULL
), pids AS (
  SELECT pid FROM crew UNION SELECT pid FROM klp
)
SELECT json_build_object(
 'van', p_from, 'tot', p_to,
 'totaal', (SELECT json_build_object('ritten',count(*),'ic',count(*) FILTER (WHERE ride_type<>'click_collect'),'cc',count(*) FILTER (WHERE ride_type='click_collect'),
     'eigen',count(*) FILTER (WHERE NOT dc),'auto',count(*) FILTER (WHERE auto_dicht),'auto_begonnen',count(*) FILTER (WHERE auto_dicht AND begonnen),'open',count(*) FILTER (WHERE open)) FROM pr),
 'stops', (SELECT json_build_object('stops',count(*),'inst',count(*) FILTER (WHERE is_installation),'afzet',count(*) FILTER (WHERE NOT is_installation),
     'nu',count(*) FILTER (WHERE nu),'nu_notitie',count(*) FILTER (WHERE bron='notitie'),'nu_klant',count(*) FILTER (WHERE cat='klant'),'nu_buren',count(*) FILTER (WHERE cat='buren'),
     'nu_nvt',count(*) FILTER (WHERE cat='nvt'),'nu_andere',count(*) FILTER (WHERE cat='andere'),
     'afw',count(*) FILTER (WHERE afw),'afw_ch',count(*) FILTER (WHERE afw_ch),'afw_afwezig',count(*) FILTER (WHERE afw_afwezig),'afw_geen_bewijs',count(*) FILTER (WHERE afw_geen_bewijs),'pend',count(*) FILTER (WHERE pend),'rating',round(avg(rating_delivery),2),'n_rating',count(rating_delivery)) FROM sfa),
 'personen', (SELECT json_agg(x) FROM (
   SELECT p.full_name AS naam, pids.pid, p.company AS firma,
     (SELECT count(DISTINCT c.ride_id) FROM crew c WHERE c.pid=pids.pid AND c.rol='chauffeur') AS rc,
     (SELECT count(DISTINCT c.ride_id) FROM crew c WHERE c.pid=pids.pid AND c.rol='bijrijder') AS rb,
     (SELECT count(DISTINCT c.ride_id) FROM crew c JOIN pr ON pr.id=c.ride_id WHERE c.pid=pids.pid AND pr.ride_type='click_collect') AS cc,
     (SELECT count(*) FROM crew c JOIN sfa sf ON sf.ride_id=c.ride_id WHERE c.pid=pids.pid) AS stops,
     (SELECT count(*) FROM crew c JOIN sfa sf ON sf.ride_id=c.ride_id WHERE c.pid=pids.pid AND sf.is_installation) AS inst,
     (SELECT count(*) FROM crew c JOIN sfa sf ON sf.ride_id=c.ride_id WHERE c.pid=pids.pid AND NOT sf.is_installation) AS afzet,
     (SELECT count(*) FROM crew c JOIN sfa sf ON sf.ride_id=c.ride_id WHERE c.pid=pids.pid AND sf.nu) AS nu,
     (SELECT count(*) FROM crew c JOIN sfa sf ON sf.ride_id=c.ride_id WHERE c.pid=pids.pid AND sf.bron='notitie') AS nu_notitie,
     (SELECT count(*) FROM crew c JOIN sfa sf ON sf.ride_id=c.ride_id WHERE c.pid=pids.pid AND sf.cat='klant') AS nu_klant,
     (SELECT count(*) FROM crew c JOIN sfa sf ON sf.ride_id=c.ride_id WHERE c.pid=pids.pid AND sf.cat='buren') AS nu_buren,
     (SELECT count(*) FROM crew c JOIN sfa sf ON sf.ride_id=c.ride_id WHERE c.pid=pids.pid AND sf.cat='nvt') AS nu_nvt,
     (SELECT count(*) FROM crew c JOIN sfa sf ON sf.ride_id=c.ride_id WHERE c.pid=pids.pid AND sf.cat='andere') AS nu_andere,
     (SELECT count(*) FROM crew c JOIN sfa sf ON sf.ride_id=c.ride_id WHERE c.pid=pids.pid AND sf.afw) AS afw,
     (SELECT count(*) FROM crew c JOIN sfa sf ON sf.ride_id=c.ride_id WHERE c.pid=pids.pid AND sf.afw_ch) AS afw_ch,
     (SELECT count(*) FROM crew c JOIN sfa sf ON sf.ride_id=c.ride_id WHERE c.pid=pids.pid AND sf.afw_afwezig) AS afw_afwezig,
     (SELECT count(*) FROM crew c JOIN sfa sf ON sf.ride_id=c.ride_id WHERE c.pid=pids.pid AND sf.afw_geen_bewijs) AS afw_geen_bewijs,
     (SELECT count(*) FROM crew c JOIN sfa sf ON sf.ride_id=c.ride_id WHERE c.pid=pids.pid AND sf.pend) AS pend,
     (SELECT count(DISTINCT c.ride_id) FROM crew c JOIN pr ON pr.id=c.ride_id WHERE c.pid=pids.pid AND c.rol='chauffeur' AND NOT pr.dc) AS rc_eigen,
     (SELECT count(DISTINCT c.ride_id) FROM crew c JOIN pr ON pr.id=c.ride_id WHERE c.pid=pids.pid AND c.rol='chauffeur' AND pr.auto_dicht) AS auto,
     (SELECT count(DISTINCT c.ride_id) FROM crew c JOIN pr ON pr.id=c.ride_id WHERE c.pid=pids.pid AND c.rol='chauffeur' AND pr.auto_dicht AND pr.begonnen) AS auto_begonnen,
     (SELECT round(avg(sf.rating_delivery),2) FROM crew c JOIN sfa sf ON sf.ride_id=c.ride_id WHERE c.pid=pids.pid) AS rating,
     (SELECT count(sf.rating_delivery) FROM crew c JOIN sfa sf ON sf.ride_id=c.ride_id WHERE c.pid=pids.pid) AS n_rating,
     (SELECT count(DISTINCT k.id) FROM klp k WHERE k.pid=pids.pid AND k.type='klacht' AND k.rit_in_periode) AS klachten,
     (SELECT count(DISTINCT k.id) FROM klp k WHERE k.pid=pids.pid AND k.type='schade' AND k.rit_in_periode) AS schade,
     (SELECT count(DISTINCT k.id) FROM klp k WHERE k.pid=pids.pid AND NOT coalesce(k.rit_in_periode,false)) AS klachten_ouder
   FROM pids LEFT JOIN profiles p ON p.user_id=pids.pid) x),
 'niet_uitgepakt', (SELECT json_agg(x ORDER BY x.s) FROM (
   SELECT sf.start_time AS s, to_char(sf.start_time AT TIME ZONE 'Europe/Brussels','DD/MM') AS dag, sf.ride_number, sf.stop_number, sf.customer_name, sf.city, sf.cat, sf.bron, sf.reden,
     (SELECT string_agg(p.full_name, ' & ' ORDER BY c.rol DESC) FROM crew c JOIN profiles p ON p.user_id=c.pid WHERE c.ride_id=sf.ride_id) AS ploeg
   FROM sfa sf WHERE sf.nu) x),
 'afwijkingen', (SELECT json_agg(x ORDER BY x.s) FROM (
   SELECT sf.start_time AS s, to_char(sf.start_time AT TIME ZONE 'Europe/Brussels','DD/MM') AS dag, sf.ride_number, sf.stop_number, sf.customer_name, sf.city,
     sf.dev_code AS code, c.description AS omschrijving, c.category AS categorie, left(sf.dev_notitie, 250) AS notitie, sf.n_fotos, sf.afw_afwezig, sf.afw_geen_bewijs,
     (SELECT string_agg(p.full_name, ' & ' ORDER BY cr.rol DESC) FROM crew cr JOIN profiles p ON p.user_id=cr.pid WHERE cr.ride_id=sf.ride_id) AS ploeg
   FROM sfa sf LEFT JOIN deviation_codes c ON c.code = sf.dev_code WHERE sf.afw) x),
 'auto_ritten', (SELECT json_agg(x ORDER BY x.s) FROM (
   SELECT pr.start_time AS s, to_char(pr.start_time AT TIME ZONE 'Europe/Brussels','DD/MM') AS dag, pr.ride_number, pr.ride_type, pr.hoe,
     p.full_name AS chauffeur, p2.full_name AS bijrijder, pr.begonnen
   FROM pr LEFT JOIN profiles p ON p.user_id=pr.user_id LEFT JOIN profiles p2 ON p2.user_id=pr.second_driver_id WHERE pr.auto_dicht) x),
 'pending_ritten', (SELECT json_agg(x ORDER BY x.s) FROM (
   SELECT min(sf.start_time) AS s, to_char(min(sf.start_time) AT TIME ZONE 'Europe/Brussels','DD/MM') AS dag, sf.ride_number, count(*) AS pending,
     (SELECT string_agg(p.full_name, ' & ' ORDER BY c.rol DESC) FROM crew c JOIN profiles p ON p.user_id=c.pid WHERE c.ride_id=sf.ride_id) AS ploeg
   FROM sfa sf WHERE sf.pend GROUP BY sf.ride_id, sf.ride_number) x),
 'klachten', (SELECT json_agg(x ORDER BY x.created_at) FROM (
   SELECT k.created_at, k.type, to_char(k.created_at AT TIME ZONE 'Europe/Brussels','DD/MM') AS ontvangen, to_char(k.ritdatum AT TIME ZONE 'Europe/Brussels','DD/MM/YYYY') AS ritdag,
     k.ride_number, k.status, k.customer_name, left(k.title,90) AS titel, k.beschrijving, k.rit_in_periode,
     p.full_name AS chauffeur, coalesce(p2.full_name, k.second_driver_name) AS bijrijder
   FROM kl k LEFT JOIN profiles p ON p.user_id=k.driver_id LEFT JOIN profiles p2 ON p2.user_id=k.second_driver_id) x),
 'weken', (SELECT json_agg(x ORDER BY x.wk) FROM (
   SELECT (date_trunc('week', (pr.start_time AT TIME ZONE 'Europe/Brussels') + interval '1 day')::date - 1) AS wk, count(DISTINCT pr.id) AS ritten,
     count(sf.id) AS stops, count(sf.id) FILTER (WHERE NOT sf.is_installation) AS afzet, count(sf.id) FILTER (WHERE sf.nu AND sf.cat<>'nvt') AS nu,
     count(DISTINCT pr.id) FILTER (WHERE pr.auto_dicht) AS auto
   FROM pr LEFT JOIN sfa sf ON sf.ride_id=pr.id GROUP BY 1) x)
);
$fn$;
REVOKE ALL ON FUNCTION public.driver_stats(date, date) FROM PUBLIC, anon, authenticated;
