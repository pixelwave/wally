<?php

declare(strict_types=1);

function wally_library(): array
{
    $pdo = wally_pdo();
    $pictures = [];
    $order = [];
    $used = [];
    $trashed = [];
    foreach ($pdo->query("SELECT * FROM pictures ORDER BY sort_order, id") as $row) {
        $item = ["id" => $row["id"], "name" => $row["name"], "src" => $row["src"]];
        if ($row["raw"]) {
            $item["raw"] = $row["raw"];
        }
        if ($row["style_json"]) {
            $style = json_decode($row["style_json"], true);
            if (is_array($style)) {
                $item["style"] = $style;
            }
        }
        $pictures[] = $item;
        $order[] = $row["id"];
        if ((int) $row["used"] === 1) {
            $used[] = $row["id"];
        }
        if ((int) $row["trashed"] === 1) {
            $trashed[] = $row["id"];
        }
    }
    $assigned = [];
    foreach ($pdo->query("SELECT day, picture_id FROM assignments ORDER BY day") as $row) {
        $assigned[$row["day"]] = $row["picture_id"];
    }
    $hold = [];
    foreach ($pdo->query("SELECT day, picture_id FROM week_hold ORDER BY day") as $row) {
        $hold[$row["day"]] = $row["picture_id"];
    }
    $on = [];
    $off = [];
    foreach ($pdo->query("SELECT picture_id, forced_on FROM overlay_overrides") as $row) {
        if ((int) $row["forced_on"] === 1) {
            $on[] = $row["picture_id"];
        } else {
            $off[] = $row["picture_id"];
        }
    }
    $overlay = ["enabled" => true, "templateId" => "tiles", "html" => ""];
    $stored = wally_meta("overlay");
    if ($stored) {
        $parsed = json_decode($stored, true);
        if (is_array($parsed)) {
            $overlay = $parsed;
        }
    }
    return [
        "pictures" => $pictures,
        "assigned" => $assigned,
        "usedIds" => $used,
        "trashed" => $trashed,
        "order" => $order,
        "overlayOff" => $off,
        "overlayOn" => $on,
        "overlay" => $overlay,
        "weekHold" => $hold,
        "randomIfEmpty" => wally_meta("random_if_empty") === "1",
        "autoPopulate" => wally_meta("auto_populate") === "1",
    ];
}

function wally_shift_day(string $iso, int $days): string
{
    $date = new DateTimeImmutable($iso);
    return $date->modify(($days >= 0 ? "+" : "") . $days . " days")->format("Y-m-d");
}

function wally_week_start(string $iso): string
{
    $date = new DateTimeImmutable($iso);
    $weekday = (int) $date->format("N");
    return $date->modify("-" . ($weekday - 1) . " days")->format("Y-m-d");
}

function wally_plan(array $library, string $today): array
{
    $ids = [];
    foreach ($library["pictures"] as $picture) {
        if (is_array($picture) && is_string($picture["id"] ?? null)) {
            $ids[] = $picture["id"];
        }
    }
    $known = array_fill_keys($ids, true);
    $order = [];
    foreach ($library["order"] as $imageId) {
        if (isset($known[$imageId])) {
            $order[] = $imageId;
        }
    }
    foreach ($ids as $imageId) {
        if (!in_array($imageId, $order, true)) {
            $order[] = $imageId;
        }
    }
    $trashed = array_fill_keys($library["trashed"], true);
    $used = [];
    foreach ($library["usedIds"] as $imageId) {
        if (isset($known[$imageId])) {
            $used[$imageId] = true;
        }
    }
    $assigned = [];
    $taken = [];
    $held = [];
    $start = wally_week_start($today);
    foreach ($library["weekHold"] as $day => $imageId) {
        if (is_string($day) && is_string($imageId) && $day >= $start && $day < $today && isset($known[$imageId]) && !isset($trashed[$imageId])) {
            $held[$day] = $imageId;
        }
    }
    $days = array_keys($library["assigned"]);
    sort($days);
    foreach ($days as $day) {
        if (!is_string($day) || !preg_match("/^\\d{4}-\\d{2}-\\d{2}$/", $day)) {
            continue;
        }
        $imageId = $library["assigned"][$day] ?? "";
        if (!is_string($imageId) || !isset($known[$imageId]) || isset($trashed[$imageId]) || isset($taken[$imageId])) {
            continue;
        }
        if ($day < $today) {
            $used[$imageId] = true;
            if ($day >= $start) {
                $held[$day] = $imageId;
            }
            continue;
        }
        $taken[$imageId] = true;
        $assigned[$day] = $imageId;
    }
    $random = $library["randomIfEmpty"] === true;
    $auto = $library["autoPopulate"] === true;
    if (!$random && !$auto) {
        return ["assigned" => $assigned, "used" => $used, "weekHold" => $held];
    }
    $open = function () use (&$assigned, $today): string {
        $day = $today;
        while (isset($assigned[$day])) {
            $day = wally_shift_day($day, 1);
        }
        return $day;
    };
    if ($auto) {
        $fresh = [];
        $played = [];
        foreach ($order as $imageId) {
            if (isset($trashed[$imageId]) || isset($taken[$imageId])) {
                continue;
            }
            if (isset($used[$imageId])) {
                $played[] = $imageId;
            } else {
                $fresh[] = $imageId;
            }
        }
        foreach (array_merge($fresh, $played) as $imageId) {
            $day = $open();
            $assigned[$day] = $imageId;
            $taken[$imageId] = true;
        }
    }
    return ["assigned" => $assigned, "used" => $used, "weekHold" => $held];
}

