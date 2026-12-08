@echo off
rem QuickBooks Desktop Invoice Connector for the Billing to QuickBooks page. Double-click with QuickBooks open.
set "QBC_SELF=%~f0"
powershell -NoProfile -ExecutionPolicy Bypass -Command "$t=[IO.File]::ReadAllText($env:QBC_SELF); $m='###'+'PS-BELOW'+'###'; $i=$t.IndexOf($m); $d=Join-Path $env:LOCALAPPDATA 'BillingQBConnector'; New-Item -ItemType Directory -Force -Path $d | Out-Null; $f=Join-Path $d 'connector.ps1'; [IO.File]::WriteAllText($f, $t.Substring($i+$m.Length)); & $f"
pause
exit /b
###PS-BELOW###
<#
  QuickBooks Desktop Invoice Connector - the live link for "Billing to QuickBooks" (BillingToIIF.html).

  Run it on the PC where QuickBooks Desktop is installed, with the company file open.
  It shows a 6-digit LINK CODE; type it in the billing page. The page can then:
    - read the lists (customers and jobs, items, classes, accounts, terms) straight from the open company file;
    - send invoices: this window checks every customer, item and class against QuickBooks, asks before creating
      anything missing (Y create / N skip), skips invoices already in QuickBooks, asks once more, then records them.
  Only this computer can reach it (127.0.0.1). Close the window to stop it.

  First run: open the company file as Admin in single-user mode; when QuickBooks asks whether to allow
  "Billing Invoice Connector", choose "Yes, always" and log in as Admin. Windows administrator rights are not needed.
  -Mode Install (also offered on first run) lets the billing page open this connector with one click.
#>
param(
  [ValidateSet('', 'Run', 'Install', 'Uninstall')][string]$Mode = '',
  [int]$Port = 47322,
  [string]$AppName = 'Billing Invoice Connector'
)
$ErrorActionPreference = 'Stop'
$inv = [Globalization.CultureInfo]::InvariantCulture
$Version = '1.0'
$Proto = 'billing-qb-connector'
$Home2 = Join-Path $env:LOCALAPPDATA 'BillingQBConnector'
function Say($t, $c = 'Gray') { Write-Host $t -ForegroundColor $c }
function Head($t) { Write-Host ''; Write-Host (' ' + $t + ' ') -ForegroundColor Black -BackgroundColor Cyan }

# ---------- text for qbXML (QuickBooks reads Latin-1 only; one character beyond it refuses the whole request) ----------
function X([string]$s) {
  $t = [System.Security.SecurityElement]::Escape($s); if (-not $t) { return '' }
  $sb = New-Object System.Text.StringBuilder
  foreach ($ch in $t.ToCharArray()) {
    $n = [int]$ch
    if ($n -ge 32 -and $n -le 126) { [void]$sb.Append($ch) }
    elseif ($n -ge 0x2010 -and $n -le 0x2015) { [void]$sb.Append('-') }
    elseif ($n -eq 0x2018 -or $n -eq 0x2019) { [void]$sb.Append('&apos;') }
    elseif ($n -eq 0x201C -or $n -eq 0x201D) { [void]$sb.Append('&quot;') }
    elseif ($n -eq 0x2026) { [void]$sb.Append('...') }
    elseif ($n -ge 161 -and $n -le 255) { [void]$sb.Append('&#' + $n + ';') }
    else { [void]$sb.Append(' ') }
  }
  $sb.ToString()
}
function Cents($v) { if ($null -eq $v -or "$v" -eq '') { return [int64]0 }; [int64][math]::Round([decimal]::Parse([string]$v, $inv) * 100) }
function Money([int64]$c) { ([decimal]$c / 100).ToString('0.00', $inv) }
function Cut([string]$s, [int]$n) { if ($s.Length -gt $n) { $s.Substring(0, $n) } else { $s } }

# ---------- answers in this window ----------
$script:AllYes = $false
function Ask([string]$q) {
  if ($script:AllYes) { Say "  $q  -> Yes (all)" DarkGray; return $true }
  Write-Host ''
  Write-Host ' ? ' -ForegroundColor Black -BackgroundColor Yellow -NoNewline; Write-Host (' ' + $q + ' ') -ForegroundColor Yellow -NoNewline
  Write-Host '[Y]es / [N]o / [A]ll yes ' -ForegroundColor White -NoNewline
  while ($true) {
    $k = $null
    try { $k = [Console]::ReadKey($true).KeyChar } catch { $k = (Read-Host)[0] }
    if ("$k" -match '^[Yy]$') { Write-Host 'Yes' -ForegroundColor Green; return $true }
    if ("$k" -match '^[Aa]$') { Write-Host 'Yes to all' -ForegroundColor Green; $script:AllYes = $true; return $true }
    if ("$k" -match '^[Nn]$') { Write-Host 'No' -ForegroundColor Red; return $false }
  }
}

