# Alojar (working name)

Multi-tenant SaaS for managing tourist accommodations. Start with `CLAUDE.md`, then `docs/`.

```bash
cp .env.example .env.local   # fill in the Supabase values
npm install
npm run dev                  # http://app.alojar.localhost:3000
npm test && npm run test:db
```
