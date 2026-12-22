-- Which channel each server's admin chose for clips
CREATE TABLE servers (
  server_id TEXT PRIMARY KEY,
  channel_id TEXT NOT NULL
) WITHOUT ROWID;

-- Small facts about the bot itself, such as Discord's public key for checking commands
CREATE TABLE facts (
  name TEXT PRIMARY KEY,
  value TEXT NOT NULL
) WITHOUT ROWID;
