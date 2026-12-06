-- Create non-superuser application role without BYPASSRLS
CREATE ROLE vytrexa_app WITH LOGIN PASSWORD 'vytrexa_app_password' NOINHERIT;

-- Grant necessary permissions to the application role
GRANT CONNECT ON DATABASE vytrexa TO vytrexa_app;
GRANT USAGE ON SCHEMA public TO vytrexa_app;
GRANT CREATE ON SCHEMA public TO vytrexa_app;

-- Note: Tables will be created by schema.sql
-- RLS policies will be applied in schema.sql
-- REVOKE UPDATE, DELETE on audit_log will be applied in schema.sql
