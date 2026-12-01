# 推送辅助脚本：本机对 github.com 的 DNS 解析被污染时，用本地 CONNECT 中继
# 把 git 的 HTTPS 流量经可达的 GitHub IP 转发出去。不修改 hosts，不需要管理员。
#
# 用法（在 web/ 目录）：
#   npm run push                 # 推 origin/main
#   npm run push -- -DryRun      # 只做连通性检查，不推送
#   pwsh -File scripts/push-via-relay.ps1 -Remote origin -Branch main
#
# 可选参数：
#   -TargetIp <ip>   指定 GitHub IP（默认自动从 DNS over HTTPS 与内置候选里挑可达的）
#   -DryRun          只跑 git ls-remote 验证链路
[CmdletBinding()]
param(
  [string]$Remote = 'origin',
  [string]$Branch = 'main',
  [string]$TargetIp = '',
  [switch]$DryRun
)

$ErrorActionPreference = 'Stop'

function Get-CandidateIps {
  $list = [System.Collections.Generic.List[string]]::new()
  # 走 DoH 拿到未被污染的结果；失败就只用内置候选。
  foreach ($url in @(
      'https://dns.alidns.com/resolve?name=github.com&type=A',
      'https://cloudflare-dns.com/dns-query?name=github.com&type=A'
    )) {
    try {
      $response = Invoke-RestMethod -Uri $url -Headers @{ Accept = 'application/dns-json' } -TimeoutSec 8
      foreach ($answer in $response.Answer) {
        if ($answer.type -eq 1 -and $answer.data -match '^\d{1,3}(\.\d{1,3}){3}$') { $list.Add([string]$answer.data) }
      }
    } catch {
      Write-Verbose "DoH 失败，忽略：$url"
    }
  }
  foreach ($ip in '140.82.121.4', '140.82.113.4', '140.82.114.4', '20.205.243.166', '20.27.177.113') {
    $list.Add($ip)
  }
  return $list | Select-Object -Unique
}

function Test-Tcp {
  param([string]$Ip, [int]$Port = 443, [int]$TimeoutMs = 4000)
  $client = [System.Net.Sockets.TcpClient]::new()
  try {
    $task = $client.ConnectAsync($Ip, $Port)
    if (-not $task.Wait($TimeoutMs)) { return $false }
    return $client.Connected
  } catch {
    return $false
  } finally {
    try { $client.Close() } catch { }
  }
}

function Get-WorkingIp {
  if ($TargetIp) {
    if (-not (Test-Tcp -Ip $TargetIp)) { throw "指定的 GitHub IP 不可达：$TargetIp" }
    return $TargetIp
  }
  foreach ($ip in Get-CandidateIps) {
    if (Test-Tcp -Ip $ip) {
      Write-Host "使用 GitHub IP：$ip"
      return $ip
    }
  }
  throw '所有候选 GitHub IP 都不可达；可加 -TargetIp <ip> 手动指定。'
}

function Get-FreePort {
  $listener = [System.Net.Sockets.TcpListener]::new([System.Net.IPAddress]::Loopback, 0)
  $listener.Start()
  $port = ([System.Net.IPEndPoint]$listener.LocalEndpoint).Port
  $listener.Stop()
  return $port
}

# 中继用 C# 实现：每个连接独立线程，支持 git 多个 keep-alive 连接。
$relaySource = @'
using System;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Threading;

public sealed class GitHubConnectRelay : IDisposable
{
    private TcpListener listener;
    private readonly string targetHost;
    private readonly int targetPort;
    private volatile bool running;

    public GitHubConnectRelay(string targetHost, int targetPort)
    {
        this.targetHost = targetHost;
        this.targetPort = targetPort;
    }

    public int Port { get; private set; }

    public void Start(string bindAddress, int port)
    {
        listener = new TcpListener(IPAddress.Parse(bindAddress), port);
        listener.Start();
        Port = ((IPEndPoint)listener.LocalEndpoint).Port;
        running = true;
        var acceptThread = new Thread(AcceptLoop) { IsBackground = true };
        acceptThread.Start();
    }

    private void AcceptLoop()
    {
        while (running)
        {
            TcpClient client;
            try { client = listener.AcceptTcpClient(); }
            catch { return; }
            var worker = new Thread(() => Handle(client)) { IsBackground = true };
            worker.Start();
        }
    }

    private void Handle(TcpClient client)
    {
        TcpClient upstream = null;
        try
        {
            using (var clientStream = client.GetStream())
            {
                var header = ReadHeaders(clientStream);
                if (header == null || !header.StartsWith("CONNECT", StringComparison.OrdinalIgnoreCase))
                {
                    var bad = Encoding.ASCII.GetBytes("HTTP/1.1 405 Method Not Allowed\r\n\r\n");
                    clientStream.Write(bad, 0, bad.Length);
                    clientStream.Flush();
                    return;
                }

                upstream = new TcpClient();
                upstream.Connect(targetHost, targetPort);
                var upstreamStream = upstream.GetStream();

                var ok = Encoding.ASCII.GetBytes("HTTP/1.1 200 Connection Established\r\n\r\n");
                clientStream.Write(ok, 0, ok.Length);
                clientStream.Flush();

                var upstreamThread = new Thread(() =>
                {
                    try { upstreamStream.CopyTo(clientStream); } catch { }
                    try { client.Close(); } catch { }
                }) { IsBackground = true };
                upstreamThread.Start();

                try { clientStream.CopyTo(upstreamStream); } catch { }
                try { upstream.Close(); } catch { }
            }
        }
        catch
        {
            try { client.Close(); } catch { }
            if (upstream != null) { try { upstream.Close(); } catch { } }
        }
    }

    private static string ReadHeaders(Stream stream)
    {
        var builder = new StringBuilder();
        var buffer = new byte[1];
        while (true)
        {
            int read;
            try { read = stream.Read(buffer, 0, 1); }
            catch { return null; }
            if (read <= 0) { return builder.Length > 0 ? builder.ToString() : null; }
            builder.Append((char)buffer[0]);
            if (builder.Length >= 4 && builder.ToString(builder.Length - 4, 4) == "\r\n\r\n") { break; }
            if (builder.Length > 16384) { return null; }
        }
        return builder.ToString();
    }

    public void Dispose()
    {
        running = false;
        try { listener?.Stop(); } catch { }
    }
}
'@

if (-not ('GitHubConnectRelay' -as [type])) {
  Add-Type -TypeDefinition $relaySource -Language CSharp
}

$repoRoot = Split-Path -Parent $PSScriptRoot
$ip = Get-WorkingIp
$port = Get-FreePort
$relay = [GitHubConnectRelay]::new($ip, 443)
$relay.Start('127.0.0.1', $port)
$proxy = "http://127.0.0.1:$port"
Write-Host "本地中继：$proxy -> ${ip}:443"

try {
  Push-Location $repoRoot
  try {
    if ($DryRun) {
      & git -c "http.proxy=$proxy" ls-remote --heads $Remote $Branch
      if ($LASTEXITCODE -ne 0) { throw "git ls-remote 失败（退出码 $LASTEXITCODE）" }
      Write-Host 'DryRun 通过：git 可通过中继访问远程仓库。'
    } else {
      & git -c "http.proxy=$proxy" push $Remote $Branch
      if ($LASTEXITCODE -ne 0) { throw "git push 失败（退出码 $LASTEXITCODE）" }
      Write-Host '推送完成。'
    }
  } finally {
    Pop-Location
  }
} finally {
  $relay.Dispose()
}