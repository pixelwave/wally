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

wally_ensure_py();

if (!function_exists("imagecreatetruecolor") || !function_exists("curl_init")) {
    fwrite(STDERR, "PHP needs the gd and curl extensions.\n");
    exit(1);
}

$schema = file_get_contents(dirname(__DIR__) . "/schema.sql");
if (!is_string($schema)) {
    fwrite(STDERR, "schema.sql is missing.\n");
    exit(1);
}
foreach (array_filter(array_map("trim", explode(";", $schema))) as $statement) {
    wally_pdo()->exec($statement);
}

$data = wally_data();
foreach (["raw", "thumbs", "previews", "assembled", "prepared", "firmware"] as $name) {
    if (!is_dir($data . "/" . $name)) {
        mkdir($data . "/" . $name, 0700, true);
    }
}

if (!is_file($data . "/portal.password")) {
    wally_save_password("wally");
}

$seed = dirname(__DIR__) . "/seed";
if (!is_dir($seed)) {
    $seed = dirname(__DIR__, 2) . "/seed";
}
$count = (int) wally_pdo()->query("SELECT COUNT(*) FROM pictures")->fetchColumn();
if ($count === 0 && is_file($seed . "/library.json")) {
    $library = json_decode((string) file_get_contents($seed . "/library.json"), true);
    if (is_array($library)) {
        foreach ($library["pictures"] as $picture) {
            if (!is_array($picture)) {
                continue;
            }
            $imageId = wally_id($picture["id"] ?? "");
            $source = $seed . "/pictures/{$imageId}.jpg";
            if ($imageId === "" || !is_file($source)) {
                continue;
            }
            copy($source, $data . "/raw/{$imageId}.jpg");
            chmod($data . "/raw/{$imageId}.jpg", 0600);
            $style = is_array($picture["style"] ?? null) ? $picture["style"] : null;
            wally_write_thumb($data . "/raw/{$imageId}.jpg", $data . "/thumbs/{$imageId}.jpg", $style);
            wally_write_preview($data . "/raw/{$imageId}.jpg", $data . "/previews/{$imageId}.jpg", $style);
        }
        wally_save_library($library);
        wally_meta_set("auto_populate", "1");
        wally_meta_set("random_if_empty", "0");
        wally_meta_set("seeded", "1");
        wally_apply_plan(wally_today());
    }
}

if (is_file($seed . "/frame.json") && !is_file($data . "/frame.json")) {
    copy($seed . "/frame.json", $data . "/frame.json");
}

fwrite(STDOUT, "Installed. Building today's frame.\n");
wally_prepare(true);
fwrite(STDOUT, "Ready. Sign in with the password wally, then change it.\n");
