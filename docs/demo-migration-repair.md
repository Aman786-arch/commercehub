# Isolated demo migration launcher repair

The retained 288-byte `migration-private.log` identifies:

```text
Failed to load config file ... as a TypeScript/JavaScript module.
Cannot find module '@/lib/deployment-policy'
Require stack: .../src/lib/demo/infrastructure-policy.ts
```

Prisma and `@prisma/config` are installed at 7.10.1. Its c12/Jiti config loader
does not inherit the parent's tsx alias resolution: the guarded launcher starts
a bare Node child with a deliberately allowlisted environment. The imported
policy used an application `@/` alias that this loader could not resolve.
The failure occurred during configuration loading, before migration execution.

The fix is one relative import, `../deployment-policy`, in
`src/lib/demo/infrastructure-policy.ts`. The child environment, configuration
entrypoint, authorization requirement and all database/TLS/role guards remain
unchanged. No additional loader or broad environment inheritance was introduced.

`scripts/demo-infra.ts` now emits fixed stage/error-category labels (for example
MODULE_RESOLUTION), never the raw error message. Subsequent attempts write
create-only `migration-<uuid>-private.log` files, with URL/credential/host
redaction. Schema results use unique names too. The original migration log and
schema-result evidence are retained.

Offline verification loads the actual `prisma.demo.config.ts` through Prisma's
own loader in a bare child with synthetic values and all network sockets
disabled. It never invokes the migration dispatcher. Focused tests also cover
guard enforcement, diagnostic categories and secret redaction.

## Private environment file, only if needed

The operator's existing PowerShell environment is not inherited by the agent's
tool processes. No live connection was attempted without those credentials.
You can continue using that configured shell without creating any file.

If a private file is needed for a later read-only check, run the following
**in the already configured PowerShell session**, from this repository root.
It uses the existing four values, creates a new git-ignored directory with
current-user/SYSTEM-only NTFS permissions **before** writing secrets, refuses
existing paths, and prints no values. Do not paste the file contents into chat.

```powershell
$names = @('NODE_ENV','DEMO_SCHEMA_PREPARATION','DEMO_DATABASE_HOST','DEMO_SCHEMA_DATABASE_URL')
$lines = foreach ($name in $names) {
    $value = [Environment]::GetEnvironmentVariable($name, 'Process')
    if ([string]::IsNullOrWhiteSpace($value) -or $value -match "[`r`n#]") {
        throw 'Required single-line environment value missing or not URL-encoded.'
    }
    "$name=$value"
}
if ($env:NODE_ENV -ne 'production' -or $env:DEMO_SCHEMA_PREPARATION -ne 'empty-demo-v1') {
    throw 'Unexpected demo operator mode.'
}
$privateDir = Join-Path (Get-Location) '.local/demo-infra/schema-private'
if (Test-Path -LiteralPath $privateDir) { throw 'Private directory already exists; preserve and inspect it.' }
New-Item -ItemType Directory -Path $privateDir | Out-Null
$sid = [Security.Principal.WindowsIdentity]::GetCurrent().User
$acl = [Security.AccessControl.DirectorySecurity]::new()
$acl.SetOwner($sid)
$acl.SetAccessRuleProtection($true, $false)
$systemSid = [Security.Principal.SecurityIdentifier]::new('S-1-5-18')
foreach ($principal in @($sid, $systemSid)) {
    $rule = [Security.AccessControl.FileSystemAccessRule]::new(
        $principal, [Security.AccessControl.FileSystemRights]::FullControl,
        [Security.AccessControl.InheritanceFlags]'ContainerInherit,ObjectInherit',
        [Security.AccessControl.PropagationFlags]::None,
        [Security.AccessControl.AccessControlType]::Allow)
    $acl.AddAccessRule($rule)
}
Set-Acl -LiteralPath $privateDir -AclObject $acl -ErrorAction Stop
$file = Join-Path $privateDir 'schema-owner.env'
$bytes = [Text.UTF8Encoding]::new($false).GetBytes(($lines -join "`n") + "`n")
$stream = [IO.FileStream]::new($file, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write, [IO.FileShare]::None)
try { $stream.Write($bytes, 0, $bytes.Length) } finally { $stream.Dispose() }
Remove-Variable lines,bytes,value -ErrorAction SilentlyContinue
```

Do not display/commit the file. Provide only its path if a read-only verification
is requested. The safe read-only command is:

```powershell
node --env-file=.local/demo-infra/schema-private/schema-owner.env --conditions=react-server --import tsx scripts/demo-infra.ts --schema-preflight
```

## Migration command — explicit approval still required

From the existing configured PowerShell session, **only after approval**:

```powershell
node --conditions=react-server --import tsx scripts/demo-infra.ts --migrate --authorize=initialize-empty-commercehub-demo-v1
```

The command retains the read-only physical identity/verified-TLS/restricted-role
and empty-database preflight before invoking Prisma. It must refuse unexpected
objects or failed migration evidence. No Prisma migration or grant SQL was executed
while making this repair. The operator's last reported state was zero public
tables and no migration-history table; a fresh live check remains pending access
to the schema environment. Production/acceptance databases were not accessed.
