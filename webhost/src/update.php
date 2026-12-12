<?php

declare(strict_types=1);

function wally_version_parts(string $tag): ?array
{
    if (!preg_match("/^(\\d+)\\.(\\d+)\\.(\\d+)$/", $tag, $match)) {
        return null;
    }
    return [(int) $match[1], (int) $match[2], (int) $match[3]];
}

function wally_installed_version(): string
{
    $path = wally_root() . "/version.txt";
    if (!is_file($path)) {
        return "0.0.0";
    }
    $text = trim((string) file_get_contents($path));
    return wally_version_parts($text) !== null ? $text : "0.0.0";
}

function wally_version_greater(string $left, string $right): bool
{
    $newer = wally_version_parts($left);
    $older = wally_version_parts($right);
    if ($newer === null) {
        return false;
    }
    if ($older === null) {
        return true;
    }
    return $newer > $older;
}

function wally_newest_portal_release(): ?string
{
    try {
        $body = wally_fetch("https://api.github.com/repos/pixelwave/wally/releases?per_page=20", 1000000, 20);
    } catch (RuntimeException) {
        return null;
    }
    $releases = json_decode($body, true);
    if (!is_array($releases)) {
        return null;
    }
    $best = "";
    $bestParts = [];
    foreach ($releases as $release) {
        if (!is_array($release) || !empty($release["draft"]) || !empty($release["prerelease"])) {
            continue;
        }
        $tag = (string) ($release["tag_name"] ?? "");
        $parts = wally_version_parts($tag);
        if ($parts === null) {
            continue;
        }
        $assets = $release["assets"] ?? [];
        $named = false;
        if (is_array($assets)) {
            foreach ($assets as $asset) {
                if (is_array($asset) && ($asset["name"] ?? "") === "wally-webhost.tar.gz") {
                    $named = true;
                    break;
                }
            }
        }
        if (!$named) {
            continue;
        }
        if ($best === "" || $parts > $bestParts) {
            $best = $tag;
            $bestParts = $parts;
        }
    }
    return $best === "" ? null : $best;
}

function wally_portal_release(bool $force = false): array
{
    $version = wally_installed_version();
    $auto = wally_meta("portal_auto_update");
    $autoOn = $auto === null || $auto === "1";
    $checked = (int) (wally_meta("portal_release_checked") ?? "0");
    $available = (string) (wally_meta("portal_release_available") ?? "");
    if ($force || $checked < time() - 1800) {
        $found = wally_newest_portal_release();
        wally_meta_set("portal_release_checked", (string) time());
        if ($found !== null) {
            $available = wally_version_greater($found, $version) ? $found : "";
            wally_meta_set("portal_release_available", $available);
        }
    }
    if (!wally_version_greater($available, $version)) {
        $available = "";
    }
    return ["version" => $version, "available" => $available, "autoUpdate" => $autoOn];
}

function wally_rrmdir(string $dir): void
{
    if (!is_dir($dir)) {
        return;
    }
    $items = scandir($dir);
    if (!is_array($items)) {
        return;
    }
    foreach ($items as $item) {
        if ($item === "." || $item === "..") {
            continue;
        }
        $path = $dir . "/" . $item;
        if (is_dir($path)) {
            wally_rrmdir($path);
        } elseif (is_file($path)) {
            unlink($path);
        }
    }
    rmdir($dir);
}

function wally_chmod_public(string $dir): void
{
    chmod($dir, 0705);
    $iterator = new RecursiveIteratorIterator(
        new RecursiveDirectoryIterator($dir, FilesystemIterator::SKIP_DOTS),
        RecursiveIteratorIterator::SELF_FIRST
    );
    foreach ($iterator as $file) {
        chmod($file->getPathname(), $file->isDir() ? 0705 : 0604);
    }
}

function wally_swap_tree(string $target, string $incoming): void
{
    $backup = $target . ".bak";
    if (is_dir($backup)) {
        wally_rrmdir($backup);
    }
    if (is_dir($target) && !rename($target, $backup)) {
        throw new RuntimeException("Could not move the current files aside");
    }
    if (!rename($incoming, $target)) {
        if (is_dir($backup)) {
            rename($backup, $target);
        }
        throw new RuntimeException("Could not install the new files");
    }
}

