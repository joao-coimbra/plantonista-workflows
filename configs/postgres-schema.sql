-- Aplicado por `npm run setup`, depois do primeiro início do n8n.
-- Pode rodar quantas vezes for preciso.

\getenv app_password ONCALL_APP_PASSWORD
\getenv reader_password ONCALL_READER_PASSWORD

CREATE EXTENSION IF NOT EXISTS vector;

CREATE SCHEMA IF NOT EXISTS oncall;
CREATE SCHEMA IF NOT EXISTS demo;
CREATE SCHEMA IF NOT EXISTS triage;

SELECT 'CREATE ROLE oncall_app' WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'oncall_app') \gexec
SELECT 'CREATE ROLE oncall_reader' WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'oncall_reader') \gexec
ALTER ROLE oncall_app LOGIN PASSWORD :'app_password';
ALTER ROLE oncall_reader LOGIN PASSWORD :'reader_password';

GRANT USAGE ON SCHEMA oncall, demo, triage TO oncall_app;
GRANT USAGE ON SCHEMA oncall TO oncall_reader;
