using System;
using System.IO;

public class StandIn {
  public static int Main(string[] args) {
    string line = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds().ToString(System.Globalization.CultureInfo.InvariantCulture);
    string path = Environment.GetEnvironmentVariable("COOP_BENCH_STANDIN_STAMP");
    try {
      if (!string.IsNullOrEmpty(path)) { File.WriteAllText(path, line); }
    } catch { }
    Console.Out.WriteLine("STANDIN " + line);
    return 0;
  }
}
