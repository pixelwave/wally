# Contributing

WALLY is licensed under the GNU AGPL version 3 only. A contribution is
accepted under `CLA.md`.

Open an issue or a pull request on https://github.com/pixelwave/wally.

Do not send passwords, calendar feeds, frame keys, or photographs of
people who have not agreed to be in the project. The pictures already
in `seed/pictures` are the default library. New sample pictures need
the same treatment: no location metadata, and rights you can grant.

The Docker service and the PHP webspace package should keep the same
portal behavior. A change to the picture, the library, or the frame
check-in belongs in both places. The container prepares today's picture
in a background thread. The webspace prepares it from `bin/cron.php`.
