<?php

declare(strict_types=1);

function wally_public_frame(array $row): array
{
    $report = [
        "name" => $row["name"],
        "id" => $row["id"],
        "battery" => (int) $row["battery"],
        "firmware" => $row["firmware"],
        "lastPoll" => $row["last_poll"],
        "autoUpdate" => (int) $row["auto_update"] === 1,
        "updateFirmware" => (int) $row["firmware_update"] === 1,
    ];
    foreach ([
        "update_time" => "updateTime",
        "timezone" => "timezone",
        "state" => "state",
        "ha_key" => "haKey",
        "ip" => "ip",
        "update_skipped" => "updateSkipped",
    ] as $column => $key) {
        if (!empty($row[$column])) {
            $report[$key] = $row[$column];
        }
    }
    if ((int) $row["schedule_pending"] === 1) {
        $report["schedulePending"] = true;
    }
    if ((int) $row["timezone_pending"] === 1) {
        $report["timezonePending"] = true;
    }
    return $report;
}

function wally_firmware_ok(mixed $value): string
{
    $text = wally_text($value, 32);
    return preg_match("/^\\d+\\.\\d+\\.\\d+$/", $text) ? $text : "";
}

function wally_checkin(array $data): array
{
    $name = wally_text($data["name"] ?? "", 80);
    $id = wally_id($data["id"] ?? "");
    $firmware = wally_firmware_ok($data["firmware"] ?? "");
    $battery = $data["battery"] ?? null;
    $whole = is_int($battery) || (is_float($battery) && $battery == (int) $battery) || (is_string($battery) && preg_match("/^\\d+$/", $battery));
    if ($name === "" || $id === "" || $firmware === "" || !$whole) {
        wally_json(400, ["ok" => false]);
    }
    $battery = max(0, min(100, (int) $battery));
    $previous = [];
    $statement = wally_pdo()->prepare("SELECT * FROM frames WHERE id = ?");
    $statement->execute([$id]);
    $row = $statement->fetch();
    if (is_array($row)) {
        $previous = wally_public_frame($row);
    }
    $sent = wally_text($data["updateTime"] ?? "", 5);
    $sentTime = preg_match("/^([01]\\d|2[0-3]):00$/", $sent) ? $sent : "";
    $sentZone = wally_zone($data["timezone"] ?? "");
    $storedTime = is_string($previous["updateTime"] ?? null) ? $previous["updateTime"] : "";
    $storedZone = is_string($previous["timezone"] ?? null) ? $previous["timezone"] : "";
    $pending = ($previous["schedulePending"] ?? false) === true && $storedTime !== "";
    $zonePending = ($previous["timezonePending"] ?? false) === true && $storedZone !== "";
    $updateTime = $sentTime !== "" ? $sentTime : $storedTime;
    $zone = $sentZone !== "" ? $sentZone : $storedZone;
    $override = [];
    if (($data["scheduleFromSetup"] ?? false) === true) {
        $pending = false;
        $zonePending = false;
    } else {
        if ($pending) {
            if ($sentTime === $storedTime) {
                $pending = false;
            } else {
                $updateTime = $storedTime;
                $override["updateTime"] = $storedTime;
            }
        }
        if ($zonePending) {
            if ($sentZone === $storedZone) {
                $zonePending = false;
            } else {
                $zone = $storedZone;
                $override["timezone"] = $storedZone;
            }
        }
    }
    $auto = array_key_exists("autoUpdate", $previous) ? (bool) $previous["autoUpdate"] : true;
    $manual = ($previous["updateFirmware"] ?? false) === true;
    $haKey = is_string($previous["haKey"] ?? null) ? $previous["haKey"] : "";
    if (array_key_exists("haKey", $data)) {
        $incoming = wally_text($data["haKey"], 300);
        if (preg_match("/^[A-Za-z0-9+\\/]{16,256}={0,2}$/", $incoming)) {
            $haKey = $incoming;
        }
    }
    $ip = is_string($previous["ip"] ?? null) ? $previous["ip"] : "";
    if (array_key_exists("ip", $data) && is_string($data["ip"]) && filter_var($data["ip"], FILTER_VALIDATE_IP)) {
        $ip = $data["ip"];
    }
    $state = is_string($previous["state"] ?? null) ? $previous["state"] : "";
    if (in_array($data["state"] ?? "", ["Online", "Offline"], true)) {
        $state = $data["state"];
    }
    $skipped = ($data["updateSkipped"] ?? "") === "battery" ? "battery" : "";
    $now = gmdate("c");
    $write = wally_pdo()->prepare(
        "INSERT INTO frames (id, name, battery, firmware, timezone, update_time, last_poll, schedule_pending, timezone_pending, auto_update, firmware_update, state, ha_key, ip, update_skipped, trace)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE name = VALUES(name), battery = VALUES(battery), firmware = VALUES(firmware), timezone = VALUES(timezone), update_time = VALUES(update_time), last_poll = VALUES(last_poll), schedule_pending = VALUES(schedule_pending), timezone_pending = VALUES(timezone_pending), auto_update = VALUES(auto_update), firmware_update = VALUES(firmware_update), state = VALUES(state), ha_key = VALUES(ha_key), ip = VALUES(ip), update_skipped = VALUES(update_skipped)"
    );
    $write->execute([
        $id, $name, $battery, $firmware,
        $zone !== "" ? $zone : null,
        $updateTime !== "" ? $updateTime : null,
        $now,
        $pending ? 1 : 0,
        $zonePending ? 1 : 0,
        $auto ? 1 : 0,
        $manual ? 1 : 0,
        $state !== "" ? $state : null,
        $haKey !== "" ? $haKey : null,
        $ip !== "" ? $ip : null,
        $skipped !== "" ? $skipped : null,
        null,
    ]);
    $payload = ["ok" => true, "autoUpdate" => $auto, "updateFirmware" => $manual, "time" => time(), "debug" => wally_meta("debug") === "1"];
    $available = wally_meta("available_firmware");
    if (is_string($available) && $available !== "") {
        $payload["availableFirmware"] = $available;
    }
    return $payload + $override;
}

