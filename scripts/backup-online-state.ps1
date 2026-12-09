# Export partiel de l'état, uniquement pour les serveurs historiques à clé API.
# Ne remplace pas un instantané MongoDB et ne sauvegarde pas les mots de passe.
# Fournir ZIAIDA_EXPORT_URL et ZIAIDA_EXPORT_API_KEY via l'environnement du job,
# jamais par des valeurs enregistrées dans un fichier du dépôt.
$ErrorActionPreference = "Stop"

$ApiUri = $null
if (-not [Uri]::TryCreate($env:ZIAIDA_EXPORT_URL, [UriKind]::Absolute, [ref]$ApiUri) -or
    $ApiUri.Scheme -ne 'https' -or $ApiUri.UserInfo -or $ApiUri.Query -or
    $ApiUri.Fragment -or $ApiUri.AbsolutePath -ne '/api/state') {
    throw 'ZIAIDA_EXPORT_URL doit être une URL HTTPS de type https://votre-domaine/api/state.'
}
$ApiKey = $env:ZIAIDA_EXPORT_API_KEY
if ([string]::IsNullOrWhiteSpace($ApiKey)) {
    throw 'ZIAIDA_EXPORT_API_KEY est obligatoire (versions historiques uniquement).'
}

$BackupDir = Join-Path $PSScriptRoot '..\backups'
$MaxBackups = 60
if (-not (Test-Path -LiteralPath $BackupDir)) {
    New-Item -ItemType Directory -Path $BackupDir -Force | Out-Null
}

$timestamp = [DateTime]::UtcNow.ToString("yyyy-MM-dd_HHmmss_fff")
$outFile = Join-Path $BackupDir "ziaida-backup-$timestamp.json"
$tempFile = Join-Path $BackupDir ('.ziaida-export-' + [guid]::NewGuid().ToString('N') + '.tmp')
try {
    Invoke-WebRequest -Uri $ApiUri -Headers @{ 'X-Api-Key' = $ApiKey } -OutFile $tempFile -UseBasicParsing -TimeoutSec 30 -MaximumRedirection 0
    $payload = Get-Content -LiteralPath $tempFile -Encoding UTF8 -Raw
    if (-not $payload.TrimStart().StartsWith('{')) { throw 'Format JSON inattendu.' }
    $null = ConvertFrom-Json -InputObject $payload -ErrorAction Stop
    Move-Item -LiteralPath $tempFile -Destination $outFile
    Write-Output "Export partiel enregistré : $outFile"
}
catch {
    throw 'Échec de l''export. Vérifier la configuration du serveur historique sans divulguer la clé.'
}
finally {
    if (Test-Path -LiteralPath $tempFile) { Remove-Item -LiteralPath $tempFile -Force }
}

Get-ChildItem -LiteralPath $BackupDir -Filter 'ziaida-backup-*.json' -File |
    Sort-Object LastWriteTime -Descending |
    Select-Object -Skip $MaxBackups |
    ForEach-Object { Remove-Item -LiteralPath $_.FullName -Force }
