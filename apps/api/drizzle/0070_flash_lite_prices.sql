-- ADR-094: Bizora's AI moves from Gemini 3.8 Flash to Gemini 3.1 Flash-Lite. Measured AI reads are priced at
-- Flash-Lite's list price from the day this is deployed, and Flash's price rise on 1 Jan 2027 no longer applies.
-- Days before stay priced as Flash, which is what they ran on.
DELETE FROM cost_rates WHERE key IN ('ai.input', 'ai.output') AND effective_from > (now() AT TIME ZONE 'Africa/Lagos')::date;

INSERT INTO cost_rates (key, effective_from, usd, reason) VALUES
  ('ai.input', (now() AT TIME ZONE 'Africa/Lagos')::date, 0.25, 'Gemini 3.1 Flash-Lite, per 1M tokens sent (audio is $0.50)'),
  ('ai.output', (now() AT TIME ZONE 'Africa/Lagos')::date, 1.50, 'Gemini 3.1 Flash-Lite, per 1M tokens back, thinking included')
ON CONFLICT (key, effective_from) DO UPDATE SET usd = EXCLUDED.usd, reason = EXCLUDED.reason;
