# Deployment Guide (manual VPS installation)

**Verification status (2026-12-12): partly verified, NOT yet verified on Ubuntu 24.04.** The deploy scripts and
templates in `deploy/` were exercised on a developer Mac in a temporary prefix with production settings, a real release
tarball, hash-pinned dependency installation, PostgreSQL 18, gunicorn on a unix socket and nginx with a self-signed
certificate (`scripts/rehearse-install.sh`, transcript in `docs/planning/phase-1-milestone-reports/evidence/P1-K/`).
Steps marked **[VM]** involve systemd, apt, ufw, fail2ban, certbot or Ubuntu packages and have not been run anywhere.
This guide may be called "verified on Ubuntu 24.04" only after the PO-supplied VM run (P1-K, gate G2) and a stamp
"verified on <date> / <OS>" is added here. Run all commands as an administrator; never paste secrets into chat or tickets.

## 0. Prerequisites
- Ubuntu 24.04 LTS server, sudo user, SSH key login, DNS A/AAAA record for the client's domain pointing to the server (done by the client).
- Sizing per [deployment-architecture.md](../architecture/deployment-architecture.md) section 2 (2 vCPU / 4 GB is the reference).
- The release `orgflow-<version>.tar.gz` and `orgflow-<version>.tar.gz.sha256` (built by `scripts/build-release.sh`).
- The administrator's backup key pair: generate it on the administrator's own machine (`age-keygen -o orgflow-backup.key`); only the public key (`age1...`) goes to the server.
- Open decisions that still change this guide: DR-14 (proxy: nginx assumed), DR-18 (email), DR-22 (release distribution), DR-23 (CI), DR-28 (off-site backup), DR-43 (who installs and supports).

