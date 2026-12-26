// Per-user protocol handler. Built as a windowless .NET Framework executable.
// Only --activate receives URI data. Never pass that input to a shell.
using System;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using Microsoft.Win32;

// Both registration and click handling bind to one process instance. Framework
// Process.GetProcessById relies on an enumeration that can omit the Electron
// main process. Use the supplied PID directly and request query rights only.
internal static class ProcessBinding {
    const uint QueryLimitedInformation = 0x1000;
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern IntPtr OpenProcess(uint rights, bool inherit, int pid);
    [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);
    [DllImport("kernel32.dll")] static extern int GetCurrentProcessId();
    [DllImport("kernel32.dll")] static extern bool ProcessIdToSessionId(int id, out uint session);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, ExactSpelling = true)]
    static extern bool QueryFullProcessImageNameW(IntPtr handle, uint flags, StringBuilder name, ref int capacity);
    [DllImport("kernel32.dll")] static extern bool GetExitCodeProcess(IntPtr handle, out uint status);
    [DllImport("kernel32.dll")]
    static extern bool GetProcessTimes(IntPtr handle, out long created, out long exited, out long kernel, out long user);

    // This path is deliberately read-only. Values are also helper exit codes.
    internal static int Probe(int pid, string expected, out long started) {
        started = 0;
        if (pid <= 0) return 10;
        IntPtr handle = OpenProcess(QueryLimitedInformation, false, pid);
        if (handle == IntPtr.Zero) return Marshal.GetLastWin32Error() == 5 ? 15 : 10;
        try {
            uint current, target;
            if (!ProcessIdToSessionId(GetCurrentProcessId(), out current) ||
                !ProcessIdToSessionId(pid, out target) || target != current) return 11;
            int capacity = 32768;
            var name = new StringBuilder(capacity);
            if (!QueryFullProcessImageNameW(handle, 0, name, ref capacity)) return 12;
            if (!String.Equals(name.ToString(), expected, StringComparison.OrdinalIgnoreCase)) return 13;
            long end, kernel, user;
            uint status;
            // Exit time is undefined while the process is running.
            if (!GetProcessTimes(handle, out started, out end, out kernel, out user) ||
                started <= 0 || !GetExitCodeProcess(handle, out status) || status != 259) return 14;
            return 0;
        } finally { CloseHandle(handle); }
    }

    internal static bool SameInstance(int pid, string path, long started) {
        long actual;
        return Probe(pid, path, out actual) == 0 && actual == started;
    }
}

internal interface IDesktop {
    bool Active();
    bool Safe();
    bool Minimized();
    bool Topmost();
    void Restore();
    void Raise();
    void Focus();
    void Pin(bool on);
}

internal static class Activation {
    const string Scheme = "dsh-notify-desktop";
    const string Key = @"Software\Classes\" + Scheme;
    const string Owner = "paleech0.dsh-notify-desktop/v1";
    const string Verb = @"shell\open\command";
    static string Command {
        get { return CommandFor(Assembly.GetExecutingAssembly().Location); }
    }
    static string CommandFor(string handler) { return "\"" + handler + "\" --activate \"%1\""; }
    internal static bool OwnCommand(string command, string handler) {
        return !String.IsNullOrEmpty(handler) && Path.IsPathRooted(handler) &&
            Path.GetFileName(handler) == "dsh-notify-activate.exe" && command == CommandFor(handler);
    }

    static bool OwnedTree(RegistryKey root, bool allowMove) {
        using (var shell = root.OpenSubKey("shell"))
        using (var open = root.OpenSubKey(@"shell\open"))
        using (var verb = root.OpenSubKey(Verb)) {
            string handler = root.GetValue("Handler") as string;
            return (string)root.GetValue("Owner") == Owner && root.SubKeyCount == 1 &&
                root.ValueCount == 7 && root.GetValue("Desktop") != null &&
                root.GetValue("Parent") != null && root.GetValue("Started") != null &&
                (string)root.GetValue("") == "URL:DSH Notify Desktop" && (string)root.GetValue("URL Protocol") == "" &&
                shell != null && shell.SubKeyCount == 1 && shell.ValueCount == 0 &&
                open != null && open.SubKeyCount == 1 && open.ValueCount == 0 &&
                verb != null && verb.SubKeyCount == 0 && verb.ValueCount == 1 &&
                OwnCommand(verb.GetValue("") as string, handler) &&
                (String.Equals(handler, Assembly.GetExecutingAssembly().Location, StringComparison.OrdinalIgnoreCase)
                    || (allowMove && !File.Exists(handler)));
        }
    }

