# OLIVERPA ERP — Huilerie Jemai Multi-Tenant ERP

Production-ready Multi-Tenant Olive Mill ERP built with **React + Vite + TypeScript + Tailwind CSS**, **Vercel Serverless Functions (`/api/*`)**, and **Supabase (PostgreSQL + RLS + Auth + Storage)**.

---

## Architecture Multi-Tenant (`huilerie_id`)

- Every tenant-owned PostgreSQL table includes `huilerie_id` protected by **Row Level Security (`tenant_isolation_restrictive`)** and `enforce_row_huilerie_id()` `BEFORE INSERT OR UPDATE` triggers.
- Tenant context is resolved securely on the server via `public.current_huilerie_id()` from `auth.uid()` -> `public.profiles`.
- `is_super_admin` is separated from per-tenant `role = 'admin'` and protected against self-escalation via database triggers and `/api/admin/users`.
- Per-tenant unique constraints (`(huilerie_id, code)`, `(huilerie_id, doc_number)`, `(huilerie_id, ticket_number)`, `(huilerie_id, username)`, etc.) and per-tenant document sequences (`document_sequences (huilerie_id, doc_type, doc_year)`) allow independent companies to operate simultaneously without collisions.
- `audit_logs.details` (`JSONB`) writes go through `_insert_audit_log(...)` and `log_audit_event(...)` with automatic `TEXT`/`JSONB` conversion (`_to_safe_audit_jsonb`), eliminating `column "details" is of type jsonb but expression is of type text`.

---

## 1. Local Development

### Prerequisites
- **Node.js 20+** and **npm**

### Setup
```bash
npm install
cp .env.example .env
```

Configure `.env` (never commit `.env`):
```env
VITE_SUPABASE_URL="https://your-project.supabase.co"
VITE_SUPABASE_ANON_KEY="your-anon-or-publishable-key"
SUPABASE_URL="https://your-project.supabase.co"
SUPABASE_SERVICE_ROLE_KEY="your-service-role-key"
MOVEMENT_API_KEY="your-random-32-plus-char-secret"
```

Run locally:
```bash
npm run dev
```
App runs on `http://localhost:3000`.

### Automated Verification
```bash
npm run lint
npm run build
npx tsx scripts/run-all-tests.ts
npx tsx scripts/test-multitenant-and-details.ts
```

---

## 2. Supabase Production Setup

1. Create a Supabase project (or open your production project).
2. Run **all** SQL migrations in `supabase/migrations/` in exact order via **Supabase SQL Editor** (or `supabase db push`):
   1. `001_schema_and_cleanup.sql`
   2. `002_rpc_and_triggers.sql`
   3. `003_rls_and_storage.sql`
   4. `004_admin_link_and_verify.sql`
   5. `005_grignon_optional_plate.sql`
   6. `006_bons_vente_and_enhancements.sql`
   7. `007_purchase_payments_and_statements.sql`
   8. `008_security_hardening.sql`
   9. `009_sales_voucher_payments.sql`
   10. `010_trituration_malaxeur_and_uuid_fix.sql`
   11. `011_tenant_isolation_and_audit_fixes.sql`
   12. `012_multitenant_security_and_details_jsonb_fix.sql`
3. Verify the Storage bucket `huilerie-assets` exists and Storage RLS policies from `003` + `012` are active (`<huilerie_id>/logo-*.png`).
4. Ensure Supabase Auth Email/Password provider is enabled.
5. Provision the initial Admin (or Super Admin) user in **Supabase Auth -> Users**, then link their row in `public.profiles` (`auth_user_id`, `huilerie_id`, `role = 'admin'`, `is_active = true`, `is_super_admin = true` only for platform super admin via SQL Editor).

---

## 3. Vercel Production Deployment

1. Push the repository to GitHub (excluding `node_modules`, `.env`, `.env.local`, `dist`).
2. Import the GitHub repository in **Vercel -> Add New Project**:
   - **Framework Preset**: `Vite`
   - **Build Command**: `npm run build`
   - **Output Directory**: `dist`
   - **Install Command**: `npm install`
3. Configure **Environment Variables** in Vercel Project Settings (Production & Preview):
   - `VITE_SUPABASE_URL`
   - `VITE_SUPABASE_ANON_KEY`
   - `SUPABASE_URL`
   - `SUPABASE_SERVICE_ROLE_KEY` (Server-only, keep secret)
   - `MOVEMENT_API_KEY` (Optional external integration API key for `/api/movement`)
   - `DEFAULT_MOVEMENT_HUILERIE_ID` (Optional default tenant when calling `/api/movement` via API key without `x-huilerie-id`)
4. Deploy and verify:
   - Login with Tenant A admin & Tenant B admin to confirm strict data isolation.
   - Upload company logo & save settings per tenant.
   - Create olive reception, assign malaxeur, record payment, mark sales voucher paid, and inspect `audit_logs`.
