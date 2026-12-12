<?php

declare(strict_types=1);

const WALLY_PANEL_W = 1200;
const WALLY_PANEL_H = 1600;
const WALLY_INKS = [
    [0, 0, 0, 0x0F],
    [255, 255, 255, 0x00],
    [255, 255, 0, 0x0B],
    [255, 0, 0, 0x06],
    [0, 0, 255, 0x0D],
    [0, 255, 0, 0x02],
];

function wally_today(?string $zone = null): string
{
    $name = $zone ?: wally_active_zone();
    try {
        $zone = new DateTimeZone($name);
    } catch (Exception) {
        $zone = new DateTimeZone("UTC");
    }
    return (new DateTimeImmutable("now", $zone))->format("Y-m-d");
}

function wally_active_zone(): string
{
    $frame = wally_latest_frame();
    $zone = wally_zone($frame["timezone"] ?? "");
    return $zone !== "" ? $zone : "UTC";
}

function wally_latest_frame(): array
{
    $row = wally_pdo()->query("SELECT * FROM frames ORDER BY last_poll DESC LIMIT 1")->fetch();
    return is_array($row) ? $row : [];
}

function wally_write_thumb(string $rawPath, string $thumbPath, ?array $style): void
{
    $framed = wally_frame_image($rawPath, $style, 300, 400);
    $temp = $thumbPath . ".tmp";
    imagejpeg($framed, $temp, 80);
    imagedestroy($framed);
    chmod($temp, 0600);
    rename($temp, $thumbPath);
}

function wally_write_preview(string $rawPath, string $previewPath, ?array $style): void
{
    $framed = wally_frame_image($rawPath, $style, WALLY_PANEL_W, WALLY_PANEL_H);
    $temp = $previewPath . ".tmp";
    imagejpeg($framed, $temp, 90);
    imagedestroy($framed);
    chmod($temp, 0600);
    rename($temp, $previewPath);
}

function wally_frame_image(string $path, ?array $style, int $width, int $height): GdImage
{
    $source = @imagecreatefromjpeg($path);
    if (!$source instanceof GdImage) {
        throw new RuntimeException("Could not read the picture");
    }
    $style = $style ?? [];
    $rotation = ((int) ($style["rotation"] ?? 0)) % 360;
    if ($rotation === 90 || $rotation === 180 || $rotation === 270) {
        $turned = imagerotate($source, -$rotation, 0);
        imagedestroy($source);
        $source = $turned instanceof GdImage ? $turned : $source;
    }
    if (($style["mirror"] ?? false) === true) {
        imageflip($source, IMG_FLIP_HORIZONTAL);
    }
    $scale = $style["scale"] ?? "cover";
    if (!in_array($scale, ["cover", "fit", "custom"], true)) {
        $scale = "cover";
    }
    $canvas = imagecreatetruecolor($width, $height);
    $background = imagecolorallocate($canvas, 255, 255, 255);
    imagefilledrectangle($canvas, 0, 0, $width, $height, $background);
    $sw = imagesx($source);
    $sh = imagesy($source);
    if ($scale === "fit") {
        $factor = min($width / $sw, $height / $sh);
        $dw = max(1, (int) round($sw * $factor));
        $dh = max(1, (int) round($sh * $factor));
        imagecopyresampled($canvas, $source, (int) (($width - $dw) / 2), (int) (($height - $dh) / 2), 0, 0, $dw, $dh, $sw, $sh);
    } elseif ($scale === "custom") {
        $factor = $width / WALLY_PANEL_W;
        $zoom = (float) ($style["zoom"] ?? 1) * $factor;
        $dw = max(1, (int) round($sw * $zoom));
        $dh = max(1, (int) round($sh * $zoom));
        $panX = (int) round(((float) ($style["panX"] ?? 0)) * $factor);
        $panY = (int) round(((float) ($style["panY"] ?? 0)) * $factor);
        imagecopyresampled($canvas, $source, $panX, $panY, 0, 0, $dw, $dh, $sw, $sh);
    } else {
        $factor = max($width / $sw, $height / $sh);
        $dw = max(1, (int) round($sw * $factor));
        $dh = max(1, (int) round($sh * $factor));
        $left = max(0, (int) (($dw - $width) / 2));
        $top = max(0, (int) (($dh - $height) / 2));
        $scaled = imagecreatetruecolor($dw, $dh);
        imagecopyresampled($scaled, $source, 0, 0, 0, 0, $dw, $dh, $sw, $sh);
        imagecopy($canvas, $scaled, 0, 0, $left, $top, $width, $height);
        imagedestroy($scaled);
    }
    imagedestroy($source);
    return $canvas;
}