    internal static bool Accepts(string uri) {
        return uri == Scheme + "://activate" || uri == Scheme + "://activate/";
    }

    internal static bool CanRegister(bool exists, string owner, bool machine) {
        return !machine && (!exists || owner == Owner);
    }

    [DllImport("shlwapi.dll", CharSet = CharSet.Unicode, ExactSpelling = true)]
    static extern int AssocQueryStringW(uint flags, uint kind, string scheme, string verb, StringBuilder output, ref uint length);
    [DllImport("shell32.dll")]
    static extern void SHChangeNotify(uint id, uint flags, IntPtr item1, IntPtr item2);

    // An interrupted fresh install can contain a prefix of the eight values
    // written by the host. Never repair a foreign command or a published key.
    static bool Partial(RegistryKey root, string desktop) {
        string[] names = { "Owner", "Handler", "Parent", "Started", "Desktop", "" };
        int count = root.ValueCount;
        if (count < 1 || count > names.Length || (string)root.GetValue("Owner") != Owner) return false;
        for (int i = 0; i < count; i++) if (root.GetValue(names[i]) == null) return false;
        if (count >= 2 && (string)root.GetValue("Handler") != Assembly.GetExecutingAssembly().Location) return false;
        if (count >= 3 && !(root.GetValue("Parent") is int)) return false;
        if (count >= 4 && !(root.GetValue("Started") is long)) return false;
        if (count >= 5 && (string)root.GetValue("Desktop") != desktop) return false;
        if (count >= 6 && (string)root.GetValue("") != "URL:DSH Notify Desktop") return false;
        if (root.SubKeyCount == 0) return true;
        using (var shell = root.OpenSubKey("shell"))
        using (var open = root.OpenSubKey(@"shell\open"))
        using (var verb = root.OpenSubKey(Verb)) {
            return count == 6 && root.SubKeyCount == 1 &&
                shell != null && shell.SubKeyCount == 1 && shell.ValueCount == 0 &&
                open != null && open.SubKeyCount == 1 && open.ValueCount == 0 &&
                verb != null && verb.SubKeyCount == 0 && verb.ValueCount == 1 &&
                (string)verb.GetValue("") == Command;
        }
    }

