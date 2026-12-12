<?php

declare(strict_types=1);

if (PHP_SAPI !== "cli") {
    http_response_code(404);
    exit;
}

require dirname(__DIR__) . "/src/bootstrap.php";
require dirname(__DIR__) . "/src/library.php";
require dirname(__DIR__) . "/src/prepare.php";
require dirname(__DIR__) . "/src/frame.php";
require dirname(__DIR__) . "/src/update.php";

wally_adopt_frame_look();
wally_cron();
try {
    wally_portal_autoupdate();
} catch (Throwable $error) {
    fwrite(STDERR, "Portal update skipped: " . $error->getMessage() . "\n");
}
