## Why
Move endpoint grants out of deployment configuration so operators can revoke them without restarting.

## What Changes
Use SQL-maintained connector_allowed_urls(url primary key) as the only grant source. No new API or UI. Do not auto-grant existing servers.
