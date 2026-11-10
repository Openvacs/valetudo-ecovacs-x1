<#
.SYNOPSIS
    Derives the UART root shell password for Ecovacs DEEBOT robots (incl. the X1 Omni)
    using the algorithm reverse-engineered by Dennis Giese / Braelynn Luedtke (DEF CON 32,
    "Reverse engineering and hacking Ecovacs robots") since the original hosted generator
    at https://builder.dontvacuum.me/ecopassword.php is offline.

.DESCRIPTION
    Algorithm (CONFIRMED by live UART testing against a DEEBOT X1 Omni):
        payload  = codename + sharedKey + last-8-of-serial + "\n"   (single concatenation,
                   ONE trailing newline - no newline after the individual fields)
        hexDigest = SHA256(payload) as lowercase hex
        password  = Base64( hexDigest + "-\n" )

    The hardcoded key is shared across all known Ecovacs models:
        d4:3d:7e:fa:12:5d:C8:02:8F:0A:E2:F5

    The "codename" is a model-specific firmware/project identifier. Confirmed values:
        DEEBOT T8 family : px30-sl
        DEEBOT X1 Omni   : zj2102-x3-t10   (ModelID ecovacs.1vxt52 / ZJ2102, Horizon X3M SoC)

    For other/unknown models, -TryAllKnownCodenames prints one candidate password per entry
    in $KnownCodenames (including some previously-ruled-out X1 guesses, kept for reference)
    so they can be tried directly against the live UART login prompt.

.PARAMETER Serial
    The robot's 20-character alphanumeric serial number (printed on a label under the dust bin).
    Only the last 8 characters are used by the algorithm.

.PARAMETER Codename
    The device/firmware codename to use. Confirmed values: 'px30-sl' (DEEBOT T8 family),
    'zj2102-x3-t10' (DEEBOT X1 Omni). Defaults to 'zj2102-x3-t10' if not specified.

.PARAMETER TryAllKnownCodenames
    Ignore -Codename and instead print one candidate password per entry in $KnownCodenames.

.PARAMETER Verbose
    Also prints the intermediate SHA256 hex digest for debugging/verification against a
    known-good example.

.EXAMPLE
    ./New-EcovacsRootPassword.ps1 -Serial "E05S00000E1FPBMC0000"

.EXAMPLE
    ./New-EcovacsRootPassword.ps1 -Serial "E05S00000E1FPBMC0000" -Codename "px30-sl"

.EXAMPLE
    ./New-EcovacsRootPassword.ps1 -Serial "E05S00000E1FPBMC0000" -TryAllKnownCodenames
#>

[CmdletBinding()]
param(
    [Parameter(Mandatory = $true, Position = 0)]
    [ValidateNotNullOrEmpty()]
    [string]$Serial,

    [Parameter(Position = 1)]
    [string]$Codename = 'zj2102-x3-t10',

    [switch]$TryAllKnownCodenames,

    [ValidateSet('Single', 'PerField')]
    [string]$JoinStyle = 'Single'
)

# Shared across all known Ecovacs models (per DEF CON 32 / reversing-deebot research).
$EcovacsSharedKey = 'd4:3d:7e:fa:12:5d:C8:02:8F:0A:E2:F5'

# Known codenames. 'px30-sl' and 'zj2102-x3-t10' are CONFIRMED (live UART tested, Join=Single).
# The remaining entries are previously-ruled-out X1 guesses, kept for reference/regression.
$KnownCodenames = @(
    [pscustomobject]@{ Model = 'DEEBOT T8 (confirmed)'; Codename = 'px30-sl' }
    [pscustomobject]@{ Model = 'DEEBOT X1 Omni (CONFIRMED)'; Codename = 'zj2102-x3-t10' }
    [pscustomobject]@{ Model = 'DEEBOT X1 Omni (ruled out - internal project name)'; Codename = 'px30-ai' }
    [pscustomobject]@{ Model = 'DEEBOT X1 Omni (ruled out - internal project name, alt casing)'; Codename = 'AI_px30' }
    [pscustomobject]@{ Model = 'DEEBOT X1 Omni (ruled out - platform short name)'; Codename = 'x3' }
    [pscustomobject]@{ Model = 'DEEBOT X1 Omni (ruled out - medusa config name)'; Codename = 'deebot_x3' }
    [pscustomobject]@{ Model = 'DEEBOT X1 Omni (ruled out - RobotInfo codename)'; Codename = 'ZJ2102' }
)

