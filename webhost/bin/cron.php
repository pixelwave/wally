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

wally_cron();
