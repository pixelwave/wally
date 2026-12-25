If you find my work useful, please consider supporting:

[![GitHub Sponsors](https://img.shields.io/badge/Sponsor-pixelWAVE-ea4aaa?logo=github-sponsors&logoColor=white)](https://donate.p-wave.de/) [![MakerWorld](https://img.shields.io/badge/MakerWorld-pixelWAVE-00AE42?logo=bambulab&logoColor=white)](https://makerworld.com/en/models/3807186)

# WALLY

<img width="7140" height="4000" alt="web" src="https://github.com/user-attachments/assets/c1122787-a2c5-44c5-af63-33d277988b4d" />

Self-hosted portal for a Wally frame. It runs as a Docker container. The frame downloads today's picture from the portal. It does not call GitHub.

Changes are listed in [CHANGELOG.md](CHANGELOG.md).

The first sign-in password is `wally`. Change it in Settings after you sign in. The frame uses that same password.

Fifteen pictures are included. They start unassigned in Images. Assign them yourself, or turn on Auto populate. Trash a picture, then delete it, when you no longer want it.

Pictures you upload are re-encoded to JPEG. The original file is not kept. A public calendar must be an `https` or `webcal` link. Private and local addresses are refused.

https://github.com/user-attachments/assets/ef4b1ab7-6c43-4548-bdff-154e8c50a038

## Docker

Docker keeps a process running. It builds today's picture when you save the library, at 00:00:20 in the frame's time zone, and again ten minutes before the frame's daily pull.

```sh
docker compose up -d --build
```

Open `http://<host>:8080`.

The `wally-data` volume holds the library, the password, and the prepared frame. Keep that volume when you update the image.

After a published release you can pull `ghcr.io/pixelwave/wally:latest` instead of building. That tag is the update. `docker compose pull` and `docker compose up -d` install it. A release also has a version tag, for example `ghcr.io/pixelwave/wally:2026.52.1`.

The container paints the overlay from its HTML, then dithers the picture for the frame.

## Frame

SEE FULL BUILD ON → [![MakerWorld](https://img.shields.io/badge/MakerWorld-pixelWAVE-00AE42?logo=bambulab&logoColor=white)](https://makerworld.com/en/models/3807186)

On the frame's setup page, **Wally address** is the site origin. Use `https://` and no path, for example `https://wally.example`. The frame checks in at `https://wally.example/api/device/report` and downloads the picture from `https://wally.example/wally`. **Wally password** is the portal password from Settings.

https://github.com/user-attachments/assets/6a7a451b-deaf-42b9-8ffa-4dedb33243df

## Firmware

Frame firmware and the USB installer stay in [pixelwave/wally-firmware](https://github.com/pixelwave/wally-firmware). The installer is [pixelwave.github.io/wally-firmware](https://pixelwave.github.io/wally-firmware/).

## License

WALLY is free software under the GNU Affero General Public License, version 3 only. See `LICENSE` and `COPYRIGHT`.

You can download it and run it for yourself. If you modify WALLY and let other people use that modified version over a network, the AGPL requires you to offer them the corresponding source.

Pictures, the library, and calendar feeds are your data. The license applies to the program, not to that data.

The corresponding source for an official container tag is the git tag that built it.

Contributions are welcome under `CLA.md`. See `CONTRIBUTING.md`.