# ---------- one-click open from the billing page (HKCU only, no admin rights) ----------
function Install() {
  New-Item -ItemType Directory -Force -Path $Home2 | Out-Null
  $dest = Join-Path $Home2 'connector.ps1'
  if ($PSCommandPath -and ((Resolve-Path -LiteralPath $PSCommandPath).Path -ne $dest)) { Copy-Item -LiteralPath $PSCommandPath -Destination $dest -Force }
  $ps = Join-Path $env:WINDIR 'System32\WindowsPowerShell\v1.0\powershell.exe'
  $k = "HKCU:\Software\Classes\$Proto"
  New-Item -Path $k -Force | Out-Null
  Set-ItemProperty -Path $k -Name '(default)' -Value 'URL:Billing QuickBooks connector'
  Set-ItemProperty -Path $k -Name 'URL Protocol' -Value ''
  New-Item -Path "$k\shell\open\command" -Force | Out-Null
  Set-ItemProperty -Path "$k\shell\open\command" -Name '(default)' -Value ('"' + $ps + '" -NoProfile -ExecutionPolicy Bypass -NoExit -File "' + $dest + '" -Mode Run')
  Say '  One-click open is set up for this Windows user. The billing page''s "Open connector" button now starts this window.' Green
}
function Uninstall() {
  Remove-Item -Path "HKCU:\Software\Classes\$Proto" -Recurse -Force -ErrorAction SilentlyContinue
  Say '  One-click open removed.' Green
}
if ($Mode -eq 'Install') { Install; exit 0 }
if ($Mode -eq 'Uninstall') { Uninstall; exit 0 }

# first run: offer one-click open (before a 32-bit relaunch, which runs with -Mode Run)
if (-not (Test-Path "HKCU:\Software\Classes\$Proto") -and $Mode -ne 'Run') {
  if (Ask 'Let the billing page open this connector with one click from now on (this Windows user only)?') { try { Install } catch { Say "  Could not set it up: $($_.Exception.Message)" Red } }
} elseif ($Mode -ne 'Run' -and $PSCommandPath) {
  # one-click open is set up: keep its copy the same as this (possibly newer) version
  try {
    $dest = Join-Path $Home2 'connector.ps1'
    if ((Resolve-Path -LiteralPath $PSCommandPath).Path -ne $dest) { New-Item -ItemType Directory -Force -Path $Home2 | Out-Null; Copy-Item -LiteralPath $PSCommandPath -Destination $dest -Force }
  } catch { }
}

# ---------- QuickBooks SDK (QBXMLRP2 may be registered for 32-bit programs only) ----------
try { $script:rp = New-Object -ComObject QBXMLRP2.RequestProcessor }
catch {
  $ps32 = Join-Path $env:WINDIR 'SysWOW64\WindowsPowerShell\v1.0\powershell.exe'
  if ([IntPtr]::Size -eq 8 -and (Test-Path $ps32) -and $PSCommandPath) { & $ps32 -NoProfile -ExecutionPolicy Bypass -File $PSCommandPath -Mode Run -Port $Port -AppName $AppName; exit $LASTEXITCODE }
  Say 'The QuickBooks SDK (QBXMLRP2) is not on this PC. Run this on the PC where QuickBooks Desktop is installed.' Red; exit 2
}
$script:ticket = $null
function Send([string]$body) {
  $xml = '<?xml version="1.0" encoding="utf-8"?><?qbxml version="13.0"?><QBXML><QBXMLMsgsRq onError="continueOnError">' + $body + '</QBXMLMsgsRq></QBXML>'
  $resp = [regex]::Replace($script:rp.ProcessRequest($script:ticket, $xml), '[\x00-\x08\x0B\x0C\x0E-\x1F]|&#(x0*([0-8bBcCeEfF]|1[0-9a-fA-F])|0*([0-8]|1[124-9]|2[0-9]|3[01]));', ' ')
  ([xml]$resp).QBXML.QBXMLMsgsRs
}
function Ok($rs) { $null -ne $rs -and ($rs.statusCode -eq '0' -or $rs.statusCode -eq '1') }
function Open-QB() { $script:rp.OpenConnection2('', $AppName, 1); $script:ticket = $script:rp.BeginSession('', 2) }
function Close-QB() { try { if ($script:ticket) { $script:rp.EndSession($script:ticket) } } catch { }; try { $script:rp.CloseConnection() } catch { }; $script:ticket = $null }
function Rets($rs) { if ($rs) { foreach ($n in $rs.ChildNodes) { if ($n.NodeType -eq 'Element') { $n } } } }   # the records of one answer, one by one