function wally_apply_plan(string $today): void
{
    $library = wally_library();
    $planned = wally_plan($library, $today);
    $pdo = wally_pdo();
    $pdo->beginTransaction();
    $pdo->exec("DELETE FROM assignments");
    $pdo->exec("DELETE FROM week_hold");
    $assign = $pdo->prepare("INSERT INTO assignments (day, picture_id) VALUES (?, ?)");
    foreach ($planned["assigned"] as $day => $imageId) {
        $assign->execute([$day, $imageId]);
    }
    $hold = $pdo->prepare("INSERT INTO week_hold (day, picture_id) VALUES (?, ?)");
    foreach ($planned["weekHold"] as $day => $imageId) {
        $hold->execute([$day, $imageId]);
    }
    $pdo->exec("UPDATE pictures SET used = 0");
    $mark = $pdo->prepare("UPDATE pictures SET used = 1 WHERE id = ?");
    foreach (array_keys($planned["used"]) as $imageId) {
        $mark->execute([$imageId]);
    }
    $pdo->commit();
}

function wally_save_library(array $data): void
{
    if (count($data["pictures"] ?? []) > 500) {
        throw new InvalidArgumentException("Too many pictures");
    }
    $pdo = wally_pdo();
    $existing = [];
    foreach ($pdo->query("SELECT id, created_at FROM pictures") as $row) {
        $existing[$row["id"]] = $row["created_at"];
    }
    $pdo->beginTransaction();
    $pdo->exec("DELETE FROM pictures");
    $pdo->exec("DELETE FROM assignments");
    $pdo->exec("DELETE FROM week_hold");
    $pdo->exec("DELETE FROM overlay_overrides");
    $insert = $pdo->prepare(
        "INSERT INTO pictures (id, name, src, raw, style_json, sort_order, trashed, used, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
    );
    $order = [];
    $seen = [];
    $rank = 0;
    $list = is_array($data["pictures"] ?? null) ? $data["pictures"] : [];
    $wanted = [];
    foreach ($list as $picture) {
        if (!is_array($picture)) {
            continue;
        }
        $imageId = wally_id($picture["id"] ?? "");
        if ($imageId === "" || isset($seen[$imageId])) {
            continue;
        }
        $seen[$imageId] = true;
        $wanted[$imageId] = true;
        $style = is_array($picture["style"] ?? null) ? json_encode($picture["style"]) : null;
        $name = wally_text($picture["name"] ?? $imageId, 200);
        $raw = is_string($picture["raw"] ?? null) ? wally_text($picture["raw"], 200) : "";
        if ($raw !== "" && !preg_match("#^/raw/[A-Za-z0-9_.-]+$#", $raw)) {
            $raw = "";
        }
        $src = is_string($picture["src"] ?? null) ? wally_text($picture["src"], 200) : "";
        if (!str_starts_with($src, "/thumbs/")) {
            $src = "/thumbs/{$imageId}.jpg";
        }
        $trashed = in_array($imageId, $data["trashed"] ?? [], true) ? 1 : 0;
        $used = in_array($imageId, $data["usedIds"] ?? [], true) ? 1 : 0;
        $created = $existing[$imageId] ?? gmdate("c");
        $insert->execute([$imageId, $name !== "" ? $name : $imageId, $src, $raw !== "" ? $raw : null, $style, $rank, $trashed, $used, $created]);
        $order[] = $imageId;
        $rank++;
    }
    $assign = $pdo->prepare("INSERT INTO assignments (day, picture_id) VALUES (?, ?)");
    if (is_array($data["assigned"] ?? null)) {
        foreach ($data["assigned"] as $day => $imageId) {
            $day = wally_day($day);
            $imageId = wally_id($imageId);
            if ($day !== "" && $imageId !== "" && isset($seen[$imageId])) {
                $assign->execute([$day, $imageId]);
            }
        }
    }
    $hold = $pdo->prepare("INSERT INTO week_hold (day, picture_id) VALUES (?, ?)");
    if (is_array($data["weekHold"] ?? null)) {
        foreach ($data["weekHold"] as $day => $imageId) {
            $day = wally_day($day);
            $imageId = wally_id($imageId);
            if ($day !== "" && $imageId !== "" && isset($seen[$imageId])) {
                $hold->execute([$day, $imageId]);
            }
        }
    }
    $force = $pdo->prepare("INSERT INTO overlay_overrides (picture_id, forced_on) VALUES (?, ?)");
    foreach (["overlayOn" => 1, "overlayOff" => 0] as $key => $flag) {
        foreach ($data[$key] ?? [] as $imageId) {
            $imageId = wally_id($imageId);
            if ($imageId !== "" && isset($seen[$imageId])) {
                $force->execute([$imageId, $flag]);
            }
        }
    }
    $overlay = is_array($data["overlay"] ?? null) ? $data["overlay"] : ["enabled" => true, "templateId" => "tiles", "html" => ""];
    $html = is_string($overlay["html"] ?? null) ? $overlay["html"] : "";
    if (strlen($html) > 200000) {
        $pdo->rollBack();
        throw new InvalidArgumentException("The overlay is too large");
    }
    $overlay["html"] = $html;
    $overlay["templateId"] = wally_text($overlay["templateId"] ?? "tiles", 40);
    $overlay["enabled"] = ($overlay["enabled"] ?? true) !== false;
    $meta = $pdo->prepare("INSERT INTO meta (k, v) VALUES ('overlay', ?) ON DUPLICATE KEY UPDATE v = VALUES(v)");
    $meta->execute([json_encode($overlay, JSON_UNESCAPED_SLASHES)]);
    $pdo->commit();
    $cutoff = gmdate("c", time() - 120);
    foreach ($existing as $imageId => $created) {
        if (!isset($wanted[$imageId]) && $created < $cutoff) {
            wally_delete_files($imageId);
        }
    }
}

