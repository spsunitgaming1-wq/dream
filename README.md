# Dream Rise Institute — Website, Backend & Staff Portal

## Included Files
- `index.html` — Public institute website with live admission form wired to `/api/registrations`
- `staff.html` — Staff login and student registration management portal (`/staff`)
- `server.js` — Node.js + Express + SQLite backend server
- `package.json` — Project dependencies (`express`, `sqlite3`, `bcryptjs`)

## Quick Start
1. Install dependencies:
   ```bash
   npm install
   ```
2. Start the server:
   ```bash
   npm start
   ```
3. Open in your browser:
   - Public website: `http://localhost:3000`
   - Staff portal: `http://localhost:3000/staff`

## Default Admin Login
- **Username:** `admin`
- **Password:** `DreamRise@2026`

Set environment variables (`ADMIN_USER`, `ADMIN_PASS`, `SESSION_SECRET`, `PORT`) before deploying to production.
