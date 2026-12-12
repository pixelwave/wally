<?php

declare(strict_types=1);

const WALLY_SESSION_HOURS = 12;
const WALLY_OPEN_METEO = "https://api.open-meteo.com/v1/forecast";

function wally_root(): string
{
    return dirname(__DIR__);
}

function wally_data(): string
{
    $dir = wally_root() . "/data";
    if (!is_dir($dir)) {
        mkdir($dir, 0700, true);
    }
    return $dir;
}

function wally_config(): array
{
    $path = wally_root() . "/config.php";
    if (!is_file($path)) {
        throw new RuntimeException("Copy config.example.php to config.php");
    }
    $config = require $path;
    if (!is_array($config) || !is_array($config["db"] ?? null)) {
        throw new RuntimeException("config.php must return a db array");
    }
    return $config;
}

function wally_pdo(): PDO
{
    static $pdo = null;
    if ($pdo instanceof PDO) {
        return $pdo;
    }
    $db = wally_config()["db"];
    $host = (string) ($db["host"] ?? "localhost");
    $port = (int) ($db["port"] ?? 3306);
    $name = (string) ($db["name"] ?? "");
    $dsn = "mysql:host={$host};port={$port};dbname={$name};charset=utf8mb4";
    $pdo = new PDO($dsn, (string) ($db["user"] ?? ""), (string) ($db["pass"] ?? ""), [
        PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
        PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
        PDO::ATTR_EMULATE_PREPARES => false,
    ]);
    return $pdo;
}

function wally_meta(string $key): ?string
{
    $statement = wally_pdo()->prepare("SELECT v FROM meta WHERE k = ?");
    $statement->execute([$key]);
    $value = $statement->fetchColumn();
    return is_string($value) ? $value : null;
}

function wally_meta_set(string $key, string $value): void
{
    $statement = wally_pdo()->prepare(
        "INSERT INTO meta (k, v) VALUES (?, ?) ON DUPLICATE KEY UPDATE v = VALUES(v)"
    );
    $statement->execute([$key, $value]);
}

function wally_text(mixed $value, int $limit): string
{
    if (!is_string($value)) {
        return "";
    }
    $text = preg_replace('/[^\P{C}\n]+/u', "", $value) ?? "";
    $text = trim($text);
    if (strlen($text) > $limit) {
        $text = substr($text, 0, $limit);
    }
    return $text;
}

function wally_password(): string
{
    $path = wally_data() . "/portal.password";
    $stored = is_file($path) ? trim((string) file_get_contents($path)) : "";
    return $stored !== "" ? $stored : "wally";
}

function wally_save_password(string $password): void
{
    $path = wally_data() . "/portal.password";
    $temp = $path . ".tmp";
    file_put_contents($temp, $password . "\n", LOCK_EX);
    chmod($temp, 0600);
    rename($temp, $path);
}

function wally_same(string $left, string $right): bool
{
    return hash_equals($left, $right);
}

function wally_client_ip(): string
{
    $ip = (string) ($_SERVER["REMOTE_ADDR"] ?? "");
    return filter_var($ip, FILTER_VALIDATE_IP) ? $ip : "";
}

function wally_login_blocked(string $ip): bool
{
    if ($ip === "") {
        return false;
    }
    $statement = wally_pdo()->prepare("SELECT fails, window_start FROM login_attempts WHERE ip = ?");
    $statement->execute([$ip]);
    $row = $statement->fetch();
    if (!$row) {
        return false;
    }
    $age = time() - (int) $row["window_start"];
    return (int) $row["fails"] >= 8 && $age < 900;
}

function wally_login_failed(string $ip): void
{
    if ($ip === "") {
        return;
    }
    $now = time();
    $statement = wally_pdo()->prepare("SELECT fails, window_start FROM login_attempts WHERE ip = ?");
    $statement->execute([$ip]);
    $row = $statement->fetch();
    $fails = 1;
    $start = $now;
    if ($row && $now - (int) $row["window_start"] < 900) {
        $fails = (int) $row["fails"] + 1;
        $start = (int) $row["window_start"];
    }
    $write = wally_pdo()->prepare(
        "INSERT INTO login_attempts (ip, fails, window_start) VALUES (?, ?, ?)
         ON DUPLICATE KEY UPDATE fails = VALUES(fails), window_start = VALUES(window_start)"
    );
    $write->execute([$ip, $fails, $start]);
}

function wally_login_ok(string $ip): void
{
    if ($ip === "") {
        return;
    }
    $statement = wally_pdo()->prepare("DELETE FROM login_attempts WHERE ip = ?");
    $statement->execute([$ip]);
}

function wally_session_token(): string
{
    $header = (string) ($_SERVER["HTTP_COOKIE"] ?? "");
    if (!preg_match("/(?:^|;\\s*)wally_session=([A-Za-z0-9_-]{20,128})/", $header, $match)) {
        return "";
    }
    return $match[1];
}

function wally_session_ok(): bool
{
    $token = wally_session_token();
    if ($token === "") {
        return false;
    }
    $statement = wally_pdo()->prepare("SELECT expires_at FROM sessions WHERE token = ?");
    $statement->execute([$token]);
    $expires = $statement->fetchColumn();
    if (!is_numeric($expires) || (int) $expires < time()) {
        $delete = wally_pdo()->prepare("DELETE FROM sessions WHERE token = ?");
        $delete->execute([$token]);
        return false;
    }
    return true;
}

