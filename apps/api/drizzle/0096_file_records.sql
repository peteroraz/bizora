-- ADR-140: My Books records from any file. Voice notes, Word and Excel files (and CSV) can be uploaded as well as photos
-- and PDFs. A voice note or a document that lists several payments is read into several records for the person to
-- check; each record keeps the file, unchanged, as its proof.

-- Word and Excel names for their file types are longer than 40 characters.
ALTER TABLE evidence_files ALTER COLUMN content_type TYPE varchar(120);

-- A file read into several records: one reading per record found, in the order found.
ALTER TABLE evidence_extractions DROP CONSTRAINT evidence_extractions_target_check;
ALTER TABLE evidence_extractions ADD CONSTRAINT evidence_extractions_target_check CHECK (target IN ('transfer_receipt', 'money_record_voice', 'money_records_file'));
ALTER TABLE evidence_extractions DROP CONSTRAINT evidence_extractions_file_check;
ALTER TABLE evidence_extractions ADD CONSTRAINT evidence_extractions_file_check CHECK ((target IN ('transfer_receipt', 'money_records_file')) = (evidence_id IS NOT NULL));
ALTER TABLE evidence_extractions ADD COLUMN part smallint CHECK (part IS NULL OR part >= 0);

-- A record saved from such a reading says it came from a file.
ALTER TABLE book_entries DROP CONSTRAINT book_entries_source_check;
ALTER TABLE book_entries ADD CONSTRAINT book_entries_source_check CHECK (source IN ('typed', 'receipt', 'voice', 'file', 'group_copy', 'moved'));