function wally_nearest_ink(int $r, int $g, int $b): array
{
    $best = WALLY_INKS[0];
    $score = PHP_INT_MAX;
    foreach (WALLY_INKS as $ink) {
        $dr = $r - $ink[0];
        $dg = $g - $ink[1];
        $db = $b - $ink[2];
        $distance = $dr * $dr + $dg * $dg + $db * $db;
        if ($distance < $score) {
            $score = $distance;
            $best = $ink;
        }
    }
    return $best;
}

function wally_pack(GdImage $image): string
{
    $width = imagesx($image);
    $height = imagesy($image);
    if ($width !== WALLY_PANEL_W || $height !== WALLY_PANEL_H) {
        throw new RuntimeException("The frame file is 1200x1600");
    }
    $current = array_fill(0, $width, [0, 0, 0]);
    $next = array_fill(0, $width, [0, 0, 0]);
    $sprites = [];
    for ($y = 0; $y < $height; $y++) {
        $rowNext = array_fill(0, $width, [0, 0, 0]);
        for ($x = 0; $x < $width; $x++) {
            $color = imagecolorat($image, $x, $y);
            $r = max(0, min(255, (($color >> 16) & 255) + $current[$x][0]));
            $g = max(0, min(255, (($color >> 8) & 255) + $current[$x][1]));
            $b = max(0, min(255, ($color & 255) + $current[$x][2]));
            $ink = wally_nearest_ink($r, $g, $b);
            $sprites[] = $ink[3];
            $er = $r - $ink[0];
            $eg = $g - $ink[1];
            $eb = $b - $ink[2];
            if ($x + 1 < $width) {
                $current[$x + 1][0] += intdiv($er * 7, 16);
                $current[$x + 1][1] += intdiv($eg * 7, 16);
                $current[$x + 1][2] += intdiv($eb * 7, 16);
            }
            if ($x - 1 >= 0) {
                $rowNext[$x - 1][0] += intdiv($er * 3, 16);
                $rowNext[$x - 1][1] += intdiv($eg * 3, 16);
                $rowNext[$x - 1][2] += intdiv($eb * 3, 16);
            }
            $rowNext[$x][0] += intdiv($er * 5, 16);
            $rowNext[$x][1] += intdiv($eg * 5, 16);
            $rowNext[$x][2] += intdiv($eb * 5, 16);
            if ($x + 1 < $width) {
                $rowNext[$x + 1][0] += intdiv($er * 1, 16);
                $rowNext[$x + 1][1] += intdiv($eg * 1, 16);
                $rowNext[$x + 1][2] += intdiv($eb * 1, 16);
            }
        }
        $current = $rowNext;
    }
    $packed = "";
    $count = count($sprites);
    for ($i = 0; $i < $count; $i += 2) {
        $packed .= chr((($sprites[$i] & 0x0F) << 4) | ($sprites[$i + 1] & 0x0F));
    }
    if (strlen($packed) !== 960000) {
        throw new RuntimeException("packed size");
    }
    $header = pack("a4vvVCa3", "W6P1", WALLY_PANEL_W, WALLY_PANEL_H, 960000, 1, "\0\0\0");
    return $header . gzcompress($packed, 9);
}

function wally_font(): string
{
    $path = wally_root() . "/fonts/DejaVuSans.ttf";
    return is_file($path) ? $path : "";
}