function Get-Sha256HexOfString {
    param([Parameter(Mandatory = $true)][string]$Text)
    $sha256 = [System.Security.Cryptography.SHA256]::Create()
    try {
        $hashBytes = $sha256.ComputeHash([System.Text.Encoding]::UTF8.GetBytes($Text))
    }
    finally {
        $sha256.Dispose()
    }
    return ([System.BitConverter]::ToString($hashBytes) -replace '-', '').ToLowerInvariant()
}

function Get-EcovacsRootPassword {
    param(
        [Parameter(Mandatory = $true)][string]$Codename,
        [Parameter(Mandatory = $true)][string]$Serial,
        [Parameter(Mandatory = $true)][string]$Key,
        [ValidateSet('Single', 'PerField')]
        [string]$Join = 'Single'
    )

    if ($Serial.Length -lt 8) {
        throw "Serial number must be at least 8 characters long."
    }
    $last8 = $Serial.Substring($Serial.Length - 8)

    if ($Join -eq 'PerField') {
        # newline appended after each field
        $preHash = "$Codename`n$Key`n$last8`n"
    }
    else {
        # fields concatenated directly, single trailing newline appended at the end
        $preHash = "$Codename$Key$last8`n"
    }

    $hashHex = Get-Sha256HexOfString -Text $preHash
    $payload = "$hashHex-`n"
    $password = [Convert]::ToBase64String([System.Text.Encoding]::UTF8.GetBytes($payload))

    return [pscustomobject]@{
        Codename    = $Codename
        Join        = $Join
        Last8Serial = $last8
        Sha256Hex   = $hashHex
        Password    = $password
    }
}

$joinStylesToTry = @($JoinStyle)

if ($TryAllKnownCodenames) {
    Write-Host "Generating candidate root passwords for serial ending in '$($Serial.Substring([Math]::Max(0,$Serial.Length-8)))'..." -ForegroundColor Cyan
    Write-Host "Join style(s): $($joinStylesToTry -join ', ')" -ForegroundColor Cyan
    Write-Host ""
    $results = foreach ($entry in $KnownCodenames) {
        foreach ($js in $joinStylesToTry) {
            $r = Get-EcovacsRootPassword -Codename $entry.Codename -Serial $Serial -Key $EcovacsSharedKey -Join $js
            [pscustomobject]@{
                Model     = $entry.Model
                Codename  = $r.Codename
                Join      = $r.Join
                Password  = $r.Password
                Sha256Hex = $r.Sha256Hex
            }
        }
    }
    # Format-Table truncates long columns to console width, which would mangle the
    # Base64 password - print each candidate explicitly instead so it's copy-pasteable.
    foreach ($row in $results) {
        Write-Host ("{0,-65} {1,-15} {2,-8} {3}" -f $row.Model, $row.Codename, $row.Join, $row.Password)
    }
    if ($VerbosePreference -ne 'SilentlyContinue') {
        Write-Host ""
        foreach ($row in $results) {
            Write-Host ("{0,-15} {1,-8} {2}" -f $row.Codename, $row.Join, $row.Sha256Hex)
        }
    }
    Write-Host ""
    Write-Host "Try each 'Password' value at the UART root login prompt (user: root) until one works." -ForegroundColor Yellow
    Write-Host "Once you find the correct one, note which Codename AND Join entry it came from - that" -ForegroundColor Yellow
    Write-Host "confirms both the X1's codename and the exact algorithm for future reference / documentation." -ForegroundColor Yellow
}
else {
    if (-not $Codename) {
        throw "Either -Codename or -TryAllKnownCodenames must be specified."
    }
    foreach ($js in $joinStylesToTry) {
        $r = Get-EcovacsRootPassword -Codename $Codename -Serial $Serial -Key $EcovacsSharedKey -Join $js
        Write-Verbose "[$js] SHA256 hex digest: $($r.Sha256Hex)"
        if ($joinStylesToTry.Count -gt 1) {
            Write-Host "$($js): $($r.Password)"
        }
        else {
            Write-Host $r.Password
        }
    }
}
