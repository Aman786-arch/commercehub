param([switch]$Apply)

# Run in the original credential-bearing PowerShell window. Default: dry run.
# Changes only that process's DATABASE_URL query; never connects or exports secrets.
$ErrorActionPreference = 'Stop'
$runtimeUrlBefore = [Environment]::GetEnvironmentVariable('DATABASE_URL', 'Process')
$runtimeHostPin = [Environment]::GetEnvironmentVariable('COMMERCEHUB_PRODUCTION_DATABASE_HOST', 'Process')
if (-not $runtimeUrlBefore -or -not $runtimeHostPin) { throw 'Existing runtime URL and independently reviewed hostname pin are required.' }
try {
  $runtimeUri = [Uri]$runtimeUrlBefore
  $runtimeRole = [Uri]::UnescapeDataString($runtimeUri.UserInfo.Split(':')[0])
  $runtimeDatabase = [Uri]::UnescapeDataString($runtimeUri.AbsolutePath)
} catch { throw 'Runtime URL parsing failed; private details suppressed.' }
if ($runtimeUri.Scheme -cnotin @('postgres', 'postgresql') -or
    $runtimeUri.Host -cne $runtimeHostPin -or $runtimeUri.Host.Contains('-pooler.') -or
    $runtimeRole -cne 'commercehub_app_runtime' -or $runtimeDatabase -cne '/commercehub_production' -or
    $runtimeUri.Port -notin @(-1, 5432) -or $runtimeUri.Fragment) {
  throw 'Target checks must pass before URL-option repair. Run the redacted inspector; no environment change made.'
}
$runtimeQuestion = $runtimeUrlBefore.IndexOf('?')
if ($runtimeQuestion -lt 0) { throw 'Existing verify-full TLS query is required before URL-option repair.' }
$runtimeKept = [System.Collections.Generic.Dictionary[string,string]]::new([StringComparer]::Ordinal)
$runtimeDuplicates = [System.Collections.Generic.List[string]]::new()
$runtimeRemoved = 0
foreach ($runtimePart in $runtimeUri.Query.TrimStart('?').Split('&')) {
  if (-not $runtimePart) { continue }
  $runtimeEquals = $runtimePart.IndexOf('=')
  $runtimeRawName = if ($runtimeEquals -lt 0) { $runtimePart } else { $runtimePart.Substring(0, $runtimeEquals) }
  $runtimeRawValue = if ($runtimeEquals -lt 0) { '' } else { $runtimePart.Substring($runtimeEquals + 1) }
  try { $runtimeName = [Uri]::UnescapeDataString($runtimeRawName.Replace('+', ' ')) }
  catch { throw 'Query-name decoding failed; private details suppressed.' }
  if (@('sslmode','channel_binding','connect_timeout') -cnotcontains $runtimeName) { $runtimeRemoved++; continue }
  if ($runtimeKept.ContainsKey($runtimeName)) {
    if ($runtimeName -cne 'sslmode' -and
        [Uri]::UnescapeDataString($runtimeKept[$runtimeName].Replace('+',' ')) -cne [Uri]::UnescapeDataString($runtimeRawValue.Replace('+',' '))) {
      throw "Conflicting duplicate approved option: $runtimeName. Review privately; no environment change made."
    }
    $runtimeDuplicates.Add($runtimeName)
  } else { $runtimeKept.Add($runtimeName, $runtimeRawValue) }
}
if (-not $runtimeKept.ContainsKey('sslmode') -or [Uri]::UnescapeDataString($runtimeKept['sslmode']) -cne 'verify-full') {
  throw 'The existing first sslmode must be verify-full. Certificate verification is never disabled or bypassed.'
}
# Secure, deterministic TLS mode; conflicting duplicate TLS modes cannot win.
$runtimeKept['sslmode'] = 'verify-full'
$runtimeQuery = foreach ($runtimeName in @('sslmode','channel_binding','connect_timeout')) {
  if ($runtimeKept.ContainsKey($runtimeName)) { $runtimeName + '=' + $runtimeKept[$runtimeName] }
}
# Preserve the original scheme/hostname/port/database/encoded credentials byte for byte.
$runtimeCandidate = $runtimeUrlBefore.Substring(0, $runtimeQuestion) + '?' + ($runtimeQuery -join '&')
if ($Apply) { $env:DATABASE_URL = $runtimeCandidate }
[pscustomobject]@{
  applied = [bool]$Apply
  removedUnapprovedOptionCount = $runtimeRemoved
  removedDuplicateApprovedOptions = @($runtimeDuplicates.ToArray())
  targetAndCredentialsPreserved = $true
  certificateVerification = 'verify-full'
  databaseConnected = $false
  authSecretChanged = $false
} | ConvertTo-Json -Depth 3