function wally_tables(): array
{
    $spec = [
        "pictures" => ["pk" => ["id"], "ints" => ["sort_order", "trashed", "used"], "optional" => ["raw", "style_json"], "order" => "sort_order, id"],
        "assignments" => ["pk" => ["day"], "ints" => [], "optional" => [], "order" => "day"],
        "week_hold" => ["pk" => ["day"], "ints" => [], "optional" => [], "order" => "day"],
        "overlay_overrides" => ["pk" => ["picture_id"], "ints" => ["forced_on"], "optional" => [], "order" => "picture_id"],
        "assemblies" => ["pk" => ["day"], "ints" => [], "optional" => ["picture_id"], "order" => "day"],
        "meta" => ["pk" => ["k"], "ints" => [], "optional" => [], "order" => "k"],
        "frames" => ["pk" => ["id"], "ints" => ["battery", "schedule_pending", "timezone_pending", "auto_update", "firmware_update"], "optional" => ["timezone", "update_time", "state", "ha_key", "ip", "update_skipped", "trace"], "order" => "last_poll"],
        "frame_events" => ["pk" => ["id"], "ints" => ["id"], "optional" => ["frame_id", "at", "body"], "order" => "id DESC"],
    ];
    $tables = [];
    foreach ($spec as $name => $item) {
        $columns = [];
        $described = wally_pdo()->query("SHOW COLUMNS FROM {$name}");
        foreach ($described as $column) {
            $columns[] = $column["Field"];
        }
        $rows = wally_pdo()->query("SELECT * FROM {$name} ORDER BY {$item["order"]}")->fetchAll();
        $tables[] = [
            "name" => $name,
            "columns" => $columns,
            "primaryKey" => $item["pk"],
            "ints" => $item["ints"],
            "optional" => $item["optional"],
            "rows" => $rows,
        ];
    }
    return ["tables" => $tables];
}
