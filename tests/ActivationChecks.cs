public static class ActivationChecks {
    sealed class Fake : IDesktop {
        public string Calls = "";
        public bool Front, Min, Top, Changed, Fail, Success, CancelOnRestore, Pinned;
        public int FocusDelay;
        public bool FailRaise, FailPin, CancelOnFocus;
        public bool Active() {
            if (FocusDelay > 0 && Calls.Contains("focus ") && --FocusDelay == 0) Front = true;
            return Front && !Min;
        }
        public bool Safe() { return !Changed; }
        public bool Minimized() { return Min; }
        public bool Topmost() { return Top; }
        public void Restore() { Calls += "restore "; Min = false; Changed = CancelOnRestore; }
        public void Raise() { Calls += "raise "; if (FailRaise) throw new InvalidOperationException(); }
        public void Focus() {
            Calls += "focus ";
            if (Pinned && Fail) throw new InvalidOperationException();
            Front = Success;
            if (CancelOnFocus) Changed = true;
        }
        public void Pin(bool on) {
            Calls += on ? "pin " : "unpin ";
            if (on && FailPin) throw new InvalidOperationException();
            Pinned = on;
        }
    }
    static void Check(bool pass, string name) { if (!pass) throw new Exception(name); }
    public static string Run() {
        // Probe a real process without opening any window or registry key.
        using (var self = System.Diagnostics.Process.GetCurrentProcess()) {
            string path = self.MainModule.FileName;
            long stamp;
            Check(ProcessBinding.Probe(self.Id, path, out stamp) == 0, "native process query");
            Check(stamp == self.StartTime.ToFileTimeUtc(), "creation time");
            Check(ProcessBinding.SameInstance(self.Id, path, stamp), "same instance");
            Check(!ProcessBinding.SameInstance(self.Id, path, stamp + 1), "reused PID");
            Check(ProcessBinding.Probe(self.Id, path + ".wrong", out stamp) == 13, "different image");
            Check(ProcessBinding.Probe(0, path, out stamp) == 10, "invalid parent");
        }
        Check(Activation.Accepts("dsh-notify-desktop://activate/"), "normalized URI");
        foreach (string bad in new[] {"dsh://open", "dsh-notify-desktop://activate?pid=1", "dsh-notify-desktop://activate/extra", "dsh-notify-desktop://activate\" --register"}) {
            Check(!Activation.Accepts(bad), "untrusted URI");
        }
        Check(!Activation.CanRegister(true, null, false), "foreign key");
        Check(!Activation.CanRegister(false, null, true), "machine key");
        Check(Activation.CanRegister(false, null, false), "new registration");
        Check(!Activation.OwnCommand("other.exe", @"C:\app\lib\dsh-notify-activate.exe"), "replaced handler");
        Check(!Activation.OwnCommand(null, null), "partial registration");
        Check(Activation.OwnCommand("\"C:\\app\\lib\\dsh-notify-activate.exe\" --activate \"%1\"", @"C:\app\lib\dsh-notify-activate.exe"), "owned command");
        Check(Desktop.MainTitle("DeepSeek Harness"), "product title");
        Check(Desktop.MainTitle("task \u2014 DeepSeek Harness"), "session title");
        Check(!Desktop.MainTitle("DevTools - localhost") && !Desktop.MainTitle("DeepSeek Harness Settings"), "auxiliary");
        var w = new Fake { Min = true, Success = true };
        Check(Activation.TryFocus(w) && w.Calls == "restore focus ", "minimized");
        w = new Fake { Success = true };
        Check(Activation.TryFocus(w) && w.Calls == "focus ", "covered");
        w = new Fake { FocusDelay = 3 };
        Check(Activation.TryFocus(w) && w.Front && w.Calls == "focus ", "delayed foreground");
        w = new Fake { Front = true };
        Check(Activation.TryFocus(w) && w.Calls == "", "already foreground");
        w = new Fake { CancelOnFocus = true };
        Check(Activation.TryFocus(w) && w.Calls == "focus ", "cancel while awaiting foreground");
        w = new Fake { Changed = true };
        Check(Activation.TryFocus(w) && w.Calls == "", "cancel after user input");
        w = new Fake { Top = true };
        Check(!Activation.TryFocus(w) && w.Calls == "focus ", "keep existing topmost");
        w = new Fake();
        Check(!Activation.TryFocus(w) && w.Calls == "focus raise pin focus unpin ", "denied -> fallback");
        w = new Fake { FailRaise = true, FailPin = true, Success = true };
        Check(Activation.TryFocus(w) && w.Front && w.Calls == "focus ", "focus before blocked move");
        w = new Fake { FailRaise = true };
        Check(!Activation.TryFocus(w) && w.Calls == "focus raise ", "blocked raise falls back");
        w = new Fake { FailPin = true };
        try { Activation.TryFocus(w); } catch (InvalidOperationException) {}
        Check(w.Calls.EndsWith("pin unpin ") && !w.Pinned, "cleanup on blocked pin");
        w = new Fake { Min = true, CancelOnRestore = true };
        Check(Activation.TryFocus(w) && w.Calls == "restore ", "cancel during restore");
        w = new Fake { Fail = true };
        try { Activation.TryFocus(w); } catch (InvalidOperationException) {}
        Check(w.Calls.EndsWith("pin focus unpin ") && !w.Pinned, "cleanup");
        return "ok";
    }
}
