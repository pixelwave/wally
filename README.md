# WALLY

Self-hosted portal for a Wally frame. One release runs either as a container or on a PHP webspace. The frame downloads today's picture from the portal. It does not call GitHub.

The first sign-in password is `wally`. Change it in Settings after you sign in. The frame uses that same password.

Fifteen pictures are included. They are assigned from today onward. Trash a picture, then delete it, when you no longer want it. That uses the same Images controls as any picture you add later.

Pictures you upload are re-encoded to JPEG. The original file is not kept. A public calendar must be an `https` or `webcal` link. Private and local addresses are refused.

## Docker

Docker keeps a process running. It builds today's picture when you save the library, at 00:00:20 in the frame's time zone, and again ten minutes before the frame's daily pull.

```sh
docker compose up -d --build
```

Open `http://<host>:8080`.

The `wally-data` volume holds the library, the password, and the prepared frame. Keep that volume when you update the image.

After a published release you can pull `ghcr.io/pixelwave/wally:latest` instead of building. The tag for a release is the version, for example `ghcr.io/pixelwave/wally:2026.50.1`.

## Webspace

A webspace has no long-running process. PHP serves the portal. One cron job, every five minutes, builds today's picture when it is due and downloads a new frame firmware when one has been published. Saving the library marks the picture dirty. The next cron run builds it. Run the install command once so the first picture exists before the frame asks for it.

The site root is the `public` directory. `config.php` and `data/` stay outside it.

1. Create a MySQL or MariaDB database.
2. Copy `config.example.php` to `config.php` and set the database host, name, user, and password.
3. From the unpacked `wally` folder:

```sh
/usr/bin/php8.4-cli bin/install.php
```

4. Point the hostname at the `public` directory.

On IONOS the cron command is the PHP 8.4 CLI, not the bare `php` command. In the Cronjob Manager add one job:

```cron
*/5 * * * *
```

```text
/usr/bin/php8.4-cli /kunden/homepages/…/htdocs/…/wally/bin/cron.php
```

Use the absolute path of `bin/cron.php` on that webspace. The `…` segments are the account and folder IONOS shows for the site. The job only starts the scheduler. The pull time is the hour you set in Settings, and changing that hour does not need a new cron job.

Docker paints the overlay from its HTML. On a webspace the same portal is served, and the picture for the frame is drawn with PHP: the day, the forecast, and up to three appointments. Shared hosting does not provide the browser the container uses.

## Firmware

Frame firmware and the USB installer stay in [pixelwave/wally-firmware](https://github.com/pixelwave/wally-firmware). The installer is [pixelwave.github.io/wally-firmware](https://pixelwave.github.io/wally-firmware/).

## License

WALLY is free software under the GNU Affero General Public License, version 3 only. See `LICENSE` and `COPYRIGHT`.

You can download it and run it for yourself. If you modify WALLY and let other people use that modified version over a network, the AGPL requires you to offer them the corresponding source.

Pictures, the library, and calendar feeds are your data. The license applies to the program, not to that data.

The corresponding source for an official container tag is the git tag that built it.

Contributions are welcome under `CLA.md`. See `CONTRIBUTING.md`.
