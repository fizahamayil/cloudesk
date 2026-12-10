/*
 * Windows input WITHOUT any extra component: one hidden PowerShell process (part of every Windows 10/11) compiles a few
 * lines of C# once and then calls SendInput in user32.dll for every command it reads. Nothing is installed, no Node.js,
 * no agent; the process lives only inside the running app and is closed with it.
 *
 * Used when the optional native library (koffi) is not shipped, which is the normal installer build.
 *
 * Speed: the process is started when the app starts (so the first Allow has no delay), each command is one short text
 * line on its input pipe, and pointer moves never queue up: while the pipe is busy only the NEWEST position is kept.
 * 2.1.1: PowerShell only starts the helper; the command loop itself is compiled C# (CdInput.Run) running at
 * "above normal" priority, so a busy computer (screen capture, video encoding, the programs being used remotely)
 * no longer slows every pointer move down. Measured with tests/input-pipeline-bench.js (real PowerShell, 2 cores
 * fully busy): slowest move 33 ms -> 7 ms, 95 % of moves 2.8 ms -> 0.2 ms.
 *
 *   M x y           move the real pointer to physical pixel x,y (SendInput, absolute, whole virtual desktop)
 *   B flags         mouse buttons (SendInput mouse flags)
 *   W v h           wheel, 120 = one notch
 *   S scan up ext   one physical key by scan code (the owner's keyboard layout decides the character)
 *   T base64        type text (Unicode)
 *   P               the Windows proxy setting changed (Desktop Access "My IP"): programs read it again
 */
const { spawn } = require("child_process");
const KEYMAP = require("./keymap");

const SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class CdInput {
  [StructLayout(LayoutKind.Sequential)] public struct MOUSEINPUT { public int dx; public int dy; public uint mouseData; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }
  [StructLayout(LayoutKind.Sequential)] public struct KEYBDINPUT { public ushort wVk; public ushort wScan; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }
  [StructLayout(LayoutKind.Sequential)] public struct HARDWAREINPUT { public uint uMsg; public ushort wParamL; public ushort wParamH; }
  [StructLayout(LayoutKind.Explicit)] public struct INPUTUNION { [FieldOffset(0)] public MOUSEINPUT mi; [FieldOffset(0)] public KEYBDINPUT ki; [FieldOffset(0)] public HARDWAREINPUT hi; }
  [StructLayout(LayoutKind.Sequential)] public struct INPUT { public uint type; public INPUTUNION u; }
  [DllImport("user32.dll", SetLastError = true)] static extern uint SendInput(uint n, INPUT[] inputs, int size);
  [DllImport("user32.dll")] static extern int GetSystemMetrics(int index);
  [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
  [DllImport("wininet.dll", SetLastError = true)] static extern bool InternetSetOption(IntPtr h, int option, IntPtr buffer, int length);
  // Desktop Access "My IP": tells Windows and running programs that the proxy setting changed (39 = SETTINGS_CHANGED, 37 = REFRESH)
  public static void ProxyChanged() { InternetSetOption(IntPtr.Zero, 39, IntPtr.Zero, 0); InternetSetOption(IntPtr.Zero, 37, IntPtr.Zero, 0); }
  static int SIZE = Marshal.SizeOf(typeof(INPUT));
  static void Send(INPUT i) { SendInput(1, new INPUT[] { i }, SIZE); }
  public static void Init() { try { SetProcessDPIAware(); } catch { } }
  public static void Move(int x, int y) {
    int vx = GetSystemMetrics(76), vy = GetSystemMetrics(77), vw = GetSystemMetrics(78), vh = GetSystemMetrics(79);
    INPUT i = new INPUT(); i.type = 0;
    i.u.mi.dx = (int)Math.Round((x - vx) * 65535.0 / Math.Max(vw - 1, 1));
    i.u.mi.dy = (int)Math.Round((y - vy) * 65535.0 / Math.Max(vh - 1, 1));
    i.u.mi.dwFlags = 0x0001 | 0x8000 | 0x4000;
    Send(i);
  }
  public static void Buttons(uint flags) { INPUT i = new INPUT(); i.type = 0; i.u.mi.dwFlags = flags; Send(i); }
  public static void Wheel(int v, int h) {
    if (v != 0) { INPUT i = new INPUT(); i.type = 0; i.u.mi.dwFlags = 0x0800; i.u.mi.mouseData = unchecked((uint)v); Send(i); }
    if (h != 0) { INPUT j = new INPUT(); j.type = 0; j.u.mi.dwFlags = 0x1000; j.u.mi.mouseData = unchecked((uint)h); Send(j); }
  }
  public static void Key(ushort scan, bool up, bool ext) {
    INPUT i = new INPUT(); i.type = 1; i.u.ki.wScan = scan;
    i.u.ki.dwFlags = 0x0008u | (up ? 0x0002u : 0u) | (ext ? 0x0001u : 0u); Send(i);
  }
  public static void Text(string s) {
    foreach (char c in s) {
      INPUT d = new INPUT(); d.type = 1; d.u.ki.wScan = c; d.u.ki.dwFlags = 0x0004; Send(d);
      INPUT u = new INPUT(); u.type = 1; u.u.ki.wScan = c; u.u.ki.dwFlags = 0x0004 | 0x0002; Send(u);
    }
  }
  // The whole command loop runs here, in compiled code (2.1.1). Before, PowerShell's own interpreter parsed and
  // dispatched every line (switch, type conversion, method binding) - the slowest step of every pointer move,
  // and much slower when the computer is busy with screen capture. Same line protocol as before.
  public static void Run() {
    try { System.Diagnostics.Process.GetCurrentProcess().PriorityClass = System.Diagnostics.ProcessPriorityClass.AboveNormal; } catch { }
    System.IO.TextReader input = new System.IO.StreamReader(Console.OpenStandardInput(), new System.Text.UTF8Encoding(false), false, 1 << 16);
    System.IO.Stream output = Console.OpenStandardOutput();
    byte[] ack = new byte[] { (byte)'k' };
    byte[] ready = System.Text.Encoding.ASCII.GetBytes("ready\n");
    output.Write(ready, 0, ready.Length); output.Flush();
    while (true) {
      string line = input.ReadLine();
      if (line == null) break;
      if (line.Length == 0) continue;
      try {
        string[] p = line.Split(' ');
        switch (p[0]) {
          case "M": Move(int.Parse(p[1]), int.Parse(p[2])); output.Write(ack, 0, 1); output.Flush(); break;
          case "B": Buttons(uint.Parse(p[1])); break;
          case "W": Wheel(int.Parse(p[1]), int.Parse(p[2])); break;
          case "S": Key(ushort.Parse(p[1]), p[2] == "1", p[3] == "1"); break;
          case "T": Text(System.Text.Encoding.UTF8.GetString(Convert.FromBase64String(p[1]))); break;
          case "P": ProxyChanged(); break;
          case "Q": return;
        }
      } catch (Exception e) { Console.Error.WriteLine(e.Message); }
    }
  }
}
"@
[CdInput]::Init()
[CdInput]::Run()
`;

const BUTTON_FLAGS = { 0: [0x0002, 0x0004], 1: [0x0020, 0x0040], 2: [0x0008, 0x0010] };   // left, middle, right: [down, up]
const WHEEL_UNITS_PER_PIXEL = 1.2;                 // browsers report 100 px per notch; Windows uses 120 units

let proc = null, state = "idle", lastError = "", readyWaiters = [];

/* Automated tests only (both unset in the app): CLOUDDESK_TEST_POWERSHELL runs the REAL helper script in another
   PowerShell (pwsh on Linux), and CLOUDDESK_TEST_INPUT_DRYRUN replaces only the three Windows calls (SendInput,
   GetSystemMetrics, SetProcessDPIAware) so the script's own reading, parsing and answering can be measured anywhere. */
function testScript(script) {
  if (!process.env.CLOUDDESK_TEST_INPUT_DRYRUN) return script;
  return script
    .replace("static void Send(INPUT i) { SendInput(1, new INPUT[] { i }, SIZE); }", "public static long Sent; static void Send(INPUT i) { Sent++; }")
    .replace(/GetSystemMetrics\((\d+)\)/g, (_, n) => ({ 76: "0", 77: "0", 78: "1920", 79: "1080" })[n])
    .replace("try { SetProcessDPIAware(); } catch { }", "");
}

function settle() { const w = readyWaiters; readyWaiters = []; w.forEach(f => f()); }
function warmUp() {
  if (proc || state === "ready" || state === "starting") return;
  state = "starting"; lastError = "";
  const encoded = Buffer.from(testScript(SCRIPT), "utf16le").toString("base64");
  try {
    const helper = process.env.CLOUDDESK_TEST_INPUT_HELPER;   // automated tests only: a stand-in for PowerShell (node script, same protocol)
    proc = helper ? spawn(process.execPath, [helper], { stdio: ["pipe", "pipe", "pipe"] })
      : spawn(process.env.CLOUDDESK_TEST_POWERSHELL || "powershell.exe", ["-NoLogo", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", encoded], { windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
  } catch (err) { state = "failed"; lastError = err.message; settle(); return; }
  let out = "";
  proc.stdout.on("data", d => {
    const text = String(d);
    if (state === "starting") { out += text; if (out.includes("ready")) { state = "ready"; settle(); out = ""; } return; }
    for (const ch of text) if (ch === "k") moveAcked();       // one "k" per pointer move that SendInput has applied
  });
  proc.stderr.on("data", d => { lastError = String(d).trim().slice(0, 300); console.warn("[input]", lastError); });
  proc.on("error", err => { lastError = err.message; state = "failed"; proc = null; settle(); });
  proc.on("exit", code => { if (state !== "stopped") { state = "failed"; lastError = lastError || "PowerShell stopped (" + code + ")"; } proc = null; settle(); });
  proc.stdin.on("error", () => {});
  proc.stdin.on("drain", flushMove);
}
// Resolves "" when input works, or a message for the person.
function ready(timeoutMs = 20000) {
  warmUp();
  if (state === "ready") return Promise.resolve("");
  if (state === "failed") return Promise.resolve("Mouse and keyboard control could not start on this computer: " + (lastError || "PowerShell is not available"));
  return new Promise(resolve => {
    const t = setTimeout(() => resolve(state === "ready" ? "" : "Mouse and keyboard control is still starting. Try again in a moment."), timeoutMs);
    readyWaiters.push(() => { clearTimeout(t); resolve(state === "ready" ? "" : "Mouse and keyboard control could not start on this computer: " + (lastError || "unknown error")); });
  });
}
function stop() { state = "stopped"; pendingMove = null; moveInFlight = false; if (proc) { try { proc.stdin.write("Q\n"); proc.stdin.end(); } catch {} } proc = null; }

/* Pointer moves: at most ONE move is on its way to PowerShell at any time; while it is, only the newest position is
   kept (pendingMove) and sent the moment PowerShell confirms the previous one ("k").
   Before (2.1.0 session 8): moves were only held back when Node's own buffer passed 512 bytes, but Windows' pipe takes
   ~64 KB first, so when PowerShell fell behind (busy CPU during screen capture) hundreds of OLD positions queued up in
   the pipe and the pointer replayed them late = the "laggy mouse" of Desktop Access. */
let pendingMove = null, moveInFlight = false, moveSentAt = 0;
const MOVE_ACK_TIMEOUT_MS = 250;                    // a lost confirmation never blocks the pointer for longer than this
function write(line) { if (proc && state === "ready") { try { return proc.stdin.write(line + "\n"); } catch {} } return true; }
function sendMove(line) { moveInFlight = true; moveSentAt = Date.now(); write(line); }
function moveAcked() { moveInFlight = false; if (pendingMove) { const m = pendingMove; pendingMove = null; sendMove(m); } }
function flushMove() { if (pendingMove && !moveInFlight) { const m = pendingMove; pendingMove = null; sendMove(m); } }

function createWin32PsBackend(getDisplayRect) {
  warmUp();
  let rect = getDisplayRect();
  const px = (nx, ny) => [Math.round(rect.x + nx * Math.max(rect.width - 1, 0)), Math.round(rect.y + ny * Math.max(rect.height - 1, 0))];
  return {
    kind: "powershell",
    refreshDisplay() { rect = getDisplayRect(); },
    move(x, y) {
      const [a, b] = px(x, y);
      const line = `M ${a} ${b}`;
      if (moveInFlight && Date.now() - moveSentAt < MOVE_ACK_TIMEOUT_MS) { pendingMove = line; return; }   // busy: keep only the newest
      pendingMove = null;
      sendMove(line);
    },
    button(b, down) { if (pendingMove) { sendMove(pendingMove); pendingMove = null; } write(`B ${BUTTON_FLAGS[b][down ? 0 : 1]}`); },   // the click lands where the pointer is
    wheel(dx, dy) { write(`W ${Math.round(-dy * WHEEL_UNITS_PER_PIXEL)} ${Math.round(dx * WHEEL_UNITS_PER_PIXEL)}`); },
    key(code, down) { const k = KEYMAP[code]; if (k) write(`S ${k.scan} ${down ? 0 : 1} ${k.ext ? 1 : 0}`); },
    text(str) { write("T " + Buffer.from(String(str), "utf8").toString("base64")); }
  };
}

// Desktop Access "My IP" changes the Windows proxy setting; this makes programs notice at once.
function proxyChanged() {
  if (process.platform !== "win32") return;
  if (proc && state === "ready") { write("P"); return; }
  const once = SCRIPT.replace(/\[CdInput\]::Init\(\)[\s\S]*$/, "[CdInput]::ProxyChanged()\n");
  try { spawn("powershell.exe", ["-NoLogo", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", Buffer.from(once, "utf16le").toString("base64")], { windowsHide: true, stdio: "ignore" }).on("error", () => {}); } catch {}
}

module.exports = { createWin32PsBackend, warmUp, ready, stop, proxyChanged, SCRIPT, _state: () => ({ state, moveInFlight, pendingMove }) };
