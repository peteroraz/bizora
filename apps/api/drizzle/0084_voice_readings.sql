-- ADR-116: a spoken My Books record is read like a receipt, but has no file: the sound is never kept (ADR-018).
ALTER TABLE evidence_extractions ALTER COLUMN evidence_id DROP NOT NULL;
ALTER TABLE evidence_extractions DROP CONSTRAINT evidence_extractions_target_check;
ALTER TABLE evidence_extractions ADD CONSTRAINT evidence_extractions_target_check CHECK (target IN ('transfer_receipt', 'money_record_voice'));
ALTER TABLE evidence_extractions ADD CONSTRAINT evidence_extractions_file_check CHECK ((target = 'transfer_receipt') = (evidence_id IS NOT NULL));
