// Stremio+ window chrome for Windows (compiled at runtime by PowerShell's Add-Type; C# 5, no SDK needed).
// Stremio 5's shell (stremio-shell-ng.exe) has no title-bar options and its IPC can't minimize, maximize or move the
// window, so this works on its window from outside: drop the caption AND the sizing frame (a frame without a caption
// still shows a 7px strip above the content, and only the owning process could shrink it), keep Windows 11's rounded
// corners, and do what the Stremio+ UI asks: its caption buttons, dragging from the nav bar, and resizing from thin
// handles along the window's edges. Stremio rebuilds the style when it leaves fullscreen, so a watchdog strips it again.
using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Threading;

public static class StremioPlusWin {
    const int GWL_STYLE = -16;
    const long WS_CAPTION = 0x00C00000, WS_THICKFRAME = 0x00040000;
    const uint SWP_NOSIZE = 0x1, SWP_NOMOVE = 0x2, SWP_NOZORDER = 0x4, SWP_NOACTIVATE = 0x10, SWP_FRAMECHANGED = 0x20;
    const uint WM_SYSCOMMAND = 0x0112, WM_CLOSE = 0x0010;
    const int SC_MINIMIZE = 0xF020, SC_MAXIMIZE = 0xF030, SC_RESTORE = 0xF120;