# ---------- read the lists ----------
function Get-Lists() {
  $out = [ordered]@{ format = 'billing-qb-lists'; version = 1; company = ''; customers = @(); hiddenCustomers = 0; items = @(); classes = @(); accounts = @(); terms = @() }
  try { $c = (Send '<CompanyQueryRq/>').CompanyQueryRs; if ($c -and $c.CompanyRet) { $out.company = "$($c.CompanyRet.CompanyName)" } } catch { }
  $cust = New-Object System.Collections.ArrayList; $hid = 0
  foreach ($r in (Rets (Send '<CustomerQueryRq><ActiveStatus>All</ActiveStatus></CustomerQueryRq>').CustomerQueryRs)) { if ("$($r.IsActive)" -eq 'false') { $hid++ } else { [void]$cust.Add("$($r.FullName)") } }
  $out.customers = @($cust.ToArray()); $out.hiddenCustomers = $hid
  $items = New-Object System.Collections.ArrayList
  foreach ($r in (Rets (Send '<ItemQueryRq><ActiveStatus>ActiveOnly</ActiveStatus></ItemQueryRq>').ItemQueryRs)) {
    if (-not $r.FullName) { continue }
    $acc = ''; $desc = ''
    if ($r.SalesOrPurchase) { $acc = "$($r.SalesOrPurchase.AccountRef.FullName)"; $desc = "$($r.SalesOrPurchase.Desc)" }
    elseif ($r.SalesAndPurchase) { $acc = "$($r.SalesAndPurchase.IncomeAccountRef.FullName)"; $desc = "$($r.SalesAndPurchase.SalesDesc)" }
    else { if ($r.IncomeAccountRef) { $acc = "$($r.IncomeAccountRef.FullName)" }; if ($r.SalesDesc) { $desc = "$($r.SalesDesc)" } elseif ($r.ItemDesc) { $desc = "$($r.ItemDesc)" } }
    [void]$items.Add([ordered]@{ name = "$($r.FullName)"; type = ("$($r.LocalName)" -replace '^Item', '' -replace 'Ret$', ''); accnt = $acc; desc = $desc })
  }
  $out.items = @($items.ToArray())
  $out.classes = @(Rets (Send '<ClassQueryRq><ActiveStatus>ActiveOnly</ActiveStatus></ClassQueryRq>').ClassQueryRs | ForEach-Object { "$($_.FullName)" })
  $out.accounts = @(Rets (Send '<AccountQueryRq><ActiveStatus>ActiveOnly</ActiveStatus></AccountQueryRq>').AccountQueryRs | ForEach-Object { [ordered]@{ name = "$($_.FullName)"; type = "$($_.AccountType)" } })
  $t = @(); foreach ($q in @('StandardTermsQueryRq', 'DateDrivenTermsQueryRq')) { try { $rs = (Send "<$q><ActiveStatus>ActiveOnly</ActiveStatus></$q>").ChildNodes | Select-Object -First 1; $t += @(Rets $rs | ForEach-Object { "$($_.Name)" }) } catch { } }
  $out.terms = $t
  Say ("  Read {0} customers and jobs, {1} items, {2} classes, {3} accounts{4}." -f $out.customers.Count, $out.items.Count, $out.classes.Count, $out.accounts.Count, $(if ($out.company) { " from $($out.company)" } else { '' })) Green
  $out
}

