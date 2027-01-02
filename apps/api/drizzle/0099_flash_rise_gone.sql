-- ADR-094 follow-up. 0070 removed Gemini 3.8 Flash's price rise of 1 Jan 2027 only while that day was still ahead, so a
-- database first built on or after 1 Jan 2027 kept it. It never applied: Bukzora moved to Flash-Lite. Only the two
-- seeded rows go, by their seeded words; a price someone set by hand stays. Existing databases have none to remove.
DELETE FROM cost_rates WHERE key IN ('ai.input', 'ai.output') AND effective_from = '2027-01-01' AND set_by IS NULL AND reason = 'Gemini 3.8 Flash, standard price from 1 Jan 2027';
