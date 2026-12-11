<?php
// Proxy for Electricity Maps: the token stays on the server, never in the page.
// The token is read from (first found):
//   1. environment variable ELECTRICITYMAPS_TOKEN
//   2. a config file OUTSIDE public_html, e.g. /home/USER/energjia-config.php:
//        <?php return ['token' => 'YOUR_TOKEN'];
header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: public, max-age=300');

$cfg = [];
foreach ([dirname(__DIR__, 2) . '/energjia-config.php', dirname(__DIR__, 3) . '/energjia-config.php'] as $f) {
  if (is_file($f)) { $cfg = include $f; break; }
}
$token = getenv('ELECTRICITYMAPS_TOKEN') ?: ($cfg['token'] ?? '');
$url = $cfg['url'] ?? 'https://api.electricitymaps.com/v3/power-breakdown/latest?zone=XK';
if (!$token) { http_response_code(500); echo json_encode(['error' => 'Tokeni mungon: krijo energjia-config.php jashtë public_html']); exit; }

// Cache the answer for 10 minutes so the API is called at most ~6 times an hour.
$cache = sys_get_temp_dir() . '/energjia-xk-' . md5($url) . '.json';
if (is_file($cache) && time() - filemtime($cache) < 600) { readfile($cache); exit; }

$ch = curl_init($url);
curl_setopt_array($ch, [CURLOPT_RETURNTRANSFER => true, CURLOPT_TIMEOUT => 15, CURLOPT_HTTPHEADER => ['auth-token: ' . $token]]);
$body = curl_exec($ch);
$code = curl_getinfo($ch, CURLINFO_HTTP_CODE);
curl_close($ch);

if ($body === false || $code !== 200) {
  if (is_file($cache)) { readfile($cache); exit; }   // serve the last good answer if the API is down
  http_response_code(502); echo json_encode(['error' => 'Electricity Maps nuk u arrit', 'status' => $code]); exit;
}
@file_put_contents($cache, $body);
echo $body;