# ---------- record invoices ----------
function Add-Path($list, [string]$full, [scriptblock]$add) {
  # adds each missing level of PARENT:CHILD, parents first; $list maps lower-case full names
  $parts = $full.Split(':'); $path = ''
  for ($i = 0; $i -lt $parts.Count; $i++) {
    $parent = $path; $path = $(if ($path) { $path + ':' + $parts[$i] } else { $parts[$i] })
    if ($list.ContainsKey($path.ToLowerInvariant())) { continue }
    $par = $(if ($parent) { "<ParentRef><FullName>$(X $parent)</FullName></ParentRef>" } else { '' })
    $r = & $add $parts[$i] $par ($i -eq $parts.Count - 1)
    if (Ok $r) { $list[$path.ToLowerInvariant()] = $path; Say "    created '$path'" Green } else { Say "    could not create '$path': $($r.statusMessage)" Red; return $false }
  }
  $true
}
function Send-Invoices($batch) {
  $results = New-Object System.Collections.ArrayList
  $note = { param($key, $status, $txn, $details) [void]$results.Add([ordered]@{ key = "$key"; status = $status; txnId = "$txn"; details = $details }) }
  $invs = @($batch.invoices)
  Head "INVOICES FROM THE BILLING PAGE: $($invs.Count)"
  $cust = @{}; foreach ($r in (Rets (Send '<CustomerQueryRq><ActiveStatus>All</ActiveStatus></CustomerQueryRq>').CustomerQueryRs)) { $cust["$($r.FullName)".ToLowerInvariant()] = "$($r.FullName)" }
  $items = @{}; foreach ($r in (Rets (Send '<ItemQueryRq><ActiveStatus>All</ActiveStatus></ItemQueryRq>').ItemQueryRs)) { if ($r.FullName) { $items["$($r.FullName)".ToLowerInvariant()] = "$($r.FullName)" } }
  $classes = @{}; foreach ($r in (Rets (Send '<ClassQueryRq><ActiveStatus>All</ActiveStatus></ClassQueryRq>').ClassQueryRs)) { $classes["$($r.FullName)".ToLowerInvariant()] = "$($r.FullName)" }
  $accts = @{}; $accType = @{}; foreach ($r in (Rets (Send '<AccountQueryRq><ActiveStatus>All</ActiveStatus></AccountQueryRq>').AccountQueryRs)) { $accts["$($r.FullName)".ToLowerInvariant()] = "$($r.FullName)"; $accType["$($r.FullName)".ToLowerInvariant()] = "$($r.AccountType)" }

  # class chosen here, from the classes in QuickBooks
  if ($batch.askClass) {
    $clsList = @($classes.Values | Sort-Object)
    Head "CLASSES IN QUICKBOOKS: $($clsList.Count)"
    for ($c = 0; $c -lt $clsList.Count; $c++) { Say ("  {0,3}. {1}" -f ($c + 1), $clsList[$c]) White }
    Say '    0. No class' White
    $groups = [ordered]@{}
    foreach ($i in $invs) { $t = "$($i.type)"; if (-not $groups.Contains($t)) { $groups[$t] = New-Object System.Collections.ArrayList }; [void]$groups[$t].Add($i) }
    $same = $null
    if ($groups.Count -gt 1) {
      Write-Host ''
      Write-Host ' ? ' -ForegroundColor Black -BackgroundColor Yellow -NoNewline; Write-Host ' One class for all invoices, or a class for each return type? ' -ForegroundColor Yellow -NoNewline
      Write-Host '[O]ne for all / [E]ach type ' -ForegroundColor White -NoNewline
      while ($true) {
        $k = $null
        try { $k = [Console]::ReadKey($true).KeyChar } catch { $k = (Read-Host)[0] }
        if ("$k" -match '^[Oo]$') { Write-Host 'One for all' -ForegroundColor Green; $same = $true; break }
        if ("$k" -match '^[Ee]$') { Write-Host 'Each type' -ForegroundColor Green; $same = $false; break }
      }
    }
    $pick = {
      param($what)
      while ($true) {
        $a = Read-Host "  Class number for $what (0 = no class)"
        $n = 0
        if ([int]::TryParse("$a".Trim(), [ref]$n) -and $n -ge 0 -and $n -le $clsList.Count) { if ($n -eq 0) { return '' } else { return $clsList[$n - 1] } }
        Say "  Type a number from 0 to $($clsList.Count)." Red
      }
    }
    $setCls = { param($list, $name) foreach ($i in $list) { $i.class = $name; foreach ($l in @($i.lines)) { $l.class = $name } } }
    if ($groups.Count -le 1 -or $same) {
      $name = & $pick "all $($invs.Count) invoice(s)"
      & $setCls $invs $name
      Say "  Class for all invoices: $(if ($name) { $name } else { '(none)' })" Green
    } else {
      foreach ($t in @($groups.Keys)) {
        $name = & $pick "$(if ($t) { $t } else { 'no return type' }) ($($groups[$t].Count) invoice(s))"
        & $setCls $groups[$t] $name
        Say "    $(if ($t) { $t } else { 'no return type' }): $(if ($name) { $name } else { '(none)' })" Green
      }
    }
  }

  # what is missing
  $needCust = New-Object System.Collections.ArrayList; $needItem = [ordered]@{}; $needClass = New-Object System.Collections.ArrayList
  foreach ($i in $invs) {
    if ($i.customer -and -not $cust.ContainsKey("$($i.customer)".ToLowerInvariant()) -and -not $needCust.Contains("$($i.customer)")) { [void]$needCust.Add("$($i.customer)") }
    foreach ($cn in @(@($i.class) + @(@($i.lines) | ForEach-Object { $_.class }))) { if ($cn -and -not $classes.ContainsKey("$cn".ToLowerInvariant()) -and -not $needClass.Contains("$cn")) { [void]$needClass.Add("$cn") } }
    foreach ($l in @($i.lines)) { if ($l.item -and -not $items.ContainsKey("$($l.item)".ToLowerInvariant()) -and -not $needItem.Contains("$($l.item)")) { $needItem["$($l.item)"] = $l } }
  }
  # income accounts (ledgers) the new items need
  $needAcct = New-Object System.Collections.ArrayList; $noAcct = New-Object System.Collections.ArrayList
  foreach ($n in @($needItem.Keys)) {
    $acct = "$($needItem[$n].incomeAccount)"
    if (-not $acct) { [void]$noAcct.Add($n); continue }
    if (-not $accts.ContainsKey($acct.ToLowerInvariant()) -and -not $needAcct.Contains($acct)) { [void]$needAcct.Add($acct) }
  }
  foreach ($n in $noAcct) { $needItem.Remove($n) }

  # one list of everything to create, then one answer
  $total = $needAcct.Count + $needCust.Count + $needClass.Count + $needItem.Count
  if ($noAcct.Count) {
    Head "ITEMS THAT CANNOT BE CREATED: $($noAcct.Count)"
    foreach ($n in $noAcct) { Say "  $n  (no income account set in step 4 of the billing page: its invoices are skipped)" Red }
  }
  $mode = 'none'
  if ($total) {
    Head "MISSING IN QUICKBOOKS: $total TO CREATE"
    if ($needAcct.Count)  { Say ''; Say "  Income accounts (ledgers): $($needAcct.Count)" Cyan;  foreach ($n in $needAcct)  { Say "    + $n" White } }
    if ($needCust.Count)  { Say ''; Say "  Customers and jobs: $($needCust.Count)" Cyan;          foreach ($n in $needCust)  { Say "    + $n" White } }
    if ($needClass.Count) { Say ''; Say "  Classes: $($needClass.Count)" Cyan;                    foreach ($n in $needClass) { Say "    + $n" White } }
    if ($needItem.Count)  { Say ''; Say "  Service items: $($needItem.Count)" Cyan;               foreach ($n in @($needItem.Keys)) { Say "    + $n  -> posts to '$($needItem[$n].incomeAccount)'" White } }
    Say ''
    Say '  If you skip: invoices whose customer or item is missing are skipped; a missing class is left off the invoice.' DarkGray
    Write-Host ''
    Write-Host ' ? ' -ForegroundColor Black -BackgroundColor Yellow -NoNewline; Write-Host " Create all $total now? " -ForegroundColor Yellow -NoNewline
    Write-Host '[Y]es, all / [N]o, skip / [C]hoose one by one ' -ForegroundColor White -NoNewline
    while ($true) {
      $k = $null
      try { $k = [Console]::ReadKey($true).KeyChar } catch { $k = (Read-Host)[0] }
      if ("$k" -match '^[Yy]$') { Write-Host 'Yes, all' -ForegroundColor Green; $mode = 'all'; break }
      if ("$k" -match '^[Nn]$') { Write-Host 'No, skip' -ForegroundColor Red; $mode = 'none'; break }
      if ("$k" -match '^[Cc]$') { Write-Host 'Choose' -ForegroundColor Cyan; $mode = 'choose'; break }
    }
  }
  $script:AllYes = $false
  $want = { param($q) if ($mode -eq 'all') { $true } elseif ($mode -eq 'choose') { Ask $q } else { $false } }

  if ($mode -ne 'none') {
    if ($needAcct.Count) {
      Head 'CREATING INCOME ACCOUNTS'
      foreach ($n in $needAcct) {
        if (& $want "Create income account '$n'? (No: items posting to it are not created)") {
          $null = Add-Path $accts $n { param($name, $par, $last) (Send "<AccountAddRq><AccountAdd><Name>$(X (Cut $name 31))</Name>$par<AccountType>Income</AccountType></AccountAdd></AccountAddRq>").AccountAddRs }
        }
      }
    }
    if ($needCust.Count) {
      Head 'CREATING CUSTOMERS'
      foreach ($n in $needCust) {
        if (& $want "Create customer '$n'? (No: its invoices are skipped)") {
          $null = Add-Path $cust $n { param($name, $par, $last) (Send "<CustomerAddRq><CustomerAdd><Name>$(X (Cut $name 41))</Name>$par</CustomerAdd></CustomerAddRq>").CustomerAddRs }
        }
      }
    }
    if ($needClass.Count) {
      Head 'CREATING CLASSES'
      foreach ($n in $needClass) {
        if (& $want "Create class '$n'? (No: those invoices are recorded without it)") {
          $null = Add-Path $classes $n { param($name, $par, $last) (Send "<ClassAddRq><ClassAdd><Name>$(X (Cut $name 31))</Name>$par</ClassAdd></ClassAddRq>").ClassAddRs }
        }
      }
    }
    if ($needItem.Count) {
      Head 'CREATING SERVICE ITEMS'
      foreach ($n in @($needItem.Keys)) {
        $l = $needItem[$n]; $acct = "$($l.incomeAccount)"
        if (-not $accts.ContainsKey($acct.ToLowerInvariant())) { Say "  Item '$n' not created: income account '$acct' is not in QuickBooks. Its invoices are skipped." Yellow; continue }
        $acctName = $accts[$acct.ToLowerInvariant()]
        if (& $want "Create service item '$n' posting to '$acctName'? (No: its invoices are skipped)") {
          $desc = "$($l.description)"
          $null = Add-Path $items $n { param($name, $par, $last) (Send "<ItemServiceAddRq><ItemServiceAdd><Name>$(X (Cut $name 31))</Name>$par<SalesOrPurchase><Desc>$(X (Cut $(if ($last) { $desc } else { $name }) 4000))</Desc><AccountRef><FullName>$(X $acctName)</FullName></AccountRef></SalesOrPurchase></ItemServiceAdd></ItemServiceAddRq>").ItemServiceAddRs }
        }
      }
    }
  }

  # check each invoice
  Head 'CHECKING'
  $plan = @()
  foreach ($i in $invs) {
    $label = "$(if ($i.number) { '#' + $i.number + ' ' } else { '' })$($i.date) $($i.customer) $($i.total)"; $msgs = @(); $status = 'Ready'; $txn = ''
    if (-not $cust.ContainsKey("$($i.customer)".ToLowerInvariant())) { $status = 'Skipped'; $msgs += "customer '$($i.customer)' is not in QuickBooks" }
    if ("$($i.number)".Length -gt 11) { $status = 'Problem'; $msgs += "invoice number is longer than 11 characters" }
    if ($status -eq 'Ready') {
      if ("$($i.number)") { $q = "<InvoiceQueryRq><RefNumber>$(X $i.number)</RefNumber></InvoiceQueryRq>" }
      else { $q = "<InvoiceQueryRq><TxnDateRangeFilter><FromTxnDate>$($i.date)</FromTxnDate><ToTxnDate>$($i.date)</ToTxnDate></TxnDateRangeFilter><EntityFilter><FullName>$(X $i.customer)</FullName></EntityFilter></InvoiceQueryRq>" }
      $dup = @(Rets (Send $q).InvoiceQueryRs) | Where-Object { "$($_.CustomerRef.FullName)" -eq $cust["$($i.customer)".ToLowerInvariant()] -and ("$($i.number)" -or (Cents $_.Subtotal) -eq (Cents $i.total)) } | Select-Object -First 1
      if ($dup) { $status = 'Already in QuickBooks'; $txn = "$($dup.TxnID)"; $msgs += "invoice $($dup.RefNumber) of $($dup.TxnDate), total $($dup.Subtotal)" }
    }
    $head = ''
    if ($i.class) { if ($classes.ContainsKey("$($i.class)".ToLowerInvariant())) { $head += "<ClassRef><FullName>$(X $classes["$($i.class)".ToLowerInvariant()])</FullName></ClassRef>" } else { $msgs += "class '$($i.class)' not in QuickBooks: recorded without it" } }
    if ($i.arAccount) {
      $ak = "$($i.arAccount)".ToLowerInvariant()
      if ($accts.ContainsKey($ak) -and $accType[$ak] -eq 'AccountsReceivable') { $head += "<ARAccountRef><FullName>$(X $accts[$ak])</FullName></ARAccountRef>" } else { $msgs += "A/R account '$($i.arAccount)' not found: QuickBooks' own A/R account is used" }
    }
    $lines = ''; $sum = [int64]0
    foreach ($l in @($i.lines)) {
      if (-not $l.item -or -not $items.ContainsKey("$($l.item)".ToLowerInvariant())) { if ($status -eq 'Ready') { $status = 'Skipped' }; $msgs += "item '$($l.item)' is not in QuickBooks"; continue }
      $sum += Cents $l.amount
      $lc = $(if ($l.class -and $classes.ContainsKey("$($l.class)".ToLowerInvariant())) { "<ClassRef><FullName>$(X $classes["$($l.class)".ToLowerInvariant()])</FullName></ClassRef>" } else { '' })
      $amt = $(if ($l.qty) { "<Quantity>$($l.qty)</Quantity><Rate>$($l.rate)</Rate>$lc" } else { "$lc<Amount>$($l.amount)</Amount>" })
      $lines += "<InvoiceLineAdd><ItemRef><FullName>$(X $items["$($l.item)".ToLowerInvariant()])</FullName></ItemRef><Desc>$(X (Cut "$($l.description)" 4000))</Desc>$amt</InvoiceLineAdd>"
    }
    if ($status -eq 'Ready' -and $sum -ne (Cents $i.total)) { $status = 'Problem'; $msgs += "lines add to $(Money $sum), the invoice total is $($i.total)" }
    $plan += [pscustomobject]@{ i = $i; label = $label; status = $status; txn = $txn; msgs = $msgs; head = $head; lines = $lines }
    $color = @{ 'Ready' = 'White'; 'Already in QuickBooks' = 'Cyan'; 'Skipped' = 'Yellow'; 'Problem' = 'Red' }[$status]
    Say ("  {0,-22} {1}" -f $status, $label) $color
    foreach ($m in $msgs) { Say "      - $m" DarkGray }
  }
  $ready = @($plan | Where-Object { $_.status -eq 'Ready' })
  if ($ready.Count) {
    Head 'READY INVOICES BY CLASS'
    $ready | Group-Object { $c = "$($_.i.class)"; if ($c) { $c } else { '(no class)' } } | Sort-Object Name | ForEach-Object {
      $sum = [int64]0; foreach ($x in $_.Group) { $sum += Cents $x.i.total }
      Say ("  {0,-30} {1,4} invoice(s)  {2,12}" -f $_.Name, $_.Count, (Money $sum)) White
    }
  }
  foreach ($x in $plan) { if ($x.status -ne 'Ready') { & $note $x.i.key $x.status $x.txn ($x.msgs -join '; ') } }
  if (-not $ready.Count) { Say '  Nothing to record.' Yellow; return @($results.ToArray()) }
  $script:AllYes = $false
  if (-not (Ask "Record $($ready.Count) invoice(s) in QuickBooks now?")) {
    foreach ($x in $ready) { & $note $x.i.key 'Not recorded' '' 'you answered No' }
    return @($results.ToArray())
  }
  foreach ($x in $ready) {
    $i = $x.i
    $refx = $(if ("$($i.number)") { "<RefNumber>$(X $i.number)</RefNumber>" } else { '' })
    $addr = ''; $k = 1; foreach ($ln in @($i.billTo)) { if ($k -le 5 -and $ln) { $addr += "<Addr$k>$(X (Cut "$ln" 41))</Addr$k>"; $k++ } }
    $terms = $(if ($i.terms) { "<TermsRef><FullName>$(X $i.terms)</FullName></TermsRef>" } else { '' })
    $due = $(if ($i.dueDate) { "<DueDate>$($i.dueDate)</DueDate>" } else { '' })
    $memo = $(if ($i.memo) { "<Memo>$(X (Cut "$($i.memo)" 4000))</Memo>" } else { '' })
    $body = "<InvoiceAddRq><InvoiceAdd><CustomerRef><FullName>$(X $cust["$($i.customer)".ToLowerInvariant()])</FullName></CustomerRef>$($x.head)<TxnDate>$($i.date)</TxnDate>$refx$(if ($addr) { "<BillAddress>$addr</BillAddress>" })<IsPending>false</IsPending>$terms$due$memo$($x.lines)</InvoiceAdd></InvoiceAddRq>"
    $rs = $null; try { $rs = (Send $body).InvoiceAddRs } catch { & $note $i.key 'Problem' '' "QuickBooks stopped: $($_.Exception.Message)"; Say "  STOPPED   $($x.label)" Red; continue }
    if ($rs.statusCode -ne '0' -and $terms -and "$($rs.statusMessage)" -match 'Terms') { $rs = (Send $body.Replace($terms, '')).InvoiceAddRs; $x.msgs += "terms '$($i.terms)' not in QuickBooks: recorded without terms" }
    if ($rs.statusCode -eq '0') { $t = "$($rs.InvoiceRet.TxnID)"; Say "  RECORDED  $($x.label)  (#$($rs.InvoiceRet.RefNumber))" Green; & $note $i.key 'Recorded' $t ((@("QuickBooks invoice #$($rs.InvoiceRet.RefNumber)") + $x.msgs) -join '; ') }
    else { Say "  FAILED    $($x.label): $($rs.statusMessage)" Red; & $note $i.key 'Problem' '' "QuickBooks said: $($rs.statusMessage)" }
  }
  @($results.ToArray())
}

