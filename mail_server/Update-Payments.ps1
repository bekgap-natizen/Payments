param([switch]$SelfTest)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version 2
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$repo = 'bekgap-natizen/Payments'
$assetName = 'VOLMAX-Server-Windows-Pilot.zip'
$tagPattern = '^v0\.7\.0-unified-pilot\.(\d+)$'
function Get-BuildNumber([string]$Tag) {
    if ($Tag -notmatch $tagPattern) { throw "Неподдерживаемая версия: $Tag" }
    return [int64]$Matches[1]
}
function Test-Port([int]$Port) {
    $tcp = New-Object Net.Sockets.TcpClient
    try {
        $task = $tcp.ConnectAsync('127.0.0.1',$Port)
        return ($task.Wait(500) -and $tcp.Connected)
    } catch { return $false } finally { $tcp.Dispose() }
}
function Get-LocalPage {
    return (Invoke-WebRequest -UseBasicParsing -Uri 'http://127.0.0.1:8765/' -TimeoutSec 5).Content
}
function Stop-Volmax {
    if (!(Test-Port 8765)) {
        if (Test-Port 8780) { throw 'Порт 8780 занят без доступного VOLMAX Server. Остановите прежний сервер.' }
        return
    }
    $page = Get-LocalPage
    if ($page -notmatch 'VOLMAX Server|VOLMAX Mail Server' -or $page -notmatch 'const token="([A-Za-z0-9_-]{43})"') {
        throw 'На порту 8765 неизвестная служба. Ничего не остановлено.'
    }
    $token = $Matches[1]
    if ($page -notmatch 'id="build-version"') {
        throw 'Старая сборка не поддерживает безопасную автоматическую остановку. Один раз закройте Payments на всех устройствах, убедитесь в отсутствии отправки писем и остановите только прежний сервер Payments. Повторите запуск обновлятора.'
    }
    try {
        $result = Invoke-RestMethod -Uri 'http://127.0.0.1:8765/local/update/stop' -Method Post -Headers @{'X-Setup-Token'=$token;Origin='http://127.0.0.1:8765'} -ContentType 'application/json' -Body '{}' -TimeoutSec 45
        if (!$result.ok) { throw 'Сервер не подтвердил остановку.' }
    } catch {
        throw 'Безопасная остановка не подтверждена. Завершите все операции и дождитесь отправки почты. Никакие процессы принудительно не завершались.'
    }
    for ($i=0; $i -lt 60; $i++) {
        if (!(Test-Port 8765) -and !(Test-Port 8780)) { Start-Sleep -Seconds 2; return }
        Start-Sleep -Seconds 1
    }
    throw 'Сервер не остановился полностью. Файлы не заменены.'
}
function Assert-Hash([string]$File,[string]$Digest) {
    if ($Digest -notmatch '^sha256:([a-fA-F0-9]{64})$') { throw 'Нет контрольной суммы SHA256.' }
    $want = $Matches[1]
    if ((Get-FileHash -LiteralPath $File -Algorithm SHA256).Hash -ine $want) { throw 'SHA256 не совпадает. Установка отменена.' }
}
function Expand-Checked([string]$Zip,[string]$Destination) {
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $archive = [IO.Compression.ZipFile]::OpenRead($Zip)
    try {
        $base = [IO.Path]::GetFullPath($Destination).TrimEnd('\') + '\'
        foreach ($entry in $archive.Entries) {
            $name = $entry.FullName.Replace('/','\')
            $target = [IO.Path]::GetFullPath((Join-Path $base $name))
            if ([IO.Path]::IsPathRooted($name) -or $name.Contains(':') -or !$target.StartsWith($base,[StringComparison]::OrdinalIgnoreCase)) { throw 'Недопустимый путь в ZIP.' }
            if (($entry.ExternalAttributes -shr 16 -band 0xF000) -eq 0xA000) { throw 'Недопустимая ссылка в ZIP.' }
        }
    } finally { $archive.Dispose() }
    Expand-Archive -LiteralPath $Zip -DestinationPath $Destination
}
function Assert-Package([string]$Path,[string]$Tag) {
    foreach ($f in @('VERSION.txt','Payments.vbs','Create-Desktop-Shortcut.vbs','Update-Payments.bat','Update-Payments.ps1','VOLMAX.ico','python\python.exe','python\pythonw.exe','server\server.py','server\dist\index.html','server\approval_server\app.py')) {
        if (!(Test-Path -LiteralPath (Join-Path $Path $f) -PathType Leaf)) { throw "Неполный комплект: $f" }
    }
    if ((Get-Content -LiteralPath (Join-Path $Path 'VERSION.txt') -Raw).Trim() -ne $Tag) { throw 'Версия комплекта не совпадает.' }
    & (Join-Path $Path 'python\python.exe') -c "import server,mobile_host,flask,waitress,pywebpush; from approval_server.app import create_app"
    if ($LASTEXITCODE -ne 0) { throw 'Проверка Python не пройдена.' }
}
function Swap-Package([string]$Stage,[string]$Root,[string]$Previous) {
    $moved = $false
    try {
        if (Test-Path -LiteralPath $Root) {
            Move-Item -LiteralPath $Root -Destination $Previous
            $moved = $true
        }
        Move-Item -LiteralPath $Stage -Destination $Root
    } catch {
        if ($moved -and !(Test-Path -LiteralPath $Root)) { Move-Item -LiteralPath $Previous -Destination $Root }
        throw
    }
}
function Redirect-Launchers([string]$Root) {
    $cmd = '"' + (Join-Path $Root 'python\pythonw.exe') + '" "' + (Join-Path $Root 'server\server.py') + '" --background'
    $run = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run'
    $name = 'VOLMAX Payments Mail Server'
    if (Get-ItemProperty -LiteralPath $run -Name $name -ErrorAction SilentlyContinue) {
        Set-ItemProperty -LiteralPath $run -Name $name -Value $cmd
    }
    $protocol = 'HKCU:\Software\Classes\volmax-payments\shell\open\command'
    if (Test-Path -LiteralPath $protocol) { Set-Item -LiteralPath $protocol -Value $cmd }
    & cscript.exe //Nologo (Join-Path $Root 'Create-Desktop-Shortcut.vbs') --silent
    if ($LASTEXITCODE -ne 0) { throw 'Не удалось создать ярлык. Запустите Create-Desktop-Shortcut.vbs в рабочей папке.' }
}
function Invoke-SelfTest {
    if ((Get-BuildNumber 'v0.7.0-unified-pilot.17') -ne 17) { throw 'Version parse failed' }
    try { Get-BuildNumber 'v0.6.13-bundle.53'; throw 'accepted invalid tag' } catch { if ($_.Exception.Message -eq 'accepted invalid tag') { throw } }
    $tmp = Join-Path ([IO.Path]::GetTempPath()) ('VOLMAX-selftest-'+[guid]::NewGuid().ToString('N'))
    New-Item -ItemType Directory -Path $tmp | Out-Null
    try {
        $file = Join-Path $tmp 'check.txt'
        Set-Content -LiteralPath $file -Value 'test'
        Assert-Hash $file ('sha256:'+(Get-FileHash $file).Hash)
        try { Assert-Hash $file ('sha256:'+('0'*64)); throw 'accepted bad hash' } catch { if ($_.Exception.Message -eq 'accepted bad hash') { throw } }
        $old = Join-Path $tmp 'old'; $stage = Join-Path $tmp 'stage'; $prev = Join-Path $tmp 'prev'
        New-Item -ItemType Directory -Path $old,$stage | Out-Null
        Set-Content (Join-Path $old 'old.txt') 'old'
        Set-Content (Join-Path $stage 'new.txt') 'new'
        Swap-Package $stage $old $prev
        if (!(Test-Path (Join-Path $old 'new.txt')) -or !(Test-Path (Join-Path $prev 'old.txt'))) { throw 'Swap test failed' }
        $missing=Join-Path $tmp 'missing'; $second=Join-Path $tmp 'prev2'
        try { Swap-Package $missing $old $second; throw 'accepted missing stage' } catch { if ($_.Exception.Message -eq 'accepted missing stage') { throw } }
        if (!(Test-Path (Join-Path $old 'new.txt'))) { throw 'Rollback failed' }
        $zip = Join-Path $tmp 'safe.zip'; Compress-Archive -Path $file -DestinationPath $zip
        Expand-Checked $zip (Join-Path $tmp 'extracted')
        if (!(Test-Path (Join-Path $tmp 'extracted\check.txt'))) { throw 'Extract failed' }
        Write-Host 'Updater offline self-tests passed.'
    } finally { Remove-Item -LiteralPath $tmp -Recurse -Force }
}
if ($SelfTest) { Invoke-SelfTest; exit 0 }
$mutex = [Threading.Mutex]::new($false,'Local\VOLMAX-Payments-Updater')
$held = $false; $work = $null; $exitCode = 0
try {
    try { $held=$mutex.WaitOne(0) } catch [Threading.AbandonedMutexException] { $held=$true }
    if (!$held) { throw 'Обновлятор уже запущен.' }
    $base = Join-Path $env:LOCALAPPDATA 'VOLMAX'
    $root = Join-Path $base 'PaymentsApp'
    $data = Join-Path $base 'PaymentsMail'
    $backups = Join-Path $base 'PaymentsBackups'
    New-Item -ItemType Directory -Force -Path $base,$backups | Out-Null
    Write-Host 'ВОЛМАКС Платежи: проверка новых версий...' -ForegroundColor Cyan
    $releases = Invoke-RestMethod -UseBasicParsing -Uri "https://api.github.com/repos/$repo/releases?per_page=100" -Headers @{'User-Agent'='VOLMAX-Payments-Updater';Accept='application/vnd.github+json'} -TimeoutSec 30
    $release = @($releases | Where-Object { !$_.draft -and $_.published_at -and $_.tag_name -match $tagPattern } | Sort-Object { Get-BuildNumber $_.tag_name } -Descending | Select-Object -First 1)
    if ($release.Count -ne 1) { throw 'Не найдена опубликованная версия Payments.' }
    $tag = $release[0].tag_name
    $versionFile = Join-Path $root 'VERSION.txt'
    if (Test-Path -LiteralPath $root) {
        if (!(Test-Path -LiteralPath $versionFile)) { throw 'Неизвестная установка в PaymentsApp. Ничего не перезаписано.' }
        $installed=(Get-Content -LiteralPath $versionFile -Raw).Trim()
        if ((Get-BuildNumber $installed) -ge (Get-BuildNumber $tag)) {
            & cscript.exe //Nologo (Join-Path $root 'Create-Desktop-Shortcut.vbs') --silent
            if ($LASTEXITCODE -ne 0) { throw 'Не удалось восстановить ярлык Payments.' }
            Write-Host "Установлена актуальная версия: $installed. Ярлык обновлён." -ForegroundColor Green
            Write-Host "Рабочая папка: $root"
            return
        }
    }
    $asset = @($release[0].assets | Where-Object {$_.name -eq $assetName -and $_.state -eq 'uploaded'})
    if ($asset.Count -ne 1) { throw 'Архив сборки отсутствует.' }
    $expected = "https://github.com/$repo/releases/download/$tag/$assetName"
    if ($asset[0].browser_download_url -cne $expected -or $asset[0].size -le 0 -or $asset[0].size -gt 200MB) { throw 'Некорректный архив.' }
    Write-Host "Новая версия: $tag. Загрузка и проверка до остановки сервера..."
    $work = Join-Path $base ('PaymentsStage-'+[guid]::NewGuid().ToString('N'))
    New-Item -ItemType Directory -Path $work | Out-Null
    $zip = Join-Path $work 'release.zip'; $stage = Join-Path $work 'app'
    Invoke-WebRequest -UseBasicParsing -Uri $expected -OutFile $zip -TimeoutSec 180
    Assert-Hash $zip $asset[0].digest
    Expand-Checked $zip $stage
    Assert-Package $stage $tag
    Write-Host 'Закройте Payments на всех устройствах и завершите операции согласования и отправки.'
    if ((Read-Host 'Установить проверенное обновление? Введите Y') -notmatch '^[Yy]$') { Write-Host 'Отменено. Изменений нет.'; return }
    Stop-Volmax
    $stamp=(Get-Date -Format 'yyyyMMdd-HHmmss')+'-'+[guid]::NewGuid().ToString('N').Substring(0,8)
    $backup=Join-Path $backups $stamp
    New-Item -ItemType Directory -Path $backup | Out-Null
    if (Test-Path -LiteralPath $data) {
        Copy-Item -LiteralPath $data -Destination (Join-Path $backup 'PaymentsMail') -Recurse -Force
    }
    if ((Test-Port 8765) -or (Test-Port 8780)) { throw 'Сервер снова запущен. Файлы не заменены.' }
    Swap-Package $stage $root (Join-Path $backup 'PreviousApp')
    Redirect-Launchers $root
    Write-Host "Установлена $tag. Резервная копия: $backup" -ForegroundColor Green
    $wscript=Join-Path $env:SystemRoot 'System32\wscript.exe'
    Start-Process -FilePath $wscript -ArgumentList ('"'+(Join-Path $root 'Payments.vbs')+'"') -WorkingDirectory $root
    $ready=$false
    for ($i=0; $i -lt 60; $i++) {
        try {
            $page=Get-LocalPage
            if ($page -match ('id="build-version">'+[regex]::Escape($tag)+'</b>')) { $ready=$true; break }
        } catch {}
        Start-Sleep -Seconds 1
    }
    if (!$ready) { throw "Файлы установлены, но запуск новой версии не подтверждён. Копия: $backup. Не запускайте старую версию автоматически." }
    Write-Host "Сервер подтверждён: $tag" -ForegroundColor Green
    Write-Host 'Данные браузера, учётные данные Windows и мобильная база не заменялись.'
    Write-Host 'Для следующих обновлений — кнопка Обновить Payments в VOLMAX Server или Update-Payments.bat.'
} catch {
    $exitCode=1
    Write-Host ("ОБНОВЛЕНИЕ ОСТАНОВЛЕНО: "+$_.Exception.Message) -ForegroundColor Red
    Write-Host 'Не удаляйте PaymentsMail и PaymentsBackups. Автоматического отката базы нет.'
} finally {
    if ($work -and (Test-Path -LiteralPath $work)) { Remove-Item -LiteralPath $work -Recurse -Force -ErrorAction SilentlyContinue }
    if ($held) { $mutex.ReleaseMutex() }
    $mutex.Dispose()
    Read-Host 'Нажмите Enter для закрытия' | Out-Null
}
exit $exitCode
