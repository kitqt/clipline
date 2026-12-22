-- Null for channels that were chosen before this column existed
ALTER TABLE servers ADD COLUMN channel_name TEXT;

-- People an admin has blocked from uploading. Kept when the clips channel changes or is switched off
CREATE TABLE blocked (
  server_id TEXT NOT NULL,
  person_id TEXT NOT NULL,
  PRIMARY KEY (server_id, person_id)
) WITHOUT ROWID;

-- How many clips someone posted within one hour. Older hours are deleted as soon as anyone begins a new one
CREATE TABLE uploads (
  server_id TEXT NOT NULL,
  person_id TEXT NOT NULL,
  hour INTEGER NOT NULL,
  count INTEGER NOT NULL,
  PRIMARY KEY (server_id, person_id, hour)
) WITHOUT ROWID;