    [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
    [StructLayout(LayoutKind.Sequential)] public struct MONITORINFO { public int cbSize; public RECT rcMonitor, rcWork; public uint dwFlags; }
    delegate bool EnumProc(IntPtr hwnd, IntPtr lParam);

    [DllImport("user32.dll", EntryPoint = "GetWindowLongPtrW")] static extern IntPtr GetWindowLongPtr(IntPtr h, int i);
    [DllImport("user32.dll", EntryPoint = "SetWindowLongPtrW")] static extern IntPtr SetWindowLongPtr(IntPtr h, int i, IntPtr v);
    [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int cx, int cy, uint flags);
    [DllImport("user32.dll")] static extern bool PostMessage(IntPtr h, uint msg, IntPtr w, IntPtr l);
    [DllImport("user32.dll")] static extern bool IsZoomed(IntPtr h);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
    [DllImport("user32.dll")] static extern bool IsWindow(IntPtr h);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
    [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out RECT r);
    [DllImport("user32.dll")] static extern IntPtr MonitorFromWindow(IntPtr h, uint flags);
    [DllImport("user32.dll")] static extern bool GetMonitorInfo(IntPtr m, ref MONITORINFO mi);
    [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc cb, IntPtr l);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
    [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr h, uint cmd);
    [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X, Y; }
    [DllImport("user32.dll")] static extern bool GetCursorPos(out POINT p);
    [DllImport("user32.dll")] static extern short GetAsyncKeyState(int key);
    [DllImport("user32.dll")] static extern bool ShowWindowAsync(IntPtr h, int cmd);
    [DllImport("user32.dll")] static extern IntPtr MonitorFromPoint(POINT p, uint flags);
    [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr ctx);
    [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr h, int attr, out RECT r, int size);
    [DllImport("dwmapi.dll")] static extern int DwmSetWindowAttribute(IntPtr h, int attr, ref int value, int size);
    const long FRAME = WS_CAPTION | WS_THICKFRAME;
    const int MIN_W = 720, MIN_H = 460; // Stremio's own window doesn't go much smaller
    const uint SWP_ASYNCWINDOWPOS = 0x4000;
    const int SW_RESTORE = 9;

    static readonly object gate = new object();
    static IntPtr hwnd = IntPtr.Zero;
    static bool enabled = false;
    // The window whose Stremio+ UI asked for this. A Stremio started later (stock, after `stremio-plus vanilla`) gets
    // a new window and keeps its title bar until its own UI asks.
    static IntPtr armed = IntPtr.Zero;
    static Timer watchdog;
    static volatile bool dragging = false;
    // The size before an edge snap, so dragging a snapped window away gives its size back (as Windows does).
    static RECT snapped, beforeSnap;
    static bool hasSnap = false;

    // Physical pixels everywhere (cursor, window rects), whatever the monitors' scaling. Per thread: powershell.exe
    // already has a process-wide setting, and the drag and watchdog threads need it too.
    static void PerMonitor() { SetThreadDpiAwarenessContext(new IntPtr(-4)); }

    // GetWindowRect includes the invisible resize borders; DWM's frame bounds are what you see.
    static RECT Visible(IntPtr h) {
        RECT r;
        if (DwmGetWindowAttribute(h, 9, out r, Marshal.SizeOf(typeof(RECT))) != 0) GetWindowRect(h, out r);
        return r;
    }

    static MONITORINFO MonitorAt(POINT p) {
        var mi = new MONITORINFO();
        mi.cbSize = Marshal.SizeOf(typeof(MONITORINFO));
        GetMonitorInfo(MonitorFromPoint(p, 2), ref mi);
        return mi;
    }

    // Place the window so its visible frame fills `target` (screen pixels).
    static void PlaceVisible(IntPtr h, RECT target) {
        RECT outer, vis;
        GetWindowRect(h, out outer);
        vis = Visible(h);
        int l = vis.Left - outer.Left, t = vis.Top - outer.Top, r = outer.Right - vis.Right, b = outer.Bottom - vis.Bottom;
        SetWindowPos(h, IntPtr.Zero, target.Left - l, target.Top - t, (target.Right - target.Left) + l + r,
            (target.Bottom - target.Top) + t + b, SWP_NOZORDER | SWP_NOACTIVATE | SWP_ASYNCWINDOWPOS);
    }

    static bool Down() { return (GetAsyncKeyState(0x01) & 0x8000) != 0; }

    // Windows' own move loop can't be started from another process (the press already belongs to the WebView), so
    // follow the cursor while the button is held, with the parts of Windows' drag that people rely on: a maximized
    // window restores under the cursor, a snapped one gets its size back, and releasing on a screen edge snaps
    // (top: maximize, left / right: half the screen).
    static void DragLoop(IntPtr h) {
        PerMonitor();
        POINT start;
        GetCursorPos(out start);
        RECT r;
        GetWindowRect(h, out r);
        int offX = start.X - r.Left, offY = start.Y - r.Top;
        bool moved = false;
        while (Down()) {
            POINT p;
            GetCursorPos(out p);
            if (!moved) {
                if (Math.Abs(p.X - start.X) + Math.Abs(p.Y - start.Y) < 4) { Thread.Sleep(4); continue; }
                moved = true;
                RECT vis = Visible(h);
                bool wasSnapped = hasSnap && vis.Left == snapped.Left && vis.Top == snapped.Top && vis.Right == snapped.Right && vis.Bottom == snapped.Bottom;
                if (IsZoomed(h) || wasSnapped) {
                    // Keep the cursor at the same fraction across the bar, the same height down from the top.
                    double frac = Math.Max(0, Math.Min(1, (double)(start.X - r.Left) / Math.Max(1, r.Right - r.Left)));
                    if (IsZoomed(h)) { ShowWindowAsync(h, SW_RESTORE); for (int i = 0; i < 40 && IsZoomed(h); i++) Thread.Sleep(5); }
                    else {
                        RECT back = beforeSnap;
                        int w = back.Right - back.Left, hh = back.Bottom - back.Top;
                        back.Left = vis.Left; back.Top = vis.Top; back.Right = back.Left + w; back.Bottom = back.Top + hh;
                        PlaceVisible(h, back);
                        Thread.Sleep(30);
                    }
                    hasSnap = false;
                    RECT nr;
                    GetWindowRect(h, out nr);
                    offX = (int)(frac * (nr.Right - nr.Left));
                    offY = Math.Min(offY, Math.Max(8, nr.Bottom - nr.Top - 8));
                }
            }
            SetWindowPos(h, IntPtr.Zero, p.X - offX, p.Y - offY, 0, 0, SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_ASYNCWINDOWPOS);
            Thread.Sleep(4);
        }
        if (!moved) return;
        POINT e;
        GetCursorPos(out e);
        MONITORINFO mi = MonitorAt(e);
        RECT mon = mi.rcMonitor, work = mi.rcWork;
        bool top = e.Y <= mon.Top + 1, left = e.X <= mon.Left + 1, right = e.X >= mon.Right - 2;
        if (!top && !left && !right) return;
        if (top) { PostMessage(h, WM_SYSCOMMAND, new IntPtr(SC_MAXIMIZE), IntPtr.Zero); return; }
        beforeSnap = Visible(h);
        RECT half = work;
        int mid = work.Left + (work.Right - work.Left) / 2;
        if (left) half.Right = mid; else half.Left = mid;
        PlaceVisible(h, half);
        snapped = half;
        hasSnap = true;
    }

    // Resize from an edge or corner ("n", "se", ...) while the button is held, never below the minimum size.
    static void ResizeLoop(IntPtr h, string edge) {
        PerMonitor();
        POINT start;
        GetCursorPos(out start);
        RECT r0;
        GetWindowRect(h, out r0);
        bool n = edge.Contains("n"), s = edge.Contains("s"), w = edge.Contains("w"), e = edge.Contains("e");
        while (Down()) {
            POINT p;
            GetCursorPos(out p);
            int dx = p.X - start.X, dy = p.Y - start.Y;
            RECT r = r0;
            if (e) r.Right = Math.Max(r0.Left + MIN_W, r0.Right + dx);
            if (w) r.Left = Math.Min(r0.Right - MIN_W, r0.Left + dx);
            if (s) r.Bottom = Math.Max(r0.Top + MIN_H, r0.Bottom + dy);
            if (n) r.Top = Math.Min(r0.Bottom - MIN_H, r0.Top + dy);
            SetWindowPos(h, IntPtr.Zero, r.Left, r.Top, r.Right - r.Left, r.Bottom - r.Top, SWP_NOZORDER | SWP_NOACTIVATE | SWP_ASYNCWINDOWPOS);
            Thread.Sleep(8);
        }
        hasSnap = false;
    }

    static void StartLoop(ThreadStart loop) {
        if (dragging || !Down()) return; // the press may already be over by the time the UI's request arrives
        dragging = true;
        var t = new Thread(delegate () { try { loop(); } finally { dragging = false; } });
        t.IsBackground = true;
        t.Start();
    }

    // The Stremio window: the largest visible, unowned top-level window of a stremio-shell-ng process.
    static IntPtr Find() {
        if (hwnd != IntPtr.Zero && IsWindow(hwnd) && IsWindowVisible(hwnd)) return hwnd;
        var pids = new System.Collections.Generic.HashSet<uint>();
        foreach (var p in Process.GetProcessesByName("stremio-shell-ng")) pids.Add((uint)p.Id);
        IntPtr best = IntPtr.Zero;
        long bestArea = 0;
        EnumWindows(delegate (IntPtr h, IntPtr l) {
            uint pid;
            GetWindowThreadProcessId(h, out pid);
            if (!pids.Contains(pid) || !IsWindowVisible(h) || GetWindow(h, 4) != IntPtr.Zero) return true;
            RECT r;
            GetWindowRect(h, out r);
            long area = (long)(r.Right - r.Left) * (r.Bottom - r.Top);
            if (area > bestArea) { bestArea = area; best = h; }
            return true;
        }, IntPtr.Zero);
        hwnd = best;
        return hwnd;
    }

    static long Style(IntPtr h) { return GetWindowLongPtr(h, GWL_STYLE).ToInt64(); }

    static MONITORINFO MonitorOf(IntPtr h) {
        var mi = new MONITORINFO();
        mi.cbSize = Marshal.SizeOf(typeof(MONITORINFO));
        GetMonitorInfo(MonitorFromWindow(h, 2), ref mi);
        return mi;
    }

    // Fullscreen (Stremio's own): not maximized, yet the window covers its whole monitor.
    static bool Fullscreen(IntPtr h) {
        if (IsZoomed(h)) return false;
        RECT r;
        GetWindowRect(h, out r);
        RECT m = MonitorOf(h).rcMonitor;
        return r.Left <= m.Left && r.Top <= m.Top && r.Right >= m.Right && r.Bottom >= m.Bottom;
    }

    // Frameless: no caption, no sizing frame (and so no strip above the content); Windows 11 still rounds the corners
    // when asked. Off: the frame Stremio had.
    static void SetFrame(IntPtr h, bool on) {
        long style = Style(h);
        bool has = (style & FRAME) != 0;
        if (has == on) return;
        if (!on && Fullscreen(h)) return; // Stremio's fullscreen styles are its own business
        long next = on ? (style | FRAME) : (style & ~FRAME);
        SetWindowLongPtr(h, GWL_STYLE, new IntPtr(next));
        SetWindowPos(h, IntPtr.Zero, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED);
        int round = 2; // DWMWCP_ROUND (ignored before Windows 11)
        DwmSetWindowAttribute(h, 33, ref round, 4);
    }

    // A window without a caption may maximize over the taskbar: keep it to the work area.
    static void FitMaximized(IntPtr h) {
        if (!IsZoomed(h)) return;
        RECT r, work = MonitorOf(h).rcWork;
        GetWindowRect(h, out r);
        if (r.Left == work.Left && r.Top == work.Top && r.Right == work.Right && r.Bottom == work.Bottom) return;
        SetWindowPos(h, IntPtr.Zero, work.Left, work.Top, work.Right - work.Left, work.Bottom - work.Top, SWP_NOZORDER | SWP_NOACTIVATE | SWP_ASYNCWINDOWPOS);
    }

    [DllImport("user32.dll")] static extern bool GetClientRect(IntPtr h, out RECT r);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr FindWindowEx(IntPtr parent, IntPtr after, string cls, string name);

    // Without a sizing frame, Stremio stops resizing its WebView after a maximize → restore: the window shrinks but
    // the page stays maximized-size (the right side ends up off the window). Showing the frame for a moment makes
    // Stremio lay the WebView out again.
    static void FitWebView(IntPtr h) {
        IntPtr view = FindWindowEx(h, IntPtr.Zero, "Chrome_WidgetWin_0", null);
        if (view == IntPtr.Zero) return;
        RECT c, v;
        GetClientRect(h, out c);
        GetWindowRect(view, out v);
        if (v.Right - v.Left == c.Right && v.Bottom - v.Top == c.Bottom) return;
        long style = Style(h);
        const uint FLAGS = SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED;
        SetWindowLongPtr(h, GWL_STYLE, new IntPtr(style | WS_THICKFRAME));
        SetWindowPos(h, IntPtr.Zero, 0, 0, 0, 0, FLAGS);
        SetWindowLongPtr(h, GWL_STYLE, new IntPtr(style));
        SetWindowPos(h, IntPtr.Zero, 0, 0, 0, 0, FLAGS);
    }

    static void Tick(object _) {
        PerMonitor();
        lock (gate) {
            if (!enabled || dragging) return;
            IntPtr h = Find();
            if (h == IntPtr.Zero || h != armed || IsIconic(h)) return;
            SetFrame(h, false);
            FitMaximized(h);
            if (!Fullscreen(h)) FitWebView(h);
        }
    }

    // One command per call; returns a JSON line.
    public static string Run(string cmd) {
        PerMonitor();
        lock (gate) {
            IntPtr h = Find();
            if (h == IntPtr.Zero) return "{\"ok\":false,\"error\":\"no Stremio window\"}";
            switch (cmd) {
                case "chrome-on":
                    enabled = true;
                    armed = h;
                    SetFrame(h, false);
                    if (watchdog == null) watchdog = new Timer(Tick, null, 250, 250);
                    break;
                case "chrome-off":
                    enabled = false;
                    armed = IntPtr.Zero;
                    SetFrame(h, true);
                    break;
                case "minimize": PostMessage(h, WM_SYSCOMMAND, new IntPtr(SC_MINIMIZE), IntPtr.Zero); break;
                case "maximize": PostMessage(h, WM_SYSCOMMAND, new IntPtr(IsZoomed(h) ? SC_RESTORE : SC_MAXIMIZE), IntPtr.Zero); break;
                case "close": PostMessage(h, WM_CLOSE, IntPtr.Zero, IntPtr.Zero); break;
                case "drag": StartLoop(delegate () { DragLoop(h); }); break; // mousedown in an empty part of the nav bar
                case "state": break;
                default:
                    if (cmd.StartsWith("resize-") && !IsZoomed(h)) {
                        string edge = cmd.Substring(7);
                        if (edge.Length > 0 && edge.Trim("nsew".ToCharArray()).Length == 0) { StartLoop(delegate () { ResizeLoop(h, edge); }); break; }
                    }
                    if (cmd.StartsWith("resize-")) break;
                    return "{\"ok\":false,\"error\":\"unknown command\"}";
            }
            return "{\"ok\":true,\"maximized\":" + (IsZoomed(h) ? "true" : "false") + ",\"fullscreen\":" + (Fullscreen(h) ? "true" : "false")
                + ",\"chrome\":" + (enabled ? "true" : "false") + "}";
        }
    }
}