# ---------- the link (this computer only) ----------
function Reply($stream, [int]$code, [string]$body) {
  $b = [Text.Encoding]::UTF8.GetBytes($body)
  $word = @{ 200 = 'OK'; 204 = 'No Content'; 400 = 'Bad Request'; 403 = 'Forbidden'; 404 = 'Not Found'; 500 = 'Error' }[$code]
  $h = "HTTP/1.1 $code $word`r`nContent-Type: application/json; charset=utf-8`r`nContent-Length: $($b.Length)`r`nAccess-Control-Allow-Origin: *`r`nAccess-Control-Allow-Methods: GET, POST, OPTIONS`r`nAccess-Control-Allow-Headers: Content-Type`r`nAccess-Control-Allow-Private-Network: true`r`nCache-Control: no-store`r`nConnection: close`r`n`r`n"
  $hb = [Text.Encoding]::ASCII.GetBytes($h); $stream.Write($hb, 0, $hb.Length); if ($b.Length) { $stream.Write($b, 0, $b.Length) }; $stream.Flush()
}
function ReadRequest($stream) {
  $buf = New-Object System.IO.MemoryStream; $one = New-Object byte[] 1; $tail = ''
  while ($true) {
    $n = $stream.Read($one, 0, 1); if ($n -le 0) { return $null }
    $buf.WriteByte($one[0]); $tail += [char]$one[0]; if ($tail.Length -gt 4) { $tail = $tail.Substring($tail.Length - 4) }
    if ($tail -eq "`r`n`r`n") { break }; if ($buf.Length -gt 65536) { return $null }
  }
  $lines = [Text.Encoding]::ASCII.GetString($buf.ToArray()) -split "`r`n"; $first = $lines[0] -split ' '; $hdr = @{}
  for ($i = 1; $i -lt $lines.Count; $i++) { $c = $lines[$i].IndexOf(':'); if ($c -gt 0) { $hdr[$lines[$i].Substring(0, $c).Trim()] = $lines[$i].Substring($c + 1).Trim() } }
  $len = 0; if ($hdr['Content-Length']) { $len = [int]$hdr['Content-Length'] }
  if ($len -gt 52428800) { return $null }
  $body = New-Object byte[] $len; $got = 0
  while ($got -lt $len) { $n = $stream.Read($body, $got, $len - $got); if ($n -le 0) { break }; $got += $n }
  [pscustomobject]@{ method = $first[0]; path = $(if ($first.Count -gt 1) { $first[1] } else { '' }); headers = $hdr; body = [Text.Encoding]::UTF8.GetString($body, 0, $got) }
}
function Json($v) { ConvertTo-Json -InputObject $v -Depth 6 -Compress }

