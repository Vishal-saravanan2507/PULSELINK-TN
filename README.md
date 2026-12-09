# PulseLink — Tamil Nadu Inter-Blood-Bank Redistribution Platform

PulseLink reduces blood wastage across Tamil Nadu by identifying batches approaching expiry and recommending optimal transfers to nearby blood banks experiencing deficits, using a transparent Weighted Sum Model, FEFO reservation, and real-time Socket.IO synchronization.

## Architecture Overview

- **Frontend**: React 19, Vite, Tailwind CSS v4, React Router v7, Socket.IO Client, Leaflet + OpenStreetMap (Admin network map).
- **Backend**: Node.js, Express, TypeScript (`server.ts`), Socket.IO (authenticated room isolation: `bank:<bankId>` and `admin`), Zod validation, Helmet, CORS, `express-rate-limit`.
- **Database**: MongoDB + Mongoose. Connects to `MONGODB_URI` when configured; automatically boots a local persisted `MongoMemoryReplSet` (`.mongodb-data`) when `MONGODB_URI` is unset so the application runs out-of-the-box with full replica-set ACID transactions.
- **Transactions & Concurrency**:
  - When connected to a MongoDB Replica Set (including the embedded `MongoMemoryReplSet`), transfer initiation, acceptance, decline, dispatch, receipt, cancellation, and request fulfillment execute inside `session.withTransaction(...)`.
  - When connected to a standalone MongoDB instance, operations use atomic conditional `findOneAndUpdate` guards (`units - reservedUnits >= take`) plus explicit compensating rollback handlers.
- **Authentication & Access Control**:
  - JWT stored in `httpOnly` cookies (`SameSite=Strict` on standard HTTP/standalone deployments; partitioned `SameSite=None; Secure` behind cross-site HTTPS iframes with strict `Origin` + `X-Requested-With` CSRF protection).
  - Account lockout after **5 failed attempts** for **15 minutes** plus rate limiting on login routes.
  - **Single Admin Enforcement**: Enforced at the database level via a unique partial index on `User.role` (`role: "admin"`). There is no public admin signup route.
  - **Strict Server-Side RBAC**: All `/api/admin/*` routes enforce `role === 'admin'` (returning HTTP `403` to bank users). All `/api/bank/*` routes scope queries and mutations strictly to `req.authUser.bankId`.

## Environment Variables

Copy `.env.example` to `.env` and configure:

```env
PORT=3000
MONGODB_URI=
FRONTEND_ORIGIN=
JWT_SECRET=
COOKIE_SAMESITE=strict
ADMIN_EMAIL=admin@pulselink.tn.gov.in
ADMIN_PASSWORD=<choose-strong-admin-password>
BANK_DEMO_PASSWORD=<choose-demo-bank-password>
```

> **Preview First-Run Mode**: If `ADMIN_EMAIL` and `ADMIN_PASSWORD` are not set in `.env`, navigate to `/admin/login` to claim the single administrator account once via the built-in setup form (which locks permanently once claimed).

## Setup, Seed, Run, and Test

```bash
# 1. Install dependencies
npm install

# 2. Seed Tamil Nadu banks, par levels, relative-to-now inventory, and logins
npm run seed

# 3. Start full-stack dev server (port 3000)
npm run dev

# 4. Run recommendation engine & compatibility unit tests
npm test

# 5. Typecheck & production build
npm run lint
npm run build
```

## Seed Data & Demo Logins (Simulated Stock)

> **Note**: Blood inventory quantities, batch codes, and sample transfers/requests in the seed are **simulated seed/demo data** generated relative to the current timestamp so expiring-window matches are always active. All 14 Tamil Nadu hospital/blood-bank names, addresses, and coordinates are real verified locations.

### Single Administrator
- **Portal**: `/admin/login`
- **Email**: Value of `ADMIN_EMAIL` in `.env` (or claimed via `/admin/login` on first run)
- **Password**: Value of `ADMIN_PASSWORD` in `.env`

### Seeded Tamil Nadu Blood Banks (Portal: `/login`, Password: `BANK_DEMO_PASSWORD`)

| Facility | City | Type | Demo Login Email |
| :--- | :--- | :--- | :--- |
| Rajiv Gandhi Government General Hospital Blood Bank | Chennai | Government | `rgggh.chennai@pulselink.tn.gov.in` |
| Government Stanley Medical College Hospital Blood Bank | Chennai | Government | `stanley.chennai@pulselink.tn.gov.in` |
| Indian Red Cross Society Blood Bank (Egmore) | Chennai | Red Cross | `ircs.chennai@pulselink.tn.gov.in` |
| Coimbatore Medical College Hospital Blood Bank | Coimbatore | Government | `cmch.coimbatore@pulselink.tn.gov.in` |
| PSG Hospitals Blood Bank | Coimbatore | Private | `psg.coimbatore@pulselink.tn.gov.in` |
| Tiruppur District Headquarters Hospital Blood Bank | Tiruppur | Government | `tiruppur.dhq@pulselink.tn.gov.in` |
| Government Erode (Perundurai) Medical College Hospital Blood Bank | Perundurai | Government | `perundurai.erode@pulselink.tn.gov.in` |
| Karur Government Medical College Hospital Blood Bank | Karur | Government | `karur.gmch@pulselink.tn.gov.in` |
| Government Mohan Kumaramangalam Medical College Hospital Blood Bank | Salem | Government | `salem.gmkmch@pulselink.tn.gov.in` |
| Mahatma Gandhi Memorial Government Hospital Blood Bank | Tiruchirappalli | Government | `mgmgh.trichy@pulselink.tn.gov.in` |
| Government Thanjavur Medical College Hospital Blood Bank | Thanjavur | Government | `thanjavur.tmch@pulselink.tn.gov.in` |
| Government Rajaji Hospital Blood Bank | Madurai | Government | `rajaji.madurai@pulselink.tn.gov.in` |
| Tirunelveli Medical College Hospital Blood Bank | Tirunelveli | Government | `tirunelveli.tvmch@pulselink.tn.gov.in` |
| Government Vellore Medical College Hospital Blood Bank | Vellore | Government | `vellore.gvmch@pulselink.tn.gov.in` |
