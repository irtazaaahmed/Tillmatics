$d = Get-Content 'node_modules\sileo\dist\index.js' -Raw
$out = @()
foreach ($p in @('roundness', 'fill', 'data-sileo-description', 'styles.title')) {
  $o = 0; $hits = 0
  while ((($i = $d.IndexOf($p, $o)) -ge 0) -and ($hits -lt 4)) {
    $out += ('=== ' + $p + '@' + $i + ' ===')
    $s = [Math]::Max(0, $i - 300)
    $len = [Math]::Min(700, $d.Length - $s)
    $out += $d.Substring($s, $len)
    $o = $i + 1; $hits++
  }
}
[System.IO.File]::WriteAllLines((Resolve-Path 'scratch\sileo-index.txt'), $out)
Write-Output ('WROTE ' + $out.Count + ' lines')