    // Only the host writes a registration. Run the same process checks again
    // after writing, before accepting the effective Windows association.
    static int Registration(string desktop, int pid, bool verify) {
        if (!File.Exists(desktop) || !Path.IsPathRooted(desktop) ||
            !String.Equals(Path.GetFileName(desktop), "DeepSeek Harness.exe", StringComparison.OrdinalIgnoreCase) ||
            Assembly.GetExecutingAssembly().Location.Contains("%")) return 16;
        long started;
        int probe = ProcessBinding.Probe(pid, desktop, out started);
        if (probe != 0) return probe;
        using (var machine = Registry.LocalMachine.OpenSubKey(Key))
        using (var current = Registry.CurrentUser.OpenSubKey(Key)) {
            if (!CanRegister(current != null, current == null ? null : current.GetValue("Owner") as string, machine != null))
                return 20;
            bool owned = current != null && OwnedTree(current, true);
            if (current != null && !owned && !Partial(current, desktop)) return 20;
            if (!verify) {
                string mode = "install";
                if (owned && (string)current.GetValue("Desktop") == desktop &&
                    (string)current.GetValue("Handler") == Assembly.GetExecutingAssembly().Location) {
                    mode = Object.Equals(current.GetValue("Parent"), pid) &&
                        Object.Equals(current.GetValue("Started"), started) ? "current" : "refresh";
                }
                Console.WriteLine(mode + " " + started.ToString(System.Globalization.CultureInfo.InvariantCulture));
                return 0;
            }
            if (!owned) return 21;
        }
        NotifyShell();
        using (var root = Registry.ClassesRoot.OpenSubKey(Scheme))
        using (var verb = Registry.ClassesRoot.OpenSubKey(Scheme + @"\" + Verb)) {
            if (root == null || verb == null || !OwnedTree(root, false) ||
                !Object.Equals(root.GetValue("Parent"), pid) || !Object.Equals(root.GetValue("Started"), started) ||
                (string)root.GetValue("Desktop") != desktop || (string)verb.GetValue("") != Command ||
                verb.GetValue("DelegateExecute") != null) return 21;
        }
        // Check the effective user's handler too (UserChoice can override HKCR).
        uint size = 32768;
        var resolved = new StringBuilder((int)size);
        return AssocQueryStringW(0x1000, 1, Scheme, "open", resolved, ref size) == 0 &&
            String.Equals(resolved.ToString(), Command, StringComparison.OrdinalIgnoreCase) ? 0 : 22;
    }

    static void NotifyShell() {
        SHChangeNotify(0x08000000, 0, IntPtr.Zero, IntPtr.Zero);
    }

    // Explicit manual rollback before uninstall. Preserve registrations from
    // another plugin location and any keys extended by other applications.
    static bool Unregister() {
        using (var root = Registry.CurrentUser.OpenSubKey(Key)) {
            if (root == null) return true;
            if (!OwnedTree(root, false)) return false;
        }
        Registry.CurrentUser.DeleteSubKeyTree(Key);
        NotifyShell();
        return true;
    }

    // Cross-thread activation can complete after SetForegroundWindow returns.
    // Let the window process the request before changing its z-order again.
    static bool Finished(IDesktop w) {
        for (int i = 0; i < 25; ++i) {
            if (w.Active() || !w.Safe()) return true;
            Thread.Sleep(10);
        }
        return w.Active() || !w.Safe();
    }

    // True means finished, including cancellation. False requests the original
    // dsh://open fallback. Never remove an existing user-set topmost style.
    internal static bool TryFocus(IDesktop w) {
        if (w.Active() || !w.Safe()) return true;
        if (w.Minimized()) w.Restore();
        if (w.Active() || !w.Safe()) return true;
        // A blocked SetWindowPos must never prevent the foreground request.
        w.Focus();
        if (Finished(w)) return true;
        if (w.Topmost()) return false;
        try { w.Raise(); }
        catch (InvalidOperationException) { return w.Active() || !w.Safe(); }
        if (w.Active() || !w.Safe()) return true;
        try {
            w.Pin(true);
            if (w.Safe()) {
                w.Focus();
                Finished(w);
            }
        }
        finally { w.Pin(false); }
        return w.Active() || !w.Safe();
    }

    static int Main(string[] args) {
        try {
            if (args.Length == 3 && (args[0] == "--probe" || args[0] == "--prepare" || args[0] == "--verify")) {
                int pid;
                if (!Int32.TryParse(args[2], out pid) || pid <= 0) return 10;
                if (args[0] == "--probe") {
                    long started;
                    return ProcessBinding.Probe(pid, args[1], out started);
                }
                return Registration(args[1], pid, args[0] == "--verify");
            }
            if (args.Length == 1 && args[0] == "--unregister") return Unregister() ? 0 : 1;
            if (args.Length != 2 || args[0] != "--activate" || !Accepts(args[1])) return 2;
            using (var gate = new Mutex(false, @"Local\paleech0.dsh-notify-desktop.activate")) {
                if (!gate.WaitOne(0)) return 0;
                try {
                    try {
                        using (var key = Registry.CurrentUser.OpenSubKey(Key)) {
                            var w = key == null ? null : Desktop.Find(key.GetValue("Desktop") as string,
                                (int)key.GetValue("Parent"), (long)key.GetValue("Started"));
                            if (w != null && TryFocus(w)) return 0;
                        }
                    } catch (Exception) { /* the original protocol still works */ }
                    Process.Start(new ProcessStartInfo("dsh://open") { UseShellExecute = true });
                    return 0;
                } finally { gate.ReleaseMutex(); }
            }
        } catch (UnauthorizedAccessException) { return 24; }
        catch (System.Security.SecurityException) { return 24; }
        catch (Exception) { return 1; }
    }
}

internal sealed class Desktop : IDesktop {
    readonly IntPtr window;
    readonly uint pid;
    readonly uint input;
    delegate bool Visitor(IntPtr hwnd, IntPtr data);
    [StructLayout(LayoutKind.Sequential)] struct LastInput { public uint size, time; }
    [DllImport("user32.dll")] static extern bool GetLastInputInfo(ref LastInput value);
    [DllImport("user32.dll")] static extern bool EnumWindows(Visitor visitor, IntPtr data);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr hwnd);
    [DllImport("user32.dll")] static extern bool IsWindowEnabled(IntPtr hwnd);
    [DllImport("user32.dll")] static extern bool IsHungAppWindow(IntPtr hwnd);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr hwnd, StringBuilder text, int capacity);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr hwnd);
    [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr hwnd, uint cmd);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint id);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr hwnd, StringBuilder value, int length);
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr hwnd);
    [DllImport("user32.dll")] static extern bool ShowWindowAsync(IntPtr hwnd, int command);
    [DllImport("user32.dll")] static extern bool PostMessage(IntPtr hwnd, uint msg, IntPtr wParam, IntPtr lParam);
    [DllImport("user32.dll", SetLastError = true)] static extern int GetWindowLong(IntPtr hwnd, int index);
    [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr hwnd, IntPtr insertAfter, int x, int y, int width, int height, uint flags);

    Desktop(IntPtr handle, uint owner, uint lastInput) {
        window = handle; pid = owner; input = lastInput;
    }
    static uint Input() {
        var value = new LastInput { size = 8 };
        if (!GetLastInputInfo(ref value)) throw new InvalidOperationException("input");
        return value.time;
    }
    static bool Owned(IntPtr handle, uint owner) {
        uint id;
        return GetWindowThreadProcessId(handle, out id) != 0 && id == owner;
    }

    // dsh-client-ui-layout DocumentTitle uses these two forms. Do not mistake
    // an undocked developer tools window for the main window hidden in the tray.
    internal static bool MainTitle(string text) {
        return text == "DeepSeek Harness" || text.EndsWith(" \u2014 DeepSeek Harness", StringComparison.Ordinal);
    }

    internal static Desktop Find(string path, int pid, long started) {
        if (String.IsNullOrEmpty(path) || !String.Equals(Path.GetFileName(path), "DeepSeek Harness.exe", StringComparison.OrdinalIgnoreCase)) return null;
        uint lastInput = Input();
        Desktop found = null;
        bool ambiguous = false;
        if (!ProcessBinding.SameInstance(pid, path, started)) return null;
        uint owner = (uint)pid;
        if (!EnumWindows(delegate(IntPtr h, IntPtr ignored) {
            if (!Owned(h, owner) || !IsWindowVisible(h) || GetWindow(h, 4) != IntPtr.Zero) return true;
            var name = new StringBuilder(96);
            GetClassName(h, name, name.Capacity);
            if (name.ToString() != "Chrome_WidgetWin_1") return true;
            var title = new StringBuilder(1024);
            GetWindowText(h, title, title.Capacity);
            if (found != null || !IsWindowEnabled(h) || IsHungAppWindow(h) || !MainTitle(title.ToString())) ambiguous = true;
            found = new Desktop(h, owner, lastInput);
            return true;
        }, IntPtr.Zero)) return null;
        return ambiguous ? null : found;
    }

    public bool Active() { return GetForegroundWindow() == window && !Minimized(); }
    public bool Safe() {
        return Owned(window, pid) && IsWindowVisible(window) && IsWindowEnabled(window) &&
            !IsHungAppWindow(window) && Input() == input;
    }
    public bool Minimized() { return IsIconic(window); }
    public bool Topmost() {
        int style = GetWindowLong(window, -20);
        if (style == 0 && Marshal.GetLastWin32Error() != 0) throw new InvalidOperationException("style");
        return (style & 8) != 0;
    }
    public void Restore() {
        // ShowWindowAsync alone can return without restoring a minimized Electron
        // window when called from this short-lived protocol handler. Ask the
        // window to restore through its normal message loop first; keep
        // ShowWindowAsync only as a fallback for a temporarily blocked queue.
        PostMessage(window, 0x0112, new IntPtr(0xF120), IntPtr.Zero); // WM_SYSCOMMAND / SC_RESTORE
        for (int i = 0; i < 30 && Minimized() && Safe(); ++i) Thread.Sleep(10);
        if (Minimized() && Safe()) {
            ShowWindowAsync(window, 9);
            for (int i = 0; i < 30 && Minimized() && Safe(); ++i) Thread.Sleep(10);
        }
    }
    public void Focus() {
        if (Safe()) SetForegroundWindow(window);
    }
    void Move(int order) {
        // Always attempt the compensating NOTOPMOST, even after input changes.
        if (order != -2 && !Safe()) return;
        if (Owned(window, pid) && !SetWindowPos(window, new IntPtr(order), 0, 0, 0, 0, 0x13))
            throw new InvalidOperationException("move " + order + " error=" + Marshal.GetLastWin32Error());
    }
    public void Raise() { Move(0); }
    public void Pin(bool on) { Move(on ? -1 : -2); }
}
