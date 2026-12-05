using System;
using System.IO;

public class PiStub {
  public static int Main(string[] args) {
    bool version = false;
    if (args != null) {
      for (int i = 0; i < args.Length; i++) {
        string a = args[i];
        if (a == "--version" || a == "-v" || a == "-V") { version = true; }
      }
    }
    if (version) {
      string v = Environment.GetEnvironmentVariable("COOP_BENCH_PI_VERSION");
      if (string.IsNullOrEmpty(v)) { v = "1.7.0"; }
      Console.Out.WriteLine(v);
      return 0;
    }
    string line = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds().ToString(System.Globalization.CultureInfo.InvariantCulture);
    string path = Environment.GetEnvironmentVariable("COOP_BENCH_PI_STAMP");
    try {
      if (!string.IsNullOrEmpty(path)) { File.WriteAllText(path, line); }
    } catch { }
    Console.Out.WriteLine("PI_HANDOFF " + line);
    return 0;
  }
}