try { $Host.UI.RawUI.WindowTitle = 'QuickBooks Invoice Connector' } catch { }
Write-Host ''
Write-Host '  ======================================================  ' -ForegroundColor Cyan
Write-Host ('     QUICKBOOKS DESKTOP INVOICE CONNECTOR  (v' + $Version + ')') -ForegroundColor Yellow
Write-Host '  ======================================================  ' -ForegroundColor Cyan
Say '  1. Keep QuickBooks Desktop open with your company file.'
Say '  2. In QuickBooks choose Window > Close All (open windows slow every entry).'
Say '  First time only: log in as Admin in single-user mode and choose "Yes, always"'
Say "  when QuickBooks asks about '$AppName'."
$code = '{0:D6}' -f (Get-Random -Minimum 0 -Maximum 1000000)
$l = New-Object System.Net.Sockets.TcpListener ([System.Net.IPAddress]::Loopback, $Port)
try { $l.Start() } catch { Say "  Port $Port is in use. Is the connector already open in another window?" Red; exit 2 }
Write-Host ''
Write-Host '  LINK CODE:  ' -ForegroundColor White -NoNewline; Write-Host (" $code ") -ForegroundColor Black -BackgroundColor Yellow
Say '  Type this code in the billing page (step 1, Connect to QuickBooks). Close this window to stop.' Gray
while ($true) {
  $c = $l.AcceptTcpClient(); $st = $c.GetStream(); $st.ReadTimeout = 30000
  try {
    $rq = ReadRequest $st
    if (-not $rq) { continue }
    $hostH = "$($rq.headers['Host'])"
    if ($hostH -ne "127.0.0.1:$Port" -and $hostH -ne "localhost:$Port") { Reply $st 403 '{"ok":false,"error":"wrong host"}'; continue }
    if ($rq.method -eq 'OPTIONS') { Reply $st 204 ''; continue }
    if ($rq.method -eq 'GET' -and $rq.path -eq '/hello') { Reply $st 200 ('{"ok":true,"app":"billing-qb-connector","version":"' + $Version + '"}'); continue }
    if ($rq.method -ne 'POST' -or $rq.path -ne '/run') { Reply $st 404 '{"ok":false,"error":"not found"}'; continue }
    $j = $null; try { $j = $rq.body | ConvertFrom-Json } catch { }
    if (-not $j -or "$($j.code)" -ne $code) { Say '  A request came with the wrong link code: refused.' Yellow; Reply $st 403 '{"ok":false,"error":"wrong link code"}'; continue }
    $action = "$($j.action)"
    if ($action -ne 'lists' -and $action -ne 'apply') { Reply $st 400 '{"ok":false,"error":"unknown action"}'; continue }
    Write-Host ''; Say "  $((Get-Date).ToString('HH:mm'))  The billing page asked to $(if ($action -eq 'lists') { 'read the QuickBooks lists' } else { 'record invoices' })." Cyan
    try {
      Open-QB
      if ($action -eq 'lists') { Reply $st 200 (Json (Get-Lists)) }
      else {
        $batch = $null; try { $batch = "$($j.batchText)" | ConvertFrom-Json } catch { }
        if (-not $batch -or -not $batch.invoices) { Reply $st 400 '{"ok":false,"error":"no invoices were sent"}' }
        else { $items = Send-Invoices $batch; Reply $st 200 (Json ([ordered]@{ ok = $true; format = 'billing-qb-result'; items = @($items) })) }
      }
    } catch {
      $m = $_.Exception.Message
      Say "  QuickBooks problem: $m" Red
      Reply $st 500 (Json ([ordered]@{ ok = $false; error = "QuickBooks: $m. Is QuickBooks open with the company file, and was this connector allowed?" }))
    } finally { Close-QB }
    Say '  Done. Waiting for the billing page... (close this window to stop)' DarkGray
  } catch { Say "  Link problem: $($_.Exception.Message)" Red; try { Reply $st 500 '{"ok":false,"error":"link problem"}' } catch { } }
  finally { try { $c.Close() } catch { } }
}
