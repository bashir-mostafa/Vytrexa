# Vytrexa web portal

## Development

1. Copy `.env.example` to `.env.local` if the Django API is not running at `http://localhost:8000`.
2. Install dependencies with `npm install`.
3. Start the portal with `npm run dev`.

Vite proxies `/api` requests to `VITE_API_PROXY_TARGET` (default `http://localhost:8000`). Set `VITE_API_BASE_URL` when the browser should call a separately hosted API directly.

The portal authenticates with the Django JWT endpoints, keeps tokens in tab-scoped session storage, and rehydrates the user and active tenant after login, refresh, or organization switching.

## Validation

- `npx tsc --noEmit`
- `npm run build`