function wally_inside(string $path): bool
{
    $root = realpath(wally_data());
    $file = realpath($path);
    return is_string($root) && is_string($file) && str_starts_with($file, $root . DIRECTORY_SEPARATOR);
}

function wally_delete_files(string $imageId): void
{
    if (wally_id($imageId) === "") {
        return;
    }
    foreach (["raw/{$imageId}.jpg", "thumbs/{$imageId}.jpg", "previews/{$imageId}.jpg"] as $relative) {
        $path = wally_data() . "/" . $relative;
        if (is_file($path) && wally_inside($path)) {
            unlink($path);
        }
    }
}

function wally_store_upload(string $imageId, string $body): array
{
    if (strlen($body) < 32 || strlen($body) > 8000000) {
        throw new InvalidArgumentException("unsupported image");
    }
    $info = @getimagesizefromstring($body);
    if (!is_array($info) || !in_array($info[2], [IMAGETYPE_JPEG, IMAGETYPE_PNG, IMAGETYPE_WEBP], true)) {
        throw new InvalidArgumentException("unsupported image");
    }
    if ($info[0] < 1 || $info[1] < 1 || $info[0] * $info[1] > 24000000) {
        throw new InvalidArgumentException("unsupported image");
    }
    $image = @imagecreatefromstring($body);
    if (!$image instanceof GdImage) {
        throw new InvalidArgumentException("unsupported image");
    }
    $width = imagesx($image);
    $height = imagesy($image);
    $limit = 8000;
    if ($width > $limit || $height > $limit) {
        $scale = $limit / max($width, $height);
        $next = imagecreatetruecolor(max(1, (int) round($width * $scale)), max(1, (int) round($height * $scale)));
        imagecopyresampled($next, $image, 0, 0, 0, 0, imagesx($next), imagesy($next), $width, $height);
        imagedestroy($image);
        $image = $next;
    }
    $dir = wally_data();
    foreach (["raw", "thumbs", "previews"] as $name) {
        if (!is_dir($dir . "/" . $name)) {
            mkdir($dir . "/" . $name, 0700, true);
        }
    }
    $raw = $dir . "/raw/{$imageId}.jpg";
    $temp = $raw . ".tmp";
    imagejpeg($image, $temp, 90);
    imagedestroy($image);
    chmod($temp, 0600);
    rename($temp, $raw);
    wally_write_thumb($raw, $dir . "/thumbs/{$imageId}.jpg", null);
    return ["raw" => "/raw/{$imageId}.jpg", "src" => "/thumbs/{$imageId}.jpg"];
}
