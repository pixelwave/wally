<?php

declare(strict_types=1);

require dirname(__DIR__) . "/src/bootstrap.php";
require dirname(__DIR__) . "/src/library.php";
require dirname(__DIR__) . "/src/prepare.php";
require dirname(__DIR__) . "/src/frame.php";
require dirname(__DIR__) . "/src/update.php";

wally_adopt_frame_look();

$path = parse_url((string) ($_SERVER["REQUEST_URI"] ?? "/"), PHP_URL_PATH);
$path = is_string($path) ? $path : "/";
$method = (string) ($_SERVER["REQUEST_METHOD"] ?? "GET");

try {
    wally_route($method, $path);
} catch (InvalidArgumentException $error) {
    wally_json(400, ["ok" => false, "error" => $error->getMessage()]);
} catch (Throwable) {
    wally_json(500, ["ok" => false]);
}

function wally_route(string $method, string $path): never
{
    if ($path === "/api/login" && $method === "POST") {
        $ip = wally_client_ip();
        if (wally_login_blocked($ip)) {
            wally_json(429, ["ok" => false]);
        }
        $data = wally_read_json(4000) ?? [];
        $password = $data["password"] ?? null;
        if (!is_string($password) || strlen($password) > 128 || !wally_same($password, wally_password())) {
            wally_login_failed($ip);
            wally_json(401, ["ok" => false]);
        }
        wally_login_ok($ip);
        wally_start_session();
        wally_json(200, ["ok" => true]);
    }

    if ($path === "/api/password" && $method === "POST") {
        wally_require_session();
        $data = wally_read_json(4000) ?? [];
        $current = $data["current"] ?? "";
        $next = $data["next"] ?? "";
        if (!is_string($current) || !is_string($next) || !wally_same($current, wally_password())) {
            wally_json(403, ["ok" => false, "error" => "current"]);
        }
        $next = trim($next);
        if ($next === "" || strlen($next) > 128 || !preg_match("/^\\P{C}+$/u", $next)) {
            wally_json(400, ["ok" => false, "error" => "next"]);
        }
        wally_save_password($next);
        wally_json(200, ["ok" => true]);
    }

    if ($path === "/library.json" && $method === "GET") {
        wally_require_session();
        wally_json(200, wally_library());
    }
    if ($path === "/library.json" && $method === "PUT") {
        wally_require_session();
        $data = wally_read_json(1000000);
        if (!is_array($data)) {
            wally_json(400, ["ok" => false]);
        }
        wally_save_library($data);
        wally_meta_set("needs_prepare", "1");
        wally_json(200, wally_library());
    }
    if ($path === "/library.json" && $method === "POST") {
        wally_require_session();
        $data = wally_read_json(4000) ?? [];
        wally_meta_set("random_if_empty", ($data["randomIfEmpty"] ?? false) === true ? "1" : "0");
        wally_meta_set("auto_populate", ($data["autoPopulate"] ?? false) === true ? "1" : "0");
        wally_apply_plan(wally_today());
        wally_meta_set("needs_prepare", "1");
        wally_json(200, wally_library());
    }

    if (preg_match("#^/api/images/([A-Za-z0-9_-]{1,80})$#", $path, $match)) {
        wally_require_session();
        $imageId = $match[1];
        if ($method === "PUT") {
            $body = wally_read_body(8000000);
            if (!is_string($body)) {
                wally_json(400, ["ok" => false]);
            }
            wally_json(200, wally_store_upload($imageId, $body));
        }
        if ($method === "DELETE") {
            wally_delete_files($imageId);
            $statement = wally_pdo()->prepare("DELETE FROM pictures WHERE id = ?");
            $statement->execute([$imageId]);
            wally_meta_set("needs_prepare", "1");
            http_response_code(204);
            exit;
        }
    }

    if ($path === "/api/device" && $method === "GET") {
        wally_require_session();
        $row = wally_latest_frame();
        wally_json(200, $row === [] ? ["ok" => true] : wally_public_frame($row));
    }
    if ($path === "/api/device" && $method === "DELETE") {
        wally_require_session();
        $row = wally_latest_frame();
        if (isset($row["id"])) {
            $statement = wally_pdo()->prepare("DELETE FROM frames WHERE id = ?");
            $statement->execute([$row["id"]]);
        }
        wally_json(200, ["ok" => true]);
    }
    if ($path === "/api/device/report" && $method === "POST") {
        if (!wally_authorized()) {
            wally_json(401, ["ok" => false]);
        }
        $data = wally_read_json(8000);
        if (!is_array($data)) {
            wally_json(400, ["ok" => false]);
        }
        wally_json(200, wally_checkin($data));
    }
    if ($path === "/api/device/schedule" && $method === "POST") {
        wally_require_session();
        $data = wally_read_json(4000) ?? [];
        $time = wally_text($data["updateTime"] ?? "", 5);
        if (!preg_match("/^([01]\\d|2[0-3]):00$/", $time)) {
            wally_json(400, ["ok" => false]);
        }
        $row = wally_latest_frame();
        if (!isset($row["id"])) {
            wally_json(409, ["ok" => false]);
        }
        $zone = array_key_exists("timezone", $data) ? wally_zone($data["timezone"]) : (string) ($row["timezone"] ?? "");
        if (array_key_exists("timezone", $data) && $zone === "") {
            wally_json(400, ["ok" => false]);
        }
        $statement = wally_pdo()->prepare(
            "UPDATE frames SET update_time = ?, timezone = ?, schedule_pending = 1, timezone_pending = ? WHERE id = ?"
        );
        $statement->execute([$time, $zone !== "" ? $zone : null, array_key_exists("timezone", $data) ? 1 : (int) $row["timezone_pending"], $row["id"]]);
        wally_meta_set("needs_prepare", "1");
        wally_json(200, ["ok" => true]);
    }
    if ($path === "/api/device/firmware" && $method === "POST") {
        wally_require_session();
        $data = wally_read_json(4000) ?? [];
        $row = wally_latest_frame();
        if (!isset($row["id"])) {
            wally_json(409, ["ok" => false]);
        }
        $auto = array_key_exists("autoUpdate", $data) ? ($data["autoUpdate"] === true ? 1 : 0) : (int) $row["auto_update"];
        $manual = array_key_exists("updateFirmware", $data) ? ($data["updateFirmware"] === true ? 1 : 0) : (int) $row["firmware_update"];
        $statement = wally_pdo()->prepare("UPDATE frames SET auto_update = ?, firmware_update = ? WHERE id = ?");
        $statement->execute([$auto, $manual, $row["id"]]);
        wally_json(200, ["ok" => true]);
    }
    if ($path === "/api/device/debug" && $method === "POST") {
        wally_require_session();
        $data = wally_read_json(4000) ?? [];
        if (!is_bool($data["debug"] ?? null)) {
            wally_json(400, ["ok" => false]);
        }
        wally_meta_set("debug", $data["debug"] ? "1" : "0");
        wally_json(200, ["ok" => true, "debug" => $data["debug"]]);
    }

    if ($path === "/wally" || $path === "/api/device/image") {
        if (!wally_authorized()) {
            http_response_code(401);
            header("WWW-Authenticate: Basic realm=\"Wally\"");
            header("Content-Type: text/plain; charset=utf-8");
            echo "Unauthorized\n";
            exit;
        }
        $file = wally_data() . "/prepared/today.w6p";
        if (!is_file($file)) {
            http_response_code(404);
            exit;
        }
        $body = (string) file_get_contents($file);
        header("Content-Type: application/octet-stream");
        header("Wally-Packing: w6p");
        header("Wally-Width: 1200");
        header("Wally-Height: 1600");
        header("Cache-Control: no-store");
        header('ETag: "' . hash("sha256", $body) . '"');
        header("Content-Length: " . strlen($body));
        echo $body;
        exit;
    }

    if ($path === "/api/device/ota.bin" || $path === "/api/device/ota.md5") {
        $tag = wally_meta("available_firmware") ?? "";
        $name = $path === "/api/device/ota.bin" ? "wally.ota.bin" : "wally.ota.md5";
        $file = wally_data() . "/firmware/{$tag}/{$name}";
        if (!preg_match("/^\\d+\\.\\d+\\.\\d+$/", $tag) || !is_file($file) || !wally_inside($file)) {
            http_response_code(404);
            exit;
        }
        header("Content-Type: " . ($name === "wally.ota.md5" ? "text/plain" : "application/octet-stream"));
        header("Cache-Control: no-store");
        readfile($file);
        exit;
    }

    if ($path === "/api/calendar" && $method === "GET") {
        wally_require_session();
        $url = wally_meta("calendar_url") ?? "";
        wally_json(200, ["ok" => true, "configured" => $url !== "", "url" => $url, "events" => []]);
    }
    if ($path === "/api/calendar" && $method === "POST") {
        wally_require_session();
        $data = wally_read_json(4000) ?? [];
        $url = trim((string) ($data["url"] ?? ""));
        if ($url === "") {
            wally_meta_set("calendar_url", "");
        } else {
            wally_meta_set("calendar_url", wally_public_url($url));
        }
        wally_meta_set("needs_prepare", "1");
        wally_json(200, ["ok" => true, "configured" => $url !== "", "url" => wally_meta("calendar_url") ?? ""]);
    }
    if ($path === "/api/weather" && $method === "GET") {
        wally_require_session();
        wally_json(200, ["ok" => true, "url" => wally_meta("weather_url") ?: WALLY_OPEN_METEO]);
    }
    if ($path === "/api/weather" && $method === "POST") {
        wally_require_session();
        $data = wally_read_json(4000) ?? [];
        $url = trim((string) ($data["url"] ?? ""));
        if ($url === "") {
            $url = WALLY_OPEN_METEO;
        }
        $parts = parse_url($url);
        if (($parts["scheme"] ?? "") !== "https" || ($parts["host"] ?? "") !== "api.open-meteo.com" || ($parts["path"] ?? "") !== "/v1/forecast") {
            wally_json(400, ["ok" => false, "error" => "Only the Open-Meteo forecast address is supported"]);
        }
        wally_meta_set("weather_url", WALLY_OPEN_METEO);
        wally_json(200, ["ok" => true, "url" => WALLY_OPEN_METEO]);
    }
    if ($path === "/api/portal" && ($method === "GET" || $method === "POST")) {
        wally_require_session();
        if ($method === "POST") {
            $data = wally_read_json(32000);
            if (!is_array($data)) {
                wally_json(400, ["ok" => false]);
            }
            $lat = $data["latitude"] ?? null;
            $lon = $data["longitude"] ?? null;
            $placed = is_numeric($lat) && is_numeric($lon) && $lat >= -90 && $lat <= 90 && $lon >= -180 && $lon <= 180;
            $record = [
                "location" => wally_text($data["location"] ?? "", 200),
                "locationName" => wally_text($data["locationName"] ?? "", 200),
                "city" => $placed ? wally_text($data["city"] ?? "", 120) : "",
                "region" => $placed ? wally_text($data["region"] ?? "", 120) : "",
                "country" => $placed ? wally_text($data["country"] ?? "", 120) : "",
                "latitude" => $placed ? (float) $lat : null,
                "longitude" => $placed ? (float) $lon : null,
                "placeTimezone" => $placed ? wally_zone($data["placeTimezone"] ?? "") : "",
                "hour12" => ($data["hour12"] ?? false) === true,
                "appearance" => in_array($data["appearance"] ?? "", ["auto", "day", "night"], true) ? $data["appearance"] : "day",
                "customColors" => [null, null, null],
                "tilesTone" => ($data["tilesTone"] ?? "") === "night" ? "night" : "day",
            ];
            $colors = is_array($data["customColors"] ?? null) ? $data["customColors"] : [];
            foreach ([0, 1, 2] as $index) {
                $color = $colors[$index] ?? null;
                $record["customColors"][$index] = is_string($color) && preg_match("/^#[0-9a-fA-F]{6}$/", $color) ? strtolower($color) : null;
            }
            wally_meta_set("portal", json_encode($record, JSON_UNESCAPED_SLASHES));
            wally_meta_set("needs_prepare", "1");
        }
        $stored = json_decode(wally_meta("portal") ?? "", true);
        wally_json(200, ["ok" => true, "stored" => is_array($stored), "portal" => is_array($stored) ? $stored : new stdClass()]);
    }
    if ($path === "/api/overlay-templates" && ($method === "GET" || $method === "POST")) {
        wally_require_session();
        if ($method === "POST") {
            $data = wally_read_json(1200000);
            $slots = is_array($data) ? ($data["templates"] ?? null) : null;
            if (!is_array($slots) || count($slots) !== 5) {
                wally_json(400, ["ok" => false, "error" => "The template list is not valid"]);
            }
            $clean = [];
            foreach ($slots as $slot) {
                if (!is_array($slot) || !str_starts_with((string) ($slot["id"] ?? ""), "custom-")) {
                    wally_json(400, ["ok" => false, "error" => "The template list is not valid"]);
                }
                $html = is_string($slot["html"] ?? null) ? $slot["html"] : "";
                if (strlen($html) > 200000) {
                    wally_json(400, ["ok" => false, "error" => "The template list is not valid"]);
                }
                $clean[] = [
                    "id" => wally_text($slot["id"], 80),
                    "name" => wally_text($slot["name"] ?? "", 80),
                    "description" => wally_text($slot["description"] ?? "", 200),
                    "html" => $html,
                ];
            }
            wally_meta_set("overlay_templates", json_encode($clean, JSON_UNESCAPED_SLASHES));
        }
        $saved = json_decode(wally_meta("overlay_templates") ?? "", true);
        wally_json(200, ["ok" => true, "stored" => is_array($saved), "templates" => is_array($saved) ? $saved : []]);
    }
    if ($path === "/api/assemble" && $method === "GET") {
        wally_require_session();
        wally_json(200, ["date" => wally_today(), "exists" => is_file(wally_data() . "/prepared/today.w6p")]);
    }
    if ($path === "/api/assemble" && $method === "POST") {
        wally_require_session();
        wally_meta_set("needs_prepare", "1");
        wally_json(200, ["ok" => true, "date" => wally_today()]);
    }
    if ($path === "/api/database" && $method === "GET") {
        wally_require_session();
        wally_json(200, wally_tables());
    }
    if ($path === "/api/health") {
        wally_json(200, ["ok" => true]);
    }
    if ($path === "/api/portal-release" && $method === "GET") {
        wally_require_session();
        wally_json(200, ["ok" => true] + wally_portal_release(false));
    }
    if ($path === "/api/portal-release" && $method === "POST") {
        wally_require_session();
        $data = wally_read_json(4000) ?? [];
        if (array_key_exists("autoUpdate", $data)) {
            wally_meta_set("portal_auto_update", $data["autoUpdate"] === true ? "1" : "0");
        }
        if (($data["update"] ?? false) === true) {
            $info = wally_portal_release(true);
            if ($info["available"] === "") {
                wally_json(409, ["ok" => false, "error" => "No newer portal release"]);
            }
            try {
                wally_install_portal_release($info["available"]);
            } catch (Throwable) {
                wally_json(500, ["ok" => false, "error" => "The portal update did not finish"]);
            }
        }
        wally_json(200, ["ok" => true] + wally_portal_release(false));
    }

    if (preg_match("#^/(raw|thumbs|previews|assembled)/([A-Za-z0-9_.-]{1,120})$#", $path, $match)) {
        wally_require_session();
        $file = wally_data() . "/" . $match[1] . "/" . $match[2];
        if (!is_file($file) || !wally_inside($file)) {
            http_response_code(404);
            exit;
        }
        header("Content-Type: image/jpeg");
        header("Cache-Control: no-cache");
        readfile($file);
        exit;
    }

    if ($path === "/frame.json" || $path === "/pill.json") {
        wally_require_session();
        $name = $path === "/frame.json" ? "frame.json" : "pill.json";
        $file = wally_data() . "/" . $name;
        if ($method === "PUT") {
            $data = wally_read_json(20000);
            if (!is_array($data)) {
                wally_json(400, ["ok" => false]);
            }
            file_put_contents($file, json_encode($data, JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES) . "\n");
            chmod($file, 0600);
            wally_json(200, $data);
        }
        if (!is_file($file) && $path === "/frame.json") {
            $file = wally_root() . "/../seed/frame.json";
            if (!is_file($file)) {
                $file = dirname(wally_root()) . "/seed/frame.json";
            }
        }
        if (!is_file($file)) {
            wally_json(200, $path === "/pill.json"
                ? ["alpha" => 70, "blur" => 15, "saturation" => 100, "icon" => 50, "iconHover" => 100]
                : ["frame" => ["color" => "#826b59", "grain" => true]]);
        }
        header("Content-Type: application/json; charset=utf-8");
        header("X-Wally-Stored: " . (str_starts_with(realpath($file) ?: "", realpath(wally_data()) ?: "missing") ? "1" : "0"));
        readfile($file);
        exit;
    }

    $index = __DIR__ . "/index.html";
    if (is_file($index)) {
        header("Content-Type: text/html; charset=utf-8");
        readfile($index);
        exit;
    }
    http_response_code(404);
    echo "Wally is not built yet.\n";
    exit;
}