function wally_paint_notes(GdImage $image, string $day, array $forecast, array $events): void
{
    $font = wally_font();
    $band = imagecolorallocatealpha($image, 255, 255, 255, 40);
    imagefilledrectangle($image, 30, 1370, 1170, 1570, $band);
    $ink = imagecolorallocate($image, 27, 36, 42);
    $line = $day;
    if (($forecast["high"] ?? "") !== "") {
        $line .= "   " . $forecast["high"];
    }
    if (($forecast["rain"] ?? "") !== "") {
        $line .= "   " . $forecast["rain"];
    }
    $lines = [$line];
    foreach (array_slice($events, 0, 3) as $event) {
        $text = trim(($event[0] ?? "") . " " . ($event[1] ?? ""));
        if ($text !== "") {
            $lines[] = $text;
        }
    }
    $y = 1420;
    foreach ($lines as $text) {
        $text = preg_replace("/[^\\x20-\\x7E]/", "", $text) ?? "";
        if ($font !== "") {
            imagettftext($image, 28, 0, 60, $y, $ink, $font, substr($text, 0, 48));
        } else {
            imagestring($image, 5, 60, $y - 20, substr($text, 0, 48), $ink);
        }
        $y += 46;
    }
}

function wally_fetch(string $url, int $limit, int $timeout = 12): string
{
    $handle = curl_init($url);
    if ($handle === false) {
        throw new RuntimeException("Could not fetch");
    }
    curl_setopt_array($handle, [
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_FOLLOWLOCATION => false,
        CURLOPT_TIMEOUT => $timeout,
        CURLOPT_PROTOCOLS => CURLPROTO_HTTPS,
        CURLOPT_USERAGENT => "Wally",
    ]);
    $body = curl_exec($handle);
    $status = (int) curl_getinfo($handle, CURLINFO_RESPONSE_CODE);
    curl_close($handle);
    if (!is_string($body) || $status < 200 || $status >= 300 || strlen($body) > $limit) {
        throw new RuntimeException("Could not fetch");
    }
    return $body;
}

function wally_fetch_github(string $url, int $limit): string
{
    $allowed = ["github.com", "objects.githubusercontent.com", "release-assets.githubusercontent.com"];
    $current = $url;
    for ($hop = 0; $hop < 4; $hop++) {
        $host = parse_url($current, PHP_URL_HOST);
        if (!is_string($host) || !in_array(strtolower($host), $allowed, true)) {
            throw new RuntimeException("Could not fetch");
        }
        $handle = curl_init($current);
        if ($handle === false) {
            throw new RuntimeException("Could not fetch");
        }
        curl_setopt_array($handle, [
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_FOLLOWLOCATION => false,
            CURLOPT_HEADER => true,
            CURLOPT_TIMEOUT => 180,
            CURLOPT_PROTOCOLS => CURLPROTO_HTTPS,
            CURLOPT_USERAGENT => "Wally",
        ]);
        $response = curl_exec($handle);
        $status = (int) curl_getinfo($handle, CURLINFO_RESPONSE_CODE);
        $headerSize = (int) curl_getinfo($handle, CURLINFO_HEADER_SIZE);
        curl_close($handle);
        if (!is_string($response)) {
            throw new RuntimeException("Could not fetch");
        }
        $headers = substr($response, 0, $headerSize);
        $body = substr($response, $headerSize);
        if ($status >= 300 && $status < 400 && preg_match("/^Location:\\s*(\\S+)/mi", $headers, $match)) {
            $current = $match[1];
            continue;
        }
        if ($status < 200 || $status >= 300 || strlen($body) > $limit) {
            throw new RuntimeException("Could not fetch");
        }
        return $body;
    }
    throw new RuntimeException("Could not fetch");
}

