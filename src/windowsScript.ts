/**
 * Runs inside Windows PowerShell. Protocol on stdout, one message per line:
 * R ready, C/D/M <tab> relative path, O events lost, P heartbeat.
 * Exits when stdin closes, so it cannot outlive the extension.
 */
export const WINDOWS_SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
Add-Type -TypeDefinition @'
using System;
using System.IO;
using System.Text;
using System.Threading;

public static class WslWatcher {
  static readonly object Gate = new object();
  static StreamWriter output;

  static void Send(string line) {
    lock (Gate) {
      try { output.Write(line + "\n"); output.Flush(); }
      catch { Environment.Exit(0); }
    }
  }

  public static void Run(string root) {
    output = new StreamWriter(Console.OpenStandardOutput(), new UTF8Encoding(false));
    var watcher = new FileSystemWatcher(root);
    watcher.IncludeSubdirectories = true;
    watcher.InternalBufferSize = 65536;
    watcher.NotifyFilter = NotifyFilters.FileName | NotifyFilters.DirectoryName
      | NotifyFilters.LastWrite | NotifyFilters.Size;
    watcher.Created += (s, e) => Send("C\t" + e.Name);
    watcher.Deleted += (s, e) => Send("D\t" + e.Name);
    watcher.Changed += (s, e) => Send("M\t" + e.Name);
    watcher.Renamed += (s, e) => { Send("D\t" + e.OldName); Send("C\t" + e.Name); };
    watcher.Error += (s, e) => {
      if (e.GetException() is InternalBufferOverflowException) Send("O");
      else Environment.Exit(2);
    };
    watcher.EnableRaisingEvents = true;
    Send("R");

    var heartbeat = new Thread(() => {
      while (true) {
        Thread.Sleep(5000);
        if (!Directory.Exists(root)) Environment.Exit(2);
        Send("P");
      }
    });
    heartbeat.IsBackground = true;
    heartbeat.Start();

    var input = Console.OpenStandardInput();
    var buffer = new byte[64];
    while (input.Read(buffer, 0, buffer.Length) > 0) { }
    Environment.Exit(0);
  }
}
'@
[WslWatcher]::Run($env:WSL_WATCHER_ROOT)
`;
