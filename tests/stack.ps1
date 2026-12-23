param([ValidateSet('up','down')][string]$Action='up')
$ErrorActionPreference='Stop'
# Use the project's prebuilt local images and separate, disposable databases.
$services=Resolve-Path (Join-Path $PSScriptRoot '..\..\..\ecom-api-mservices')
$account=Join-Path $services 'setting-service'
$checkout=Join-Path $services 'checkout-service'
$env:AUTH_PORT='28081'
$env:SETTINGS_PORT='28083'
$env:MAILPIT_PORT='28025'
$env:SETTINGS_DB_PORT='23308'
$env:SERVER_PORT='28082'
$env:MYSQL_PORT='23307'
$env:CHECKOUT_NETWORK='accart-mobile-test-only'
$env:CHECKOUT_NETWORK_EXTERNAL='false'
$env:CHECKOUT_DB_URL='jdbc:mysql://checkout-mysql:3306/checkout_db?connectionTimeZone=UTC&sslMode=REQUIRED'
$composeArgs=if($Action -eq 'up'){@('up','-d','--wait','--no-build','--pull','never')}else{@('down','--volumes')}
docker compose -p accart-mobile-test-account -f "$account\docker-compose.yml" -f "$account\docker-compose.mailpit.yml" -f "$PSScriptRoot\accounts.yaml" @composeArgs
if($LASTEXITCODE -ne 0){exit $LASTEXITCODE}
docker compose -p accart-mobile-test-checkout -f "$checkout\docker-compose.yml" -f "$PSScriptRoot\checkouts.yaml" @composeArgs
exit $LASTEXITCODE