function wally_forecast(string $day): array
{
    $portal = json_decode(wally_meta("portal") ?? "", true);
    $lat = is_array($portal) ? ($portal["latitude"] ?? null) : null;
    $lon = is_array($portal) ? ($portal["longitude"] ?? null) : null;
    $zone = is_array($portal) ? wally_zone($portal["placeTimezone"] ?? "") : "";
    if (!is_numeric($lat) || !is_numeric($lon)) {
        $lat = 40.7831;
        $lon = -73.9712;
        $zone = "America/New_York";
    }
    if ($zone === "") {
        $zone = "UTC";
    }
    $query = http_build_query([
        "latitude" => $lat,
        "longitude" => $lon,
        "timezone" => $zone,
        "forecast_days" => 7,
        "daily" => "weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max",
    ]);
    try {
        $payload = json_decode(wally_fetch(WALLY_OPEN_METEO . "?" . $query, 200000), true);
    } catch (RuntimeException) {
        return ["city" => "", "high" => "", "low" => "", "rain" => "", "condition" => "", "days" => []];
    }
    $daily = is_array($payload) ? ($payload["daily"] ?? []) : [];
    $dates = $daily["time"] ?? [];
    $index = array_search($day, $dates, true);
    if ($index === false) {
        return ["city" => "", "high" => "", "low" => "", "rain" => "", "condition" => "", "days" => []];
    }
    $high = $daily["temperature_2m_max"][$index] ?? null;
    $low = $daily["temperature_2m_min"][$index] ?? null;
    $rain = $daily["precipitation_probability_max"][$index] ?? null;
    $code = $daily["weather_code"][$index] ?? null;
    $city = is_array($portal) ? wally_text($portal["city"] ?? "", 120) : "";
    $date = new DateTimeImmutable($day);
    $days = [];
    foreach ([1, 2, 3] as $offset) {
        $slot = $index + $offset;
        $later = $date->modify("+{$offset} day");
        $days[] = [
            "weekday" => wally_weekday($later, true),
            "temp" => wally_degrees($daily["temperature_2m_max"][$slot] ?? null),
            "rain" => wally_percent($daily["precipitation_probability_max"][$slot] ?? null),
            "condition" => wally_condition($daily["weather_code"][$slot] ?? null),
        ];
    }
    return [
        "city" => $city,
        "high" => wally_degrees($high),
        "low" => wally_degrees($low),
        "rain" => wally_percent($rain),
        "condition" => wally_condition($code),
        "days" => $days,
    ];
}

function wally_degrees(mixed $value): string
{
    return is_numeric($value) ? ((string) (int) round((float) $value)) . "°" : "";
}

function wally_percent(mixed $value): string
{
    return is_numeric($value) ? ((string) (int) round((float) $value)) . "%" : "";
}

function wally_condition(mixed $code): string
{
    if (!is_numeric($code)) {
        return "";
    }
    $code = (int) $code;
    if ($code === 0) {
        return "Clear";
    }
    if ($code === 1) {
        return "Mainly clear";
    }
    if ($code === 2) {
        return "Partly cloudy";
    }
    if ($code === 3) {
        return "Overcast";
    }
    if ($code <= 48) {
        return "Fog";
    }
    if ($code <= 57) {
        return "Drizzle";
    }
    if ($code <= 67) {
        return "Rain";
    }
    if ($code <= 77) {
        return "Snow";
    }
    if ($code <= 82) {
        return "Showers";
    }
    if ($code <= 86) {
        return "Snow showers";
    }
    return "Thunder";
}

function wally_weekday(DateTimeImmutable $date, bool $short = false): string
{
    $names = $short
        ? ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]
        : ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
    return $names[(int) $date->format("w")];
}

function wally_month(DateTimeImmutable $date): string
{
    $names = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
    return $names[(int) $date->format("n") - 1];
}