function wally_install_portal_release(string $tag): void
{
    if (wally_version_parts($tag) === null || !wally_version_greater($tag, wally_installed_version())) {
        throw new InvalidArgumentException("That version is not newer");
    }
    $root = wally_root();
    $work = wally_data() . "/update";
    if (!is_dir($work)) {
        mkdir($work, 0700, true);
    }
    $lockPath = $work . "/lock";
    $lock = fopen($lockPath, "c");
    if ($lock === false || !flock($lock, LOCK_EX | LOCK_NB)) {
        throw new RuntimeException("An update is already running");
    }
    $archive = $work . "/package.tar.gz";
    $stage = $work . "/stage";
    try {
        $url = "https://github.com/pixelwave/wally/releases/download/{$tag}/wally-webhost.tar.gz";
        file_put_contents($archive, wally_fetch_github($url, 80000000));
        $listing = [];
        exec("tar -tzf " . escapeshellarg($archive), $listing, $code);
        if ($code !== 0 || $listing === []) {
            throw new RuntimeException("The release archive could not be read");
        }
        foreach ($listing as $name) {
            if ($name === "" || str_starts_with($name, "/") || str_contains($name, "..")) {
                throw new RuntimeException("The release archive is not valid");
            }
        }
        if (is_dir($stage)) {
            wally_rrmdir($stage);
        }
        mkdir($stage, 0700, true);
        exec("tar -xzf " . escapeshellarg($archive) . " -C " . escapeshellarg($stage), $unused, $extracted);
        if ($extracted !== 0) {
            throw new RuntimeException("The release archive could not be unpacked");
        }
        $package = $stage . "/wally";
        $packedVersion = is_file($package . "/version.txt") ? trim((string) file_get_contents($package . "/version.txt")) : "";
        if ($packedVersion !== $tag || !is_file($package . "/public/index.php") || !is_file($package . "/src/bootstrap.php") || !is_file($package . "/bin/cron.php")) {
            throw new RuntimeException("The release archive is not a portal package");
        }
        foreach (["public", "src", "bin", "fonts", "py"] as $name) {
            if (!is_dir($package . "/" . $name)) {
                continue;
            }
            wally_swap_tree($root . "/" . $name, $package . "/" . $name);
            wally_chmod_public($root . "/" . $name);
        }
        if (is_file($package . "/seed/frame.json")) {
            if (!is_dir($root . "/seed")) {
                mkdir($root . "/seed", 0705, true);
            }
            copy($package . "/seed/frame.json", $root . "/seed/frame.json");
            chmod($root . "/seed/frame.json", 0604);
        }
        foreach (["schema.sql", "config.example.php", "version.txt"] as $name) {
            if (!is_file($package . "/" . $name)) {
                continue;
            }
            $dest = $root . "/" . $name;
            copy($package . "/" . $name, $dest);
            chmod($dest, 0604);
        }
        chmod($root . "/version.txt", 0604);
        $schema = file_get_contents($root . "/schema.sql");
        if (is_string($schema)) {
            foreach (array_filter(array_map("trim", explode(";", $schema))) as $statement) {
                wally_pdo()->exec($statement);
            }
        }
        foreach (["public", "src", "bin", "fonts", "py"] as $name) {
            wally_rrmdir($root . "/" . $name . ".bak");
        }
        wally_meta_set("portal_release_available", "");
        wally_meta_set("portal_release_checked", (string) time());
    } catch (Throwable $error) {
        foreach (["public", "src", "bin", "fonts", "py"] as $name) {
            $backup = $root . "/" . $name . ".bak";
            if (is_dir($backup) && !is_dir($root . "/" . $name)) {
                rename($backup, $root . "/" . $name);
            }
        }
        file_put_contents($work . "/update.log", gmdate("c") . " " . $error->getMessage() . "\n", FILE_APPEND);
        throw $error;
    } finally {
        if (is_file($archive)) {
            unlink($archive);
        }
        if (is_dir($stage)) {
            wally_rrmdir($stage);
        }
        flock($lock, LOCK_UN);
        fclose($lock);
    }
}

function wally_look_numbers(array $look): ?array
{
    $glass = $look["glass"] ?? null;
    $segments = $look["segments"] ?? null;
    $cast = $look["cast"] ?? null;
    if (!is_array($glass) || !is_array($segments) || !is_array($cast)) {
        return null;
    }
    return [
        (int) ($glass["strength"] ?? -1),
        (int) ($glass["angle"] ?? -1),
        (int) ($glass["shift"] ?? -1),
        (int) ($segments["top"] ?? -999),
        (int) ($segments["right"] ?? -999),
        (int) ($segments["bottom"] ?? -999),
        (int) ($segments["left"] ?? -999),
        (int) ($cast["x"] ?? -999),
        (int) ($cast["y"] ?? -999),
        (int) ($cast["blur"] ?? -999),
        (int) ($cast["strength"] ?? -999),
        (string) ($cast["color"] ?? ""),
    ];
}

function wally_adopt_frame_look(): void
{
    $path = wally_data() . "/frame.json";
    $next = [
        "frame" => ["color" => "#826b59", "grain" => true],
        "glass" => ["enabled" => true, "strength" => 50, "angle" => 345, "shift" => 63],
        "segments" => ["top" => -10, "right" => 7, "bottom" => 14, "left" => 0],
        "cast" => ["x" => 18, "y" => 20, "blur" => 40, "strength" => 45, "color" => "#46301c"],
    ];
    $encoded = json_encode($next, JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES) . "\n";
    if (!is_file($path)) {
        file_put_contents($path, $encoded);
        chmod($path, 0600);
        return;
    }
    $current = json_decode((string) file_get_contents($path), true);
    if (!is_array($current)) {
        return;
    }
    $previous = [70, 118, 28, 0, 0, 0, 0, 0, 22, 28, 28, "#46301c"];
    if (wally_look_numbers($current) === $previous) {
        file_put_contents($path, $encoded);
        chmod($path, 0600);
    }
}

function wally_portal_autoupdate(): void
{
    $info = wally_portal_release(false);
    if (!$info["autoUpdate"] || $info["available"] === "") {
        return;
    }
    wally_install_portal_release($info["available"]);
}
