/**
 * Prints to a printer installed in Windows, by its name, with no print window: a USB or Bluetooth thermal printer, or
 * any printer Windows knows. Used by the offline PC's server (apps/api, printer kind "windows") and by the Pahuna Hub
 * (a cloud hotel's PC). No dependencies: Node 22 and the PowerShell that comes with Windows.
 *
 * The bytes (ESC/POS: a KOT or a bill, the same a network printer gets on port 9100) go through the Windows print
 * spooler as a RAW job (winspool: OpenPrinter, StartDocPrinter, WritePrinter), so the printer's driver doesn't change
 * them. One PowerShell process is kept open: starting it takes a few seconds, each slip after that well under a second.
 * Its protocol, one line each way: `LIST` → `PRINTERS <names in base64, comma-separated>`;
 * `<printer name in base64><TAB><bytes in base64>` → `OK` or `ERR <message>`.
 */
import { spawn } from 'node:child_process';

export const WINDOWS_RAW_PRINT_PS = String.raw`
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Console]::InputEncoding = [Text.Encoding]::ASCII
[Console]::OutputEncoding = [Text.Encoding]::UTF8
Add-Type -TypeDefinition @'
using System;
using System.ComponentModel;
using System.Runtime.InteropServices;
public static class PahunaRawPrint {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  public class DOCINFO { public string pDocName; public string pOutputFile; public string pDataType; }
  [DllImport("winspool.drv", CharSet = CharSet.Unicode, SetLastError = true)] static extern bool OpenPrinter(string name, out IntPtr h, IntPtr defaults);
  [DllImport("winspool.drv", SetLastError = true)] static extern bool ClosePrinter(IntPtr h);
  [DllImport("winspool.drv", CharSet = CharSet.Unicode, SetLastError = true)] static extern int StartDocPrinter(IntPtr h, int level, [In] DOCINFO di);
  [DllImport("winspool.drv", SetLastError = true)] static extern bool EndDocPrinter(IntPtr h);
  [DllImport("winspool.drv", SetLastError = true)] static extern bool StartPagePrinter(IntPtr h);
  [DllImport("winspool.drv", SetLastError = true)] static extern bool EndPagePrinter(IntPtr h);
  [DllImport("winspool.drv", SetLastError = true)] static extern bool WritePrinter(IntPtr h, byte[] buf, int count, out int written);
  public static void Send(string printer, byte[] bytes) {
    IntPtr h;
    if (!OpenPrinter(printer, out h, IntPtr.Zero)) throw new Win32Exception(Marshal.GetLastWin32Error(), "No printer called '" + printer + "' on this computer");
    try {
      if (StartDocPrinter(h, 1, new DOCINFO { pDocName = "Pahuna", pDataType = "RAW" }) == 0) throw new Win32Exception(Marshal.GetLastWin32Error());
      try {
        if (!StartPagePrinter(h)) throw new Win32Exception(Marshal.GetLastWin32Error());
        int written;
        if (!WritePrinter(h, bytes, bytes.Length, out written) || written != bytes.Length) throw new Win32Exception(Marshal.GetLastWin32Error(), "The printer took only part of the slip");
        EndPagePrinter(h);
      } finally { EndDocPrinter(h); }
    } finally { ClosePrinter(h); }
  }
}
'@
while ($true) {
  $line = [Console]::In.ReadLine()
  if ($null -eq $line) { break }
  try {
    if ($line -eq 'LIST') {
      $names = @(Get-CimInstance -ClassName Win32_Printer | ForEach-Object { [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($_.Name)) })
      [Console]::Out.WriteLine('PRINTERS ' + ($names -join ','))
    } else {
      $parts = $line.Split([char]9)
      $name = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($parts[0]))
      [PahunaRawPrint]::Send($name, [Convert]::FromBase64String($parts[1]))
      [Console]::Out.WriteLine('OK')
    }
  } catch {
    $e = $_.Exception
    if ($e.InnerException) { $e = $e.InnerException }
    [Console]::Out.WriteLine('ERR ' + ($e.Message -replace '\s+', ' '))
  }
  [Console]::Out.Flush()
}
`;

const b64 = s => Buffer.from(s, 'utf8').toString('base64');
const NL = String.fromCharCode(10), TAB = String.fromCharCode(9);

export class WindowsPrinters {
  #ps = null;
  #out = '';
  #waiting = [];
  #queue = Promise.resolve();

  /** True where this can work at all. */
  static get supported() { return process.platform === 'win32'; }

  #start() {
    if (this.#ps) return;
    const enc = Buffer.from(WINDOWS_RAW_PRINT_PS, 'utf16le').toString('base64');
    const ps = spawn('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', enc],
      { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
    ps.stdout.setEncoding('utf8');
    ps.stdout.on('data', d => {
      this.#out += d;
      for (let i = this.#out.indexOf(NL); i >= 0; i = this.#out.indexOf(NL)) {
        const line = this.#out.slice(0, i).trim();
        this.#out = this.#out.slice(i + 1);
        if (line) this.#waiting.shift()?.ok(line);
      }
    });
    const gone = () => {
      if (this.#ps === ps) this.#ps = null;
      for (const w of this.#waiting.splice(0)) w.fail(new Error('Windows printing stopped; it starts again with the next slip.'));
    };
    ps.on('exit', gone);
    ps.on('error', gone);
    ps.stdin.on('error', () => {});
    this.#ps = ps;
  }

  /** One request at a time; each waits at most timeoutMs (the first also starts PowerShell). */
  #ask(line, timeoutMs) {
    const run = () => new Promise((ok, fail) => {
      this.#start();
      const t = setTimeout(() => { this.stop(); fail(new Error('Windows did not answer in time. Is the printer switched on?')); }, timeoutMs);
      this.#waiting.push({ ok: v => { clearTimeout(t); ok(v); }, fail: e => { clearTimeout(t); fail(e); } });
      this.#ps.stdin.write(line + NL);
    });
    const p = this.#queue.then(run, run);
    this.#queue = p.catch(() => {});
    return p;
  }

  /** Starts PowerShell now, so the first slip of the day doesn't wait for it. */
  warm() { if (WindowsPrinters.supported) this.list().catch(() => {}); }

  /** The names of the printers installed in Windows (empty elsewhere). */
  async list(timeoutMs = 30_000) {
    if (!WindowsPrinters.supported) return [];
    const r = await this.#ask('LIST', timeoutMs);
    if (!r.startsWith('PRINTERS')) throw new Error(r.replace(/^ERR /, ''));
    return r.slice(9).split(',').filter(Boolean).map(x => Buffer.from(x, 'base64').toString('utf8'));
  }

  /** Sends the slip; resolves when the Windows print spooler has taken it. */
  async print(name, bytes, timeoutMs = 30_000) {
    if (!WindowsPrinters.supported) throw new Error('Printing to a Windows printer works only on a Windows PC.');
    const r = await this.#ask(b64(name) + TAB + Buffer.from(bytes).toString('base64'), timeoutMs);
    if (r !== 'OK') throw new Error(r.replace(/^ERR /, '').replace(/^Exception calling "Send" with "2" argument\(s\): "(.*)"$/, '$1'));
  }

  stop() { const ps = this.#ps; this.#ps = null; ps?.kill(); }
}