function wally_events(string $day, string $zone): array
{
    $url = trim((string) wally_meta("calendar_url"));
    if ($url === "") {
        $date = new DateTimeImmutable($day);
        $samples = ["Gallery walk", "Studio visit", "Paper delivery", "Client review", "Print check", "Opening", "Market"];
        $index = (int) $date->format("w");
        return [["10:00", $samples[$index]]];
    }
    try {
        $ics = wally_fetch(wally_public_url($url), 1500000);
    } catch (Throwable) {
        return [];
    }
    $events = [];
    $blocks = preg_split("/BEGIN:VEVENT/i", $ics) ?: [];
    array_shift($blocks);
    foreach ($blocks as $block) {
        $end = stripos($block, "END:VEVENT");
        $body = $end === false ? $block : substr($block, 0, $end);
        if (!preg_match("/DTSTART[^:]*:([0-9]{8})/", $body, $match)) {
            continue;
        }
        if ($match[1] !== str_replace("-", "", $day)) {
            continue;
        }
        $title = "Appointment";
        if (preg_match("/SUMMARY:(.+)/", $body, $summary)) {
            $title = wally_text(trim($summary[1]), 80);
        }
        $time = "";
        if (preg_match("/DTSTART[^:]*:(\\d{8})T(\\d{2})(\\d{2})/", $body, $clock)) {
            $time = $clock[2] . ":" . $clock[3];
        }
        $events[] = [$time, $title !== "" ? $title : "Appointment"];
        if (count($events) >= 3) {
            break;
        }
    }
    return $events;
}

function wally_signature(string $day): ?string
{
    $library = wally_library();
    $imageId = $library["assigned"][$day] ?? "";
    if (!is_string($imageId) || $imageId === "" || in_array($imageId, $library["trashed"], true)) {
        return null;
    }
    $picture = null;
    foreach ($library["pictures"] as $item) {
        if (($item["id"] ?? "") === $imageId) {
            $picture = $item;
            break;
        }
    }
    if (!is_array($picture)) {
        return null;
    }
    $path = wally_data() . "/raw/{$imageId}.jpg";
    if (!is_file($path)) {
        return null;
    }
    $stat = stat($path);
    $forecast = wally_forecast($day);
    $payload = json_encode([
        "image" => $imageId,
        "style" => $picture["style"] ?? null,
        "size" => $stat["size"] ?? 0,
        "mtime" => $stat["mtime"] ?? 0,
        "overlay" => $library["overlay"],
        "forecast" => $forecast,
        "events" => wally_events($day, wally_active_zone()),
        "dither" => "spectra6",
        "painter" => "tiles",
    ]);
    return hash("sha256", (string) $payload);
}

function wally_ensure_py(): string
{
    $root = wally_root();
    $python = $root . "/pyenv/bin/python";
    if (!is_file($python)) {
        exec("python3 -m venv " . escapeshellarg($root . "/pyenv"), $output, $code);
        if ($code !== 0 || !is_file($python)) {
            throw new RuntimeException("Could not create the dither environment");
        }
        exec(escapeshellarg($python) . " -m pip install --disable-pip-version-check pillow", $output, $code);
        if ($code !== 0) {
            throw new RuntimeException("Could not install Pillow");
        }
    }
    $binary = $root . "/py/wally-dither";
    $source = $root . "/py/wally_dither.c";
    if (!is_file($binary) || (is_file($source) && filemtime($binary) < filemtime($source))) {
        exec("gcc -O3 -o " . escapeshellarg($binary) . " " . escapeshellarg($source) . " -lm", $output, $code);
        if ($code !== 0 || !is_file($binary)) {
            throw new RuntimeException("Could not build the dither");
        }
        chmod($binary, 0705);
    }
    return $python;
}

function wally_pack_lab(string $jpeg, ?array $style, string $w6p, string $thumb, array $notes): void
{
    $work = wally_data() . "/update";
    if (!is_dir($work)) {
        mkdir($work, 0700, true);
    }
    $styleFile = $work . "/style.json";
    $notesFile = $work . "/notes.json";
    $stylePayload = is_array($style) && $style !== [] ? $style : new stdClass();
    file_put_contents($styleFile, json_encode($stylePayload));
    file_put_contents($notesFile, json_encode($notes));
    $python = wally_ensure_py();
    $command = escapeshellarg($python) . " " . escapeshellarg(wally_root() . "/py/pack_frame.py") . " "
        . escapeshellarg($jpeg) . " " . escapeshellarg($styleFile) . " " . escapeshellarg($notesFile) . " "
        . escapeshellarg($w6p) . " " . escapeshellarg($thumb) . " 2>&1";
    exec($command, $output, $code);
    if ($code !== 0 || !is_file($w6p)) {
        throw new RuntimeException("The lab dither did not pack the picture");
    }
    chmod($w6p, 0600);
    if (is_file($thumb)) {
        chmod($thumb, 0600);
    }
}