## 1. Base system **[VM]**
1. `apt update && apt upgrade`; enable unattended security upgrades (`unattended-upgrades`).
2. Set hostname and timezone to UTC (`timedatectl set-timezone UTC`; display timezone is an application setting).
3. Firewall: `ufw allow OpenSSH`, `ufw allow 80,443/tcp`, `ufw enable`.
4. SSH hardening: key-only login, no root login. Install `fail2ban`.
5. Packages: `apt install postgresql-18 nginx python3.12 python3.12-venv age curl` (PostgreSQL 18 comes from the PGDG repository, not Ubuntu's own).
6. Service user: `adduser --system --group --home /opt/orgflow --shell /usr/sbin/nologin orgflow`; add nginx's user to its group so it can reach the socket: `usermod -aG orgflow www-data`. That group owns nothing but the socket (the environment file is root-only), so this gives nginx no access to secrets.

## 2. PostgreSQL **[VM]** (the SQL itself was run on PostgreSQL 18 locally)
1. `listen_addresses = 'localhost'` (nothing external); `pg_hba.conf` allows local `scram-sha-256` only.
2. As the superuser: `sudo -u postgres psql -X -v ON_ERROR_STOP=1 -f deploy/db-setup.sql` creates `orgflow_migrator` (owns the schema), `orgflow_app` (runtime) and the database `orgflow`, both roles without passwords.
3. Set the passwords interactively so they never reach a file or history: `sudo -u postgres psql -c '\password orgflow_migrator'` and the same for `orgflow_app`. Keep them in a password manager.
4. Apply memory tuning from the sizing table.

## 3. Application files
1. Verify: `sha256sum -c orgflow-<version>.tar.gz.sha256`.
2. `mkdir -p /opt/orgflow/releases && tar -xzf orgflow-<version>.tar.gz -C /opt/orgflow/releases && mv /opt/orgflow/releases/orgflow-<version> /opt/orgflow/releases/<version>`.
3. `python3.12 -m venv /opt/orgflow/releases/<version>/venv` then `/opt/orgflow/releases/<version>/venv/bin/pip install --require-hashes --no-deps -r /opt/orgflow/releases/<version>/requirements.lock` (every package is pinned by hash; no compiler is needed because the lock selects wheels).
4. `ln -sfn /opt/orgflow/releases/<version> /opt/orgflow/current`.
5. `install -d -o orgflow -g orgflow -m 0700 /var/lib/orgflow/backups`, `install -d -o orgflow -g orgflow -m 0750 /var/lib/orgflow/files` (the file store, `ORGFLOW_FILES_DIR`; nginx reads it through the `orgflow` group, so it is not world readable) and `install -d -o root -g orgflow -m 0750 /etc/orgflow` (the service user must be able to reach the push key file placed there; the environment file inside stays `0600 root:root`, so the service user and nginx cannot read it).

## 4. Configuration
Copy `deploy/orgflow.env.example` to `/etc/orgflow/orgflow.env` (mode 0600, owner root:root; systemd and the administrator read it as root, the service user never does) and fill in the empty values: secret key (50+ characters from a secure generator), allowed host, public URL (`https://<domain>`, exactly what the browser shows; a mismatch makes every login fail the CSRF check), database password, backup public key. Values must be plain (no spaces, quotes, `$` or backticks; generate passwords from letters and digits) because the scripts source the file in a shell. Never commit this file. The application refuses to start on an unsafe value and says which one. Phone push notifications are optional and need credentials you create once; see [push-notifications.md](push-notifications.md). The server sends through Firebase Cloud Messaging with a service-account key file (`ORGFLOW_FCM_CREDENTIALS_FILE`, for example `/etc/orgflow/fcm-service-account.json`, owner `orgflow`, mode `600`; the application refuses to start in production when group or others can read it) and needs outbound HTTPS to `fcm.googleapis.com` and `oauth2.googleapis.com`. The key file is a secret kept in your safe storage, not in backups.

## 5. Initialize the installation
1. Migrations as the schema owner: `deploy/bin/orgflow-manage --as-migrator migrate` (asks for the `orgflow_migrator` password on the terminal).
2. Grants: `psql -X -h 127.0.0.1 -U orgflow_migrator -d orgflow -v ON_ERROR_STOP=1 -v app_role=orgflow_app -f deploy/db-grants.sql` (restates the append-only audit rule; safe to repeat).
3. First administrator and organization, as the runtime role: `deploy/bin/orgflow-manage bootstrap_organization --organization-name "<name>" --admin-email <email>`. It prints a one-time password once; the administrator must change it at first sign-in. The Administrator role holds installation management only, no business data (DR-10f).
   Then give the Owner level to the person who runs the installation: `deploy/bin/orgflow-manage assign_owner --email <email>` (run as the system actor, audited, safe to repeat). A new installation has no Owner until this is run; afterwards only an Owner gives or removes the level.
4. Check: `deploy/bin/orgflow-manage orgflow_verify_install --web-root /opt/orgflow/current/web --env-file /etc/orgflow/orgflow.env --backup-dir /var/lib/orgflow/backups`. It must end with "passed". Expected warnings from Django's `check --deploy`: `SECURE_HSTS_SECONDS` and `SECURE_SSL_REDIRECT` (nginx does both).

## 6. Services **[VM]**
1. `cp deploy/systemd/*.service deploy/systemd/*.timer /etc/systemd/system/  # includes orgflow-worker.service`.
2. `systemctl daemon-reload && systemctl enable --now orgflow-web orgflow-worker orgflow-backup.timer orgflow-check.timer`.
3. `orgflow-web` runs gunicorn (3 workers) on `/run/orgflow/gunicorn.sock` as user `orgflow` with `NoNewPrivileges`, `ProtectSystem=strict`, `PrivateTmp`, no capabilities and one writable path, the file store (`ReadWritePaths=/var/lib/orgflow/files`; keep it equal to `ORGFLOW_FILES_DIR`). `orgflow-worker` runs `manage.py jobs_worker` (same release, same environment file, `Restart=always`, `TimeoutStopSec=60`) with the same hardening and the same one writable path. It runs the background jobs queue (a PostgreSQL table; see `docs/architecture/background-jobs.md`) and the periodic tasks, which replace the earlier timers: removal of unattached uploads (daily), re-routing of approvals whose approver is on leave (hourly), automatic closing of check-ins left open (hourly, only while Attendance is on) and the reminders (approvals waiting, onboarding tasks, expiring documents, check-out). A periodic task runs once after the worker was down, not once per missed slot. A worker that is killed leaves its job `running`; the next worker takes the job back when its heartbeat is two minutes old. A second worker may run for resilience (two copies of the unit are not needed for the expected load). The commands `purge_unlinked_files`, `approvals_reroute_unavailable` and `attendance_auto_close` still exist for manual use. Failed jobs are listed under Settings, Background jobs (permission `jobs.failed.view`; retry needs `jobs.failed.retry`).
4. Look at `systemd-analyze security orgflow-web` and record the exposure score in the install transcript.

## 7. nginx and HTTPS **[VM]** (the configuration was tested with nginx 1.31 locally)
1. `cp deploy/nginx/orgflow-security-headers.conf deploy/nginx/orgflow-proxy.conf /etc/nginx/snippets/`.
2. `sed 's/__DOMAIN__/<domain>/g' deploy/nginx/orgflow.conf.template >/etc/nginx/sites-available/orgflow && ln -s /etc/nginx/sites-available/orgflow /etc/nginx/sites-enabled/`.
3. Certificate: `certbot certonly --webroot -w /var/www/html -d <domain>` (needs the DNS record and port 80), then `nginx -t && systemctl reload nginx`; confirm renewal with `systemctl list-timers | grep certbot`. A PO-supplied domain or a documented self-signed lab exception is required (DR-22/DR-14 follow-ups).
4. Files: `ORGFLOW_FILES_ACCEL_PREFIX=/protected-files` makes the API authorize a download and nginx send the file from the internal location `/protected-files/` (its `alias` is `ORGFLOW_FILES_DIR`; browsers cannot request it directly). The location adds `nosniff` and a sandbox content security policy; nginx keeps the `Content-Type` and `Content-Disposition: attachment` the API sets. Uploads go to `/api/v1/files`, where `client_max_body_size` is 102 MB (`ORGFLOW_FILES_MAX_BYTES` is 100 MB by default and may be set up to 500 MB; keep nginx at that value plus 2 MB when you change it, and the clients follow the server value); every other API call keeps the 1 MB limit. With the prefix empty the API streams files itself and the location is unused.
5. The configuration serves the web client from `/opt/orgflow/current/web` with single-page fallback, proxies `/api/` to the socket, rate-limits `/api/v1/auth/`, sends the content security policy (the same policy as the build, plus `frame-ancestors 'none'`), HSTS, `nosniff`, and hides the server version.

### Careers website add-on (Recruitment, PO decisions 2026-12-25 08:40 and 10:44)

OrgFlow serves no careers page. When the Recruitment module and its "Careers website add-on" feature are on **and** the add-on is switched on (Recruitment > Careers website add-on), the API answers `GET /api/v1/careers/addon.js` (the script), `GET /api/v1/careers/embed?key=...` (the same widget as an iframe page) and the public read and apply routes under `/api/v1/careers/openings`. They answer only a website the administrator allowed and only with the add-on's key (an empty 403 otherwise); nothing needs a sign-in, a session or a cookie. The administrator pastes the snippet shown on the settings page into the website. nginx has three matching locations in `deploy/nginx/orgflow.conf.template`: the apply route accepts a request body of 11 MB (a CV of at most 10 MB plus the form) and every other API call keeps the 1 MB limit; the script and the iframe page are proxied **without** the portal's `X-Frame-Options`/`frame-ancestors 'none'` headers (the application sends `frame-ancestors <allowed websites>` itself and `Cache-Control: public, max-age=300` for the script); all of them are limited to 30 requests a minute per address in front of the application's own limit of 5 applications an hour per address and 100 an hour per opening. The browser's CORS preflight (OPTIONS) is passed to the application, which answers it only for an allowed website. The application reads the client address from `X-Forwarded-For`, which `orgflow-proxy.conf` sets to the address nginx saw (never a value the visitor sent); keep it so, or the per-address limit is meaningless. Applicants' CVs are stored in the file store under the purpose `recruitment.cv` and are never served without a signed-in person who may see the candidate. HR sets how long rejected and withdrawn candidates are kept (12 months by default); the job `recruitment.remove_expired` runs daily and needs the worker (`orgflow-worker.service`). After upgrading an existing installation run the migrations `recruitment.0002` and `calendar.0002`; the add-on starts **off** with no website allowed.

### Shared cache and sign-in throttling (security review 2026-12-23)
- The default cache is Django's database cache in the table `orgflow_cache`, created by migration `modules.0004` (no extra service, no Redis). All gunicorn workers therefore share the rate-limit counters of `ScopedRateThrottle`. `deploy/db-grants.sql` grants the runtime role SELECT, INSERT, UPDATE and DELETE on it; run it after upgrades as before. Expired rows are removed by Django itself when entries are written.
- Sign-in and password-reset requests are slowed per (account, address) pair, per address, and per account across all addresses (`ORGFLOW_LOGIN_ACCOUNT_LIMIT`, 20 failures in the 15 minute window). Past a limit the wait grows (30 s, 1 min, 5 min, 15 min) and is sent as `Retry-After`. Nobody is locked out, and a successful sign-in clears the account's count.
- The CSRF cookie is `HttpOnly` (the web client gets its token from `GET /api/v1/auth/csrf`) and nginx sends `Strict-Transport-Security: max-age=31536000; includeSubDomains` (no `preload`). Use the installation's domain only if every subdomain is served over HTTPS.

### The visitor's address behind a tunnel or CDN (permission audit 2026-12-26, F12)
Rate limits (sign-in, public routes, careers), the audit log and the limits in nginx count by the visitor's address. With nginx facing the internet directly nothing needs setting. Behind a tunnel or CDN (a Cloudflare tunnel) nginx sees the tunnel's address, so every visitor would share one limit. Do both of these, and only when the tunnel is the **only** way to reach nginx:
1. In `/etc/nginx/sites-available/orgflow` uncomment `set_real_ip_from 127.0.0.1;` (the address the tunnel agent connects from) and `real_ip_header CF-Connecting-IP;` in the HTTPS server block, then `nginx -t && systemctl reload nginx`. nginx then reports the visitor as `$remote_addr` to the limits and to `X-Forwarded-For`.
2. Nothing else is needed in the application: it trusts `X-Forwarded-For` only from the local nginx. If the application is reached by a proxy that is not on this machine, name it in `ORGFLOW_TRUSTED_PROXIES` (addresses or networks) and, when it sends the address in another header, set `ORGFLOW_CLIENT_IP_HEADER` to `CF-Connecting-IP` or `X-Real-IP`.
A header sent by anybody else is ignored. Never switch this on while the server can be reached directly: a visitor could then choose their own address.

## 8. Verification checklist
Local rehearsal result in brackets; every item is repeated on the VM.
- [ ] `https://<domain>/` loads the web app; HTTP redirects to HTTPS. [local: 301 and 200]
- [ ] `https://<domain>/api/v1/health` returns 200. **This is a liveness check only** (the process is up). Database and migration state are checked by `orgflow_verify_install`. [local: 200]
- [ ] The administrator signs in on the web; the forced password change appears; the mobile app signs in with the server URL. [local: web login with CSRF over HTTPS and the `__Host-` HttpOnly cookie]
- [ ] The Modules page lists the modules; the optional ones show "Not available in this release".
- [ ] `systemctl status orgflow-web orgflow-worker orgflow-backup.timer orgflow-check.timer` active; `journalctl -u orgflow-web` and `journalctl -u orgflow-worker` show JSON log lines with request IDs. **[VM]**
- [ ] `deploy/bin/orgflow-backup` ran once by hand, the backup was restored into a scratch database and `orgflow-verify-restore` passed (see the backup guide). [local drill passed]
- [ ] `ss -ltnp`: only 22, 80 and 443 listen externally; PostgreSQL listens on localhost only. **[VM]**
- [ ] `ufw status`, `ls -l /etc/orgflow/orgflow.env` (0600 root:root), `ps -o user -C gunicorn` (orgflow, not root). **[VM]**
- [ ] TLS grade acceptable (external scanner run by the administrator). **[VM]**
- [ ] `systemd-analyze security orgflow-web` recorded. **[VM]**

## 9. Upgrades and rollback
`deploy/upgrade.sh --tarball <file>` and `deploy/rollback.sh`; see [maintenance-guide.md](maintenance-guide.md).

## 10. Not covered (by design)
Docker, Kubernetes, clustering/HA, cloud provisioning, DNS changes, mail server setup, uploaded files (a later phase), a background worker (a later phase).
