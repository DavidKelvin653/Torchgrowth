-- Paying in parts. Each step says how much must have been paid in total by a day, so a payment of any size simply covers the
-- earliest steps first. due_on is always the day of the first step that is not covered yet, so every list of late money keeps working.
ALTER TABLE invoices ADD COLUMN plan jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(plan)='array');

-- What is still owed, by the day it is due. Without parts that is one row.
CREATE FUNCTION invoice_parts(plan jsonb, total bigint, received bigint, due_on date) RETURNS TABLE(due date, amount bigint) LANGUAGE sql STABLE AS $$
  SELECT due_on, total - received WHERE jsonb_array_length(plan) = 0 AND total > received
  UNION ALL
  SELECT x.on_day, x.upto - greatest(received, x.before) FROM (
    SELECT (s->>'on')::date on_day, (s->>'upto')::bigint upto, COALESCE(lag((s->>'upto')::bigint) OVER (ORDER BY n), 0) before FROM jsonb_array_elements(plan) WITH ORDINALITY t(s, n)) x WHERE x.upto > received
$$;