function wally_prepare_now(): void
{
    wally_meta_set("needs_prepare", "1");
    if (function_exists("set_time_limit")) {
        set_time_limit(120);
    }
    try {
        wally_prepare(false);
    } catch (Throwable) {
        // The five-minute cron retries while the flag stays set.
    }
}

function wally_prepare(bool $force = false): void
{
    $zone = wally_active_zone();
    $today = wally_today($zone);
    wally_apply_plan($today);
    $signature = wally_signature($today);
    $packedPath = wally_data() . "/prepared/today.w6p";
    $stampPath = wally_data() . "/prepared/stamp.json";
    $stamp = is_file($stampPath) ? json_decode((string) file_get_contents($stampPath), true) : [];
    if (!$force && is_array($stamp) && ($stamp["sig"] ?? "") === $signature && is_file($packedPath)) {
        wally_meta_set("needs_prepare", "0");
        return;
    }
    if ($signature === null) {
        return;
    }
    $library = wally_library();
    $imageId = $library["assigned"][$today];
    $style = null;
    foreach ($library["pictures"] as $item) {
        if (($item["id"] ?? "") === $imageId) {
            $style = $item["style"] ?? null;
        }
    }
    $raw = wally_data() . "/raw/{$imageId}.jpg";
    $thumb = wally_data() . "/assembled/{$today}.jpg";
    if (!is_dir(dirname($thumb))) {
        mkdir(dirname($thumb), 0700, true);
    }
    if (!is_dir(dirname($packedPath))) {
        mkdir(dirname($packedPath), 0700, true);
    }
    $forecast = wally_forecast($today);
    $events = wally_events($today, $zone);
    $overlay = is_array($library["overlay"] ?? null) ? $library["overlay"] : [];
    $forcedOn = in_array($imageId, $library["overlayOn"] ?? [], true);
    $forcedOff = in_array($imageId, $library["overlayOff"] ?? [], true);
    $overlayOn = $forcedOn || ((($overlay["enabled"] ?? true) !== false) && !$forcedOff);
    $when = new DateTimeImmutable($today);
    $html = is_string($overlay["html"] ?? null) ? $overlay["html"] : "";
    $notes = [
        "enabled" => $overlayOn,
        "template" => wally_text($overlay["templateId"] ?? "tiles", 40),
        "night" => str_contains($html, 'class="tiles is-night"') || str_contains($html, "class='tiles is-night'"),
        "weekday" => wally_weekday($when),
        "day" => $when->format("j"),
        "month" => wally_month($when),
        "year" => $when->format("Y"),
        "city" => $forecast["city"] ?? "",
        "high" => $forecast["high"] ?? "",
        "low" => $forecast["low"] ?? "",
        "rain" => $forecast["rain"] ?? "",
        "condition" => $forecast["condition"] ?? "",
        "events" => $events,
        "forecast" => $forecast["days"] ?? [],
    ];
    wally_pack_lab($raw, is_array($style) ? $style : null, $packedPath, $thumb, $notes);
    $packedSize = filesize($packedPath);
    file_put_contents($stampPath, json_encode([
        "date" => $today,
        "zone" => $zone,
        "sig" => $signature,
        "image" => $imageId,
        "bytes" => $packedSize,
    ]));
    $built = wally_pdo()->prepare(
        "INSERT INTO assemblies (day, picture_id, built_at) VALUES (?, ?, ?)
         ON DUPLICATE KEY UPDATE picture_id = VALUES(picture_id), built_at = VALUES(built_at)"
    );
    $built->execute([$today, $imageId, gmdate("c")]);
    wally_meta_set("needs_prepare", "0");
    wally_purge_week($today);
}

function wally_purge_week(string $today): void
{
    $monday = wally_week_start($today);
    $dir = wally_data() . "/assembled";
    if (!is_dir($dir)) {
        return;
    }
    foreach (scandir($dir) ?: [] as $name) {
        if (preg_match("/^(\\d{4}-\\d{2}-\\d{2})\\.jpg$/", $name, $match) && $match[1] < $monday) {
            $path = $dir . "/" . $name;
            if (wally_inside($path)) {
                unlink($path);
            }
        }
    }
}

