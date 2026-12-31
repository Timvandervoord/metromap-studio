# MetroMap Design Studio

Design learning paths, journeys and routes as a metro map, in the browser. Draw lines, place stations, add text and
images, and share the result with a link or as PNG, SVG or JSON.

- Works without an account; an account (login by emailed code, no passwords) lets people save and share maps
- Several organizations on one server, each with its own colours, legend, default canvas and limits
- Interface in Dutch, English, German, French and Spanish
- Admin pages for organizations, users, maps and release notes
- One container and one SQLite file; no external database

The original runs at [metromap.studio](https://metromap.studio). This repository lets you run your own.

## Run your own server

You need Docker, a domain name and a mail server (SMTP) for the login codes.

```bash
git clone https://github.com/Timvandervoord/metromap-studio.git metromap && cd metromap
cp .env.production.example .env.production      # fill in the empty values
DOMAIN=metromap.example.org docker compose --profile https up -d --build
```

Open `https://metromap.example.org` and log in with the address you set as `ADMIN_EMAIL`.
The full guide, including your own reverse proxy, backups and updates: **[docs/self-hosting.md](docs/self-hosting.md)**.

## Development

Node.js 22 or newer.

```bash
cp .env.example .env   # first: the install step reads it
npm install
npx prisma migrate deploy
npm run db:seed        # sample data
npm run dev            # http://localhost:3000
```

Outside production no mail is sent: login codes appear in the terminal. `npm run verify` runs the type checks and all
tests; it must pass before a pull request. After a change to the editor, so must `npm run verify:browser` (first run
`npx playwright install chromium` once). Background on the code, with the pitfalls per area, is in `.claude/rules/` and
[CLAUDE_frontend.md](CLAUDE_frontend.md).

## Security

Please report vulnerabilities privately, see [SECURITY.md](SECURITY.md).

## License

Copyright (C) 2024-2026 Tim van der Voord. Licensed under the [GNU Affero General Public License v3.0](LICENSE).
You may use, change and redistribute it, also commercially. If you distribute a changed version or let others use it over
a network, you must offer them its source code under the same license. Third-party components keep their own licenses, see
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
The name and the mark of Mind the Skills Gap are not covered by this license: leave them out of your own version
(`src/views/partials/brand-mark.ejs`, `public/favicon.svg`).