function wally_start_session(): void
{
    $token = bin2hex(random_bytes(32));
    $expires = time() + WALLY_SESSION_HOURS * 3600;
    $statement = wally_pdo()->prepare("INSERT INTO sessions (token, expires_at) VALUES (?, ?)");
    $statement->execute([$token, $expires]);
    $secure = (!empty($_SERVER["HTTPS"]) && $_SERVER["HTTPS"] !== "off")
        || (($_SERVER["HTTP_X_FORWARDED_PROTO"] ?? "") === "https");
    setcookie("wally_session", $token, [
        "expires" => $expires,
        "path" => "/",
        "secure" => $secure,
        "httponly" => true,
        "samesite" => "Lax",
    ]);
}

function wally_require_session(): void
{
    if (!wally_session_ok()) {
        wally_json(401, ["ok" => false]);
    }
}

function wally_json(int $status, array $payload): never
{
    http_response_code($status);
    header("Content-Type: application/json; charset=utf-8");
    header("Cache-Control: no-store");
    echo json_encode($payload, JSON_UNESCAPED_SLASHES);
    exit;
}

function wally_read_json(int $limit): ?array
{
    $length = (int) ($_SERVER["CONTENT_LENGTH"] ?? 0);
    if ($length < 0 || $length > $limit) {
        return null;
    }
    $raw = stream_get_contents(fopen("php://input", "rb"), $limit + 1);
    if (!is_string($raw) || strlen($raw) > $limit) {
        return null;
    }
    if ($raw === "") {
        return [];
    }
    $data = json_decode($raw, true);
    return is_array($data) ? $data : null;
}

function wally_read_body(int $limit): ?string
{
    $length = (int) ($_SERVER["CONTENT_LENGTH"] ?? 0);
    if ($length < 0 || $length > $limit) {
        return null;
    }
    $raw = stream_get_contents(fopen("php://input", "rb"), $limit + 1);
    if (!is_string($raw) || strlen($raw) > $limit) {
        return null;
    }
    return $raw;
}

function wally_authorized(): bool
{
    $header = (string) ($_SERVER["HTTP_AUTHORIZATION"] ?? "");
    if ($header === "" && isset($_SERVER["REDIRECT_HTTP_AUTHORIZATION"])) {
        $header = (string) $_SERVER["REDIRECT_HTTP_AUTHORIZATION"];
    }
    $password = wally_password();
    if (preg_match("/^Bearer\\s+(\\S+)$/i", $header, $match)) {
        return wally_same($match[1], $password);
    }
    if (preg_match("/^Basic\\s+(\\S+)$/i", $header, $match)) {
        $decoded = base64_decode($match[1], true);
        if (!is_string($decoded)) {
            return false;
        }
        $parts = explode(":", $decoded, 2);
        $candidate = $parts[1] ?? $parts[0];
        return wally_same($candidate, $password);
    }
    return $header !== "" && wally_same(trim($header), $password);
}

function wally_id(mixed $value): string
{
    $text = wally_text($value, 80);
    return preg_match("/^[A-Za-z0-9_-]{1,80}$/", $text) ? $text : "";
}

function wally_day(mixed $value): string
{
    $text = wally_text($value, 10);
    return preg_match("/^\\d{4}-\\d{2}-\\d{2}$/", $text) ? $text : "";
}

function wally_zone(mixed $value): string
{
    $name = wally_text($value, 64);
    if ($name === "" || str_contains($name, "//") || !preg_match("/^[A-Za-z0-9_+\\/-]+$/", $name)) {
        return "";
    }
    try {
        new DateTimeZone($name);
    } catch (Exception) {
        return "";
    }
    return $name;
}

function wally_public_url(string $raw): string
{
    $text = trim($raw);
    if (str_starts_with($text, "webcal://")) {
        $text = "https://" . substr($text, 9);
    } elseif (str_starts_with($text, "webcals://")) {
        $text = "https://" . substr($text, 10);
    }
    $parts = parse_url($text);
    if (!is_array($parts) || ($parts["scheme"] ?? "") !== "https" || empty($parts["host"])) {
        throw new InvalidArgumentException("Use a public https or webcal link");
    }
    if (isset($parts["user"]) || isset($parts["pass"])) {
        throw new InvalidArgumentException("Use a public https or webcal link");
    }
    $host = $parts["host"];
    if (filter_var($host, FILTER_VALIDATE_IP)) {
        $ok = filter_var($host, FILTER_VALIDATE_IP, FILTER_FLAG_NO_PRIV_RANGE | FILTER_FLAG_NO_RES_RANGE);
        if ($ok === false) {
            throw new InvalidArgumentException("That calendar address is not public");
        }
    } else {
        $records = @dns_get_record($host, DNS_A + DNS_AAAA);
        if (!is_array($records) || $records === []) {
            throw new InvalidArgumentException("That calendar address could not be found");
        }
        foreach ($records as $record) {
            $ip = $record["ip"] ?? $record["ipv6"] ?? "";
            if (!is_string($ip) || $ip === "") {
                continue;
            }
            $ok = filter_var($ip, FILTER_VALIDATE_IP, FILTER_FLAG_NO_PRIV_RANGE | FILTER_FLAG_NO_RES_RANGE);
            if ($ok === false) {
                throw new InvalidArgumentException("That calendar address is not public");
            }
        }
    }
    return $text;
}
