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

After a published release you can pull `ghcr.io/pixelwave/wally:latest` instead of building. That tag is the update. `docker compose pull` and `docker compose up -d` install it. A release also has a version tag, for example `ghcr.io/pixelwave/wally:2026.50.2`.

## Webspace

A webspace has no long-running process. PHP serves the portal. One cron job, every five minutes, builds today's picture when it is due and downloads a new frame firmware when one has been published. Saving the library marks the picture dirty. The next cron run builds it. Run the install command once so the first picture exists before the frame asks for it.

Download `wally-webhost.tar.gz` from the [latest release](https://github.com/pixelwave/wally/releases) and unpack it. The folder is named `wally`. The site the browser opens is the `public` directory inside that folder. `config.php` and `data/` stay next to `public`, not inside it.

PHP needs the `gd`, `curl`, and `pdo_mysql` extensions. `bin/install.php` stops if `gd` or `curl` is missing.

1. In the host's database panel, create a MariaDB database for this install. Do not reuse another project's database. Copy the host, the database name, the user, and the password into `config.php`. On IONOS the host looks like `db123.hosting-data.io`. It is not `localhost`. The panel shows a separate user, usually `dbu` followed by digits.
2. Copy `config.example.php` to `config.php` and fill in those four values.
3. From the unpacked folder:

```sh
/usr/bin/php8.4-cli bin/install.php
```

4. Point the hostname at the `public` directory, not at the folder that contains it. On IONOS: **Domains & SSL**, select the domain, **Adjust usage** (`Verwendungsart anpassen`), **Connect to webspace**, then the pencil, and set the directory. For a folder uploaded as `/01_pwave/services/wally-frenze`, the directory is `/01_pwave/services/wally-frenze/public`. Set that domain's PHP version to 8.4 in the same area if it is not already.

The portal calls `/api/login` at the hostname root. If the domain points at the parent folder, the pages sit under `/public/` and sign-in does not reach the program.

After uploading, directories need to be readable by the web server (`705`) and the files in `public` need to be readable (`604`). `config.php` stays `600`.

The five-minute job is a server crontab. The IONOS page **Hosting → Cronjobs → Create cronjob** cannot do it. That form is an HTTP GET, and the finest daily choice is “at night (0–6)”, a time IONOS picks inside that window. A single night call can run after an early pull, and a change made later in the day waits until the next night. The script also runs only from the command line, so that HTTP address does nothing. Over SSH, add one line. Use `/usr/bin/php8.4-cli`, not `php`.

```cron
*/5 * * * * /usr/bin/php8.4-cli /homepages/…/htdocs/…/wally/bin/cron.php >> /homepages/…/htdocs/…/wally/data/cron.log 2>&1
```

On a contract created before 21 July 2026 the home directory starts with `/homepages/`, not `/home/www/`. `pwd` after login shows `htdocs`; `php8.4-cli -r "echo realpath('bin/cron.php');"` prints the path to put in the line. The job prepares today's picture and installs a newer portal release when Auto update is on. The pull hour stays in Settings.

The packed picture uses the same crop and dither as the lab portal. The host needs Python 3, gcc, and network access once so the installer can create a private environment and install Pillow. Changing today's picture rebuilds the packed file before the page finishes, so the frame's update key downloads that picture. The cron still builds it at midnight and ten minutes before the pull. The same cron checks GitHub for a newer `YYYY.W.R` release of this repository. Auto update is on until you turn it off under Settings → Software. An update replaces the program files and keeps `config.php` and `data/`. With Auto update off, Settings shows the newer version and an Update now button.

Docker paints the overlay from its HTML. On a webspace the same portal is served, and the picture for the frame is drawn with PHP: the day, the forecast, and up to three appointments. Shared hosting does not provide the browser the container uses.

## Frame

On the frame's setup page, **Wally address** is the site origin. Use `https://` and no path, for example `https://wally.example`. The frame checks in at `https://wally.example/api/device/report` and downloads the picture from `https://wally.example/wally`. **Wally password** is the portal password from Settings.

## Firmware

Frame firmware and the USB installer stay in [pixelwave/wally-firmware](https://github.com/pixelwave/wally-firmware). The installer is [pixelwave.github.io/wally-firmware](https://pixelwave.github.io/wally-firmware/).

## License

WALLY is free software under the GNU Affero General Public License, version 3 only. See `LICENSE` and `COPYRIGHT`.

You can download it and run it for yourself. If you modify WALLY and let other people use that modified version over a network, the AGPL requires you to offer them the corresponding source.

Pictures, the library, and calendar feeds are your data. The license applies to the program, not to that data.

The corresponding source for an official container tag is the git tag that built it.

Contributions are welcome under `CLA.md`. See `CONTRIBUTING.md`.