function wally_due(DateTimeImmutable $now): bool
{
    if (wally_meta("needs_prepare") === "1") {
        return true;
    }
    $frame = wally_latest_frame();
    $pull = is_string($frame["update_time"] ?? null) ? $frame["update_time"] : "01:00";
    if (!preg_match("/^([01]\\d|2[0-3]):00$/", $pull)) {
        $pull = "01:00";
    }
    $pullAt = new DateTimeImmutable($now->format("Y-m-d") . " " . $pull, $now->getTimezone());
    if ($pullAt <= $now) {
        $pullAt = $pullAt->modify("+1 day");
    }
    $assembleAt = $pullAt->modify("-10 minutes");
    if ($now >= $assembleAt && $now < $pullAt) {
        return true;
    }
    $packed = wally_data() . "/prepared/today.w6p";
    $stamp = wally_data() . "/prepared/stamp.json";
    $saved = is_file($stamp) ? json_decode((string) file_get_contents($stamp), true) : [];
    $today = $now->format("Y-m-d");
    if (!is_file($packed) || !is_array($saved) || ($saved["date"] ?? "") !== $today) {
        return true;
    }
    return ($saved["sig"] ?? "") !== wally_signature($today);
}

function wally_cache_firmware(): void
{
    $checked = (int) (wally_meta("firmware_checked") ?? "0");
    if ($checked > time() - 300 && is_dir(wally_data() . "/firmware")) {
        return;
    }
    try {
        $body = wally_fetch("https://api.github.com/repos/pixelwave/wally-firmware/releases?per_page=20", 1000000, 20);
    } catch (RuntimeException) {
        return;
    }
    $releases = json_decode($body, true);
    if (!is_array($releases)) {
        return;
    }
    $best = "";
    $bestParts = [];
    foreach ($releases as $release) {
        if (!is_array($release) || !empty($release["draft"]) || !empty($release["prerelease"])) {
            continue;
        }
        $tag = (string) ($release["tag_name"] ?? "");
        if (!preg_match("/^\\d+\\.\\d+\\.\\d+$/", $tag)) {
            continue;
        }
        $parts = array_map("intval", explode(".", $tag));
        if ($best === "" || $parts > $bestParts) {
            $best = $tag;
            $bestParts = $parts;
        }
    }
    wally_meta_set("firmware_checked", (string) time());
    if ($best === "") {
        return;
    }
    $folder = wally_data() . "/firmware/" . $best;
    $binary = $folder . "/wally.ota.bin";
    $digest = $folder . "/wally.ota.md5";
    if (is_file($binary) && is_file($digest) && preg_match("/^[0-9a-f]{32}$/", trim((string) file_get_contents($digest)))) {
        wally_meta_set("available_firmware", $best);
        return;
    }
    if (!is_dir($folder)) {
        mkdir($folder, 0700, true);
    }
    $base = "https://github.com/pixelwave/wally-firmware/releases/download/{$best}/";
    try {
        file_put_contents($binary . ".part", wally_fetch_github($base . "wally.ota.bin", 12000000));
        rename($binary . ".part", $binary);
        $md5 = strtolower(trim(wally_fetch_github($base . "wally.ota.md5", 128)));
        if (preg_match("/^[0-9a-f]{32}/", $md5, $match)) {
            file_put_contents($digest, $match[0]);
            wally_meta_set("available_firmware", $best);
        }
    } catch (RuntimeException) {
        @unlink($binary . ".part");
    }
}

function wally_cron(): void
{
    $zoneName = wally_active_zone();
    try {
        $zone = new DateTimeZone($zoneName);
    } catch (Exception) {
        $zone = new DateTimeZone("UTC");
    }
    $now = new DateTimeImmutable("now", $zone);
    if (wally_due($now)) {
        wally_prepare(false);
    }
    wally_cache_firmware();
}
