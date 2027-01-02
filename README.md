<div align="center">

<img src="frontend/public/logo.svg" alt="Timelife logo" width="96">

# Timelife

**Your children's milestones on a private family timeline.**

Zoom from years to days to revisit photos, videos and notes. Host Timelife yourself with Docker and share your
timeline only with the family and friends you invite.

[![Build and publish](https://github.com/DrDonoso/timelife/actions/workflows/docker-deploy.yml/badge.svg)](https://github.com/DrDonoso/timelife/actions/workflows/docker-deploy.yml)
[![Docker pulls](https://img.shields.io/docker/pulls/drdonoso/timelife?logo=docker&logoColor=white)](https://hub.docker.com/r/drdonoso/timelife)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Support Timelife on Ko-fi](https://img.shields.io/badge/Support_on_Ko--fi-C13B58?logo=kofi&logoColor=white)](https://ko-fi.com/drdonoso)

**[Live demo](https://demo.timelife.lauvid.com)** · [Features](#features) · [Screenshots](#screenshots) ·
[Deploy](#deploy-with-docker) · [Documentation](#documentation) · [Contributing](CONTRIBUTING.md)

</div>

![Emma's timeline in the Days view, with a photo, title, categories and date for each milestone](docs/images/timeline.png)

## Why Timelife

My partner, [@sialau](https://github.com/sialau), and I built Timelife to capture our children's milestones — their
first smiles, first steps, first words and first day at nursery — and share them privately with the people we love.

We wanted our family to enjoy those moments without posting them on social media. So Timelife runs on your own
server, with no public sign-up. You choose who gets an account, and only people who sign in can see your family's
photos and videos. We're sharing the code so other families can do the same.

## Live demo

**[Explore the demo](https://demo.timelife.lauvid.com)** as the administrator of a fictional family's timeline.
Search for `giraffes` to find Emma's first trip to the zoo. You can also add a milestone or download a yearbook.
Your changes and uploads stay in your browser tab and disappear when you reload the page.
[How the demo works](docs/demo.md).

## Features

- **A timeline for each child.** Choose *All together* to see where the children's coloured lines meet at shared
  milestones. By default, timelines run horizontally on computers and vertically on phones, newest first.
  Administrators can change the direction for each layout.
- **Zoom from years to days.** Hold Ctrl (⌘ on a Mac) and scroll the mouse wheel, pinch, press `+` or `-`, or use
  the on-screen controls. Larger circles mark years and months with more milestones.
- **Milestones.** Add photos, videos, notes and a location. Choose the children and categories, then swipe through
  the photos, play videos or watch iPhone **Live Photos** come to life.
- **[Search and filters](docs/features.md#search-and-filters).** Find words in titles, notes and places. Timelife
  highlights matches and lets you narrow the results by date or category.
- **Memories.** Revisit each milestone every month for the first 11 months and every year after that. See today's
  memories when you open the timeline or tap the clock in the header to find them again.
- **[My favorites](docs/features.md#my-favorites).** Tap the heart to save a milestone across your devices.
  Only you can see your list, and nobody gets a notification.
- **Notifications.** Choose which alerts to receive on your phone or computer. Memories and birthday reminders
  arrive at 9 am local time. New milestone alerts arrive when someone else adds one. On iPhone and iPad, add
  Timelife to the Home Screen first.
- **Administration.** Manage family access, children, categories and colours. Drag and drop files, adjust cover
  photos, reorder milestones from the same day and restore deleted milestones from the trash.
- **Import and export.** Move your family timeline between servers in a single ZIP. It includes the original photos,
  videos and Live Photo clips, but not private favorites.
- **Yearbook.** Administrators can choose milestones, flip through the pages and download a compact A4 PDF in one
  tap. The PDF is a keepsake, not a backup. Anyone with a copy can open it.
- **Year in review.** Preview the full year or up to 30 highlights with a photo cover, gentle motion and blurred
  backgrounds. Choose from ten royalty-free soundtracks or keep it silent. Administrators can create a 1080p or
  720p MP4 on their own server. Only the administrator who started the export can download it. The demo offers
  previews only.
- **Languages and themes.** Use Timelife in Spanish, English or Portuguese. Choose from five colour themes, each
  with light and dark modes, and install the app on your phone's home screen.
- **What's new.** After an update, see what's changed since your last visit. Reopen the notes from the account
  menu or, in Administration, tap the version at the bottom of the sidebar. Its dot shows whether you're up to date.
- **Privacy and security.** Sign in with e-mail and password or, if configured, Google. Timelife strips location
  and device metadata from the copies of photos and videos your family sees. The originals on your server and in
  ZIP exports retain their metadata. The app sets strict security headers and runs as a non-root user in Docker.

[Explore all features](docs/features.md).

## Screenshots

<table>
  <tr>
    <td width="50%"><img src="docs/images/family.png" alt="The All together timeline in dark mode: a coloured line per child, merging at the milestones they share"></td>
    <td width="50%"><img src="docs/images/event.png" alt="Christmas together, with a photo carousel, date, location, children and notes"></td>
  </tr>
  <tr>
    <td align="center"><em>All together</em>, in dark mode</td>
    <td align="center">Milestone details</td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/images/months.png" alt="The timeline zoomed out to months: one hub per month with its number of milestones"></td>
    <td width="50%"><img src="docs/images/editor.png" alt="The milestone editor: the photos first, then title, date, children and categories, with a live preview of the timeline circle"></td>
  </tr>
  <tr>
    <td align="center">Zoomed out to months</td>
    <td align="center">The milestone editor</td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/images/search.png" alt="A search for giraffes finds First trip to the zoo and highlights the word in the notes"></td>
    <td width="50%"><img src="docs/images/favorites.png" alt="Three saved milestones in My favorites, with filters for Emma, Leo or both children"></td>
  </tr>
  <tr>
    <td align="center">Search matches in notes</td>
    <td align="center"><em>My favorites</em></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/images/memories.png" alt="Two memories from one and ten months ago, each with a photo, date and child"></td>
    <td width="50%"><img src="docs/images/yearbook.png" alt="Two pages of a family yearbook with photos and dates, with notes and places switched off"></td>
  </tr>
  <tr>
    <td align="center">Today's memories</td>
    <td align="center">The downloadable yearbook</td>
  </tr>
  <tr>
    <td colspan="2" align="center"><img src="docs/images/year-video.png" alt="Photo cover of a year in review, with the full year and highlights compared by milestone count and duration" width="800"></td>
  </tr>
  <tr>
    <td colspan="2" align="center">Year in review</td>
  </tr>
</table>

<p align="center">
  <img src="docs/images/phone-timeline.png" alt="A child's timeline on a phone, running from top to bottom" width="260">
  &nbsp;&nbsp;&nbsp;
  <img src="docs/images/phone-event.png" alt="Milestone details on a phone in dark mode" width="260">
</p>

![The family timeline on a phone in the five colour themes: Sunset, Ocean, Forest, Lavender and Graphite](docs/images/themes.png)

## Deploy with Docker

The [`drdonoso/timelife`](https://hub.docker.com/r/drdonoso/timelife) image includes the FastAPI backend and the
compiled React app. Docker Compose runs it alongside PostgreSQL. You'll need a Linux host (`linux/amd64`) with
Docker Engine and the Compose plugin, a domain name and an HTTPS reverse proxy.

1. **Download the Compose file and the settings template:**

   ```sh
   mkdir -p /opt/timelife && cd /opt/timelife
   curl -fsSLO https://raw.githubusercontent.com/DrDonoso/timelife/main/docker-compose.yml
   curl -fsSL -o .env https://raw.githubusercontent.com/DrDonoso/timelife/main/.env.example
   chmod 600 .env
   ```

2. **Edit `.env`** and set these three required values (see [Configuration](#configuration)):

   ```dotenv
   POSTGRES_PASSWORD=<a random value>
   AUTH_SECRET=<another random value, at least 32 characters>
   PUBLIC_ORIGIN=https://timelife.example.com
   ```

   Run this command twice to generate two different secrets:
   `docker run --rm python:3.14-slim python -c "import secrets; print(secrets.token_urlsafe(48))"`.

   If your reverse proxy runs directly on the Docker host, set `APP_PORT=127.0.0.1:7779` in `.env` to keep the
   port local. Otherwise, restrict access to port 7779 to your proxy.

3. **Start Timelife:**

   ```sh
   docker compose pull
   docker compose up -d
   docker compose ps                          # app and db become "healthy"
   curl -fsS http://127.0.0.1:7779/health     # {"status":"ok"}
   ```

4. **Configure your HTTPS reverse proxy.** Set `TRUSTED_PROXY_IPS` in `.env` to the
   [proxy's address as seen from the app container](docs/deployment.md#reverse-proxy). Recreate the container
   to apply the change. A restart alone won't reload `.env`.

   ```sh
   docker compose up -d --force-recreate app
   ```

   Preserve the original `Host` header. For example, with [Caddy](https://caddyserver.com/) on the Docker host:

   ```caddyfile
   timelife.example.com {
       reverse_proxy 127.0.0.1:7779
   }
   ```

5. **Create the first administrator account before sharing the site.** Anyone who can reach the login page of a
   fresh installation can create that account. Once you've signed in, add the children and give your family access
   under *Administration → Users* (*Administración → Usuarios* in Spanish).

**Updates:** back up first, then run `docker compose pull && docker compose up -d`. Database migrations run
automatically. To control when you update, pin `IMAGE_TAG` in `.env` to a specific
[release](https://github.com/DrDonoso/timelife/releases).

Read the [deployment guide](docs/deployment.md) before trusting Timelife with your photos: it covers the reverse proxy
checklist (upload sizes, forwarded headers, Cloudflare), updates and rollbacks, and **backups and restore**.

## Configuration

Docker Compose reads these settings from `.env`. See [`.env.example`](.env.example) for the full template.

| Variable | Required | Description |
| --- | --- | --- |
| `POSTGRES_PASSWORD` | yes | Password of the bundled PostgreSQL database (URL-safe). |
| `AUTH_SECRET` | yes | Key that signs sessions: at least 32 random characters. |
| `PUBLIC_ORIGIN` | yes | The URL people use to access Timelife, e.g. `https://timelife.example.com`. Separate multiple URLs with commas. |
| `APP_PORT` | no | Host port (`7779` by default). Use `127.0.0.1:7779` to listen only on the Docker host. |
| `TRUSTED_PROXY_IPS` | behind a proxy | Address of your reverse proxy as seen from the container (never `*`). |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | no | Enable *Continue with Google* ([setup](docs/configuration.md#google-sign-in-setup-optional)). |
| `SMTP_HOST`, `SMTP_FROM`, … | no | Enable password resets by e-mail ([setup](docs/configuration.md#e-mail-smtp-setup-optional)). |
| `MAX_UPLOAD_MB`, `MAX_VIDEO_UPLOAD_MB` | no | Upload limits per photo (30 MB) and per video (500 MB). |
| `CHECK_FOR_UPDATES` | no | Set to `false` to stop the server checking GitHub for updates when you open Administration. |
| `TZ` | no | Time zone of the server (`Europe/Madrid`). |

After editing `.env`, recreate the container: `docker compose up -d --force-recreate app`. The full list is in
[docs/configuration.md](docs/configuration.md).

## Documentation

| Guide | What it covers |
| --- | --- |
| [Features](docs/features.md) | Everything Timelife does, in detail |
| [Deployment](docs/deployment.md) | Server setup, reverse proxy, updates, backups and restore |
| [Configuration](docs/configuration.md) | Every setting, Google sign-in and e-mail (SMTP) setup |
| [First run and family access](docs/administration.md) | The first administrator, giving people access, roles and lost passwords |
| [Troubleshooting](docs/troubleshooting.md) | Common problems and their fixes |
| [Architecture](docs/architecture.md) | How the pieces fit together, the technology and the repository layout |
| [Development](docs/development.md) | Running from source, tests, continuous integration and releases |
| [Public demo](docs/demo.md) | How the static demo works and how to deploy your own |

## Development

The local stack builds the image from your working copy and adds a development login:

```sh
cp .env.example .env    # then fill in POSTGRES_PASSWORD and AUTH_SECRET
docker compose -f docker-compose.local.yml up -d --build
docker compose -f docker-compose.local.yml exec app python -m timelife.demo   # optional sample data
```

Open <http://localhost:7779> and sign in as `admin` with the password `admin`. Hot reload without Docker, the test
suites and the release process are described in [docs/development.md](docs/development.md).

Timelife is built with Python, FastAPI, SQLAlchemy and PostgreSQL on the backend, and React, TypeScript and Vite on
the frontend.

## Contributing

Bug reports, fixes, translations and ideas are welcome: please read [CONTRIBUTING.md](CONTRIBUTING.md) and the
[Code of Conduct](CODE_OF_CONDUCT.md). Report security problems privately, as described in [SECURITY.md](SECURITY.md).

## Support the project

If your family enjoys Timelife, you can [buy us a coffee on Ko-fi](https://ko-fi.com/drdonoso).
Giving the project a star on GitHub or sharing it with another family means a lot to us, too.

## License

Timelife is released under the [MIT License](LICENSE).
