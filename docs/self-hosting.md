# Run your own MetroMap server

## What you need

- A machine with Docker and Docker Compose. 1 GB of memory is enough to run it; building the image is easier with 2 GB.
- A domain name that points to that machine. **HTTPS is required**: in production the login cookie is only sent over
  HTTPS, so on plain `http://` nobody can log in.
- An SMTP account to send mail. People log in with a code by email; there are no passwords.

## 1. Get the code and configure it

```bash
git clone https://github.com/Timvandervoord/metromap-studio.git metromap && cd metromap
cp .env.production.example .env.production
chmod 600 .env.production
```

Fill in `.env.production`:

| Setting | Value |
| --- | --- |
| `APP_URL` | Public address, e.g. `https://metromap.example.org`. Used in shared links. |
| `ADMIN_EMAIL` | Your own address. This account becomes admin at startup. |
| `SESSION_SECRET`, `CSRF_SECRET` | Two different values from `openssl rand -hex 32` |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` | Your mail server. Port 465 uses TLS, 587 STARTTLS. |
| `SOURCE_URL` | Only when you changed the code: address of your version's source, see [License](#license) |
| `TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET_KEY` | Optional CAPTCHA on login, from Cloudflare Turnstile |

Put a value that contains `$`, `#` or a space in single quotes: `SMTP_PASS='pa$word #1'`. Leave the other settings as they
are. The server refuses to start on a missing or invalid value and names it in the log; without `ADMIN_EMAIL` it starts,
but warns that nobody is admin.

## 2a. Start with automatic HTTPS

Ports 80 and 443 must be free and reachable from the internet. Caddy requests and renews the certificate.

```bash
DOMAIN=metromap.example.org docker compose --profile https up -d --build
```

To try it on your own computer, set `APP_URL=https://localhost` and use `DOMAIN=localhost`. The browser then warns once
about a self-signed certificate.

## 2b. Or start behind your own reverse proxy

```bash
docker compose up -d --build
```

The app listens on `127.0.0.1:3002`. If the proxy runs on another machine, start with `BIND=<private LAN address>`, so only your
own network can reach port 3002. Do not rely on ufw or firewalld for this: Docker's published ports bypass their rules. The proxy must pass on the host name, the protocol and the client address, and accept
uploads of 30 MB. For nginx:

```nginx
location / {
    proxy_pass http://127.0.0.1:3002;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $remote_addr;
    proxy_set_header X-Forwarded-Proto $scheme;
    client_max_body_size 30m;
}
```

The app trusts exactly one proxy in front of it. With more proxies in a row, make sure the last one sets
`X-Forwarded-For` to the visitor's address; otherwise all visitors share one rate limit.

## 3. First login

1. Check that it runs: `https://metromap.example.org/health` answers `{"status":"ok"}`.
2. Open the site, choose log in, and enter your `ADMIN_EMAIL`. The code arrives by email.
3. Open **Admin** in the user menu, or go to `/admin`. There you manage organizations, users, maps and release notes.

The default organization is `public`. By default **anyone who can reach your server can draw maps and create an account**.
To limit accounts, edit the organization and set the allowed email domains under *Access*. More organizations each get
their own address, such as `/my-school`.

## Backups

Everything is in the `/data` volume: accounts and maps in `metromap.db`, logins in `sessions.db`. Stop the app for a moment
so the copy is consistent:

```bash
docker compose stop metromap
docker compose cp metromap:/data ./backup-$(date +%F)
docker compose start metromap
```

Keep `.env.production` with the backup, in a safe place.

To restore, first remove the current database files. Otherwise SQLite can apply leftover changes from a `-wal` file to
the restored database. **This deletes the current data**, so check that the backup folder holds `metromap.db`.

```bash
docker compose stop metromap
docker compose run --rm --no-deps --entrypoint sh metromap -c 'rm -f /data/*.db /data/*.db-wal /data/*.db-shm /data/*.db-journal'
docker compose cp ./backup-2026-01-31/. metromap:/data
docker compose start metromap
```

On a new machine, create the container first with `docker compose up --no-start --build`, then run the last two commands.

`docker compose down` keeps the data. `docker compose down -v` **deletes it**.

## Updates

Make a backup first. Database changes are applied automatically at startup.

```bash
git pull
docker compose up -d --build        # add "--profile https" and DOMAIN=… if you started that way
```

## Privacy

You are responsible for the personal data on your server. The app stores email addresses, the maps people save, and login
sessions. Visitors' browsers also load fonts and libraries from Google Fonts, jsDelivr, cdnjs and unpkg, and
Cloudflare Turnstile when you turn it on, so those parties see the visitor's IP address. Mention this in your privacy
statement. Feedback from users is only emailed, and only after an admin sets a feedback address for the default organization.

## Problems

| Symptom | Cause |
| --- | --- |
| Container keeps restarting | `docker compose logs metromap` names the invalid setting |
| Login code is accepted, but you are logged out again | No HTTPS, or the proxy does not send `X-Forwarded-Proto` |
| No email arrives | See the `[Mail]` lines in the log; check SMTP settings and whether `SMTP_FROM` may send |
| No **Admin** in the menu | `ADMIN_EMAIL` differs from the address you use; correct it and run `docker compose up -d` |
| Saving a large map fails with error 413 | The proxy's upload limit is below 30 MB |

## License

The software is under the AGPL-3.0. Running it unchanged asks nothing of you; the **Source code** link in the menu points to
this repository. If you change the code and others use your server, you must offer them the source of your version under
the same license: publish it and set `SOURCE_URL` to its address.
