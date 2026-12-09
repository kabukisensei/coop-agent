# Install coop on Windows

This page sets up coop on a Windows machine. Most of the time goes to downloads.
Everything runs in **Windows PowerShell**: open the Start menu, type `PowerShell`,
and open **Windows PowerShell**. Paste each command and press Enter.

<!--
Maintainers: the rows and commands in step 1 are copied from the installer's own
output (Get-CoopPrereqs in lib/common.ps1, printed by scripts/install.ps1). Change
them together. The 0.23.6 in step 2 is a floor, not the current version: it is the
first release whose `coop update` follows release tags. Before that tag exists the
line leaves the clone on main; never point teammates at an older tag.
-->

## The short way: one command

Paste this into Windows PowerShell. It downloads the coop window installer from
the newest release, checks its SHA-256 against the release's acceptance report,
installs it for your user and opens it.

```powershell
irm https://raw.githubusercontent.com/kabukisensei/coop-agent/main/scripts/bootstrap.ps1 | iex
```

The installer carries everything coop needs, so nothing else is downloaded and
winget is not used: see step 6. The installer asks Windows for an administrator
once and installs for every account, the SQL driver included; no first launch
asks again. Paste the same line again to repair a half-finished setup. Set `COOP_BOOTSTRAP_NO_LAUNCH=1` first to install without
opening the window.

Steps 1 to 5 are the terminal-only setup from a Git clone, for maintainers or
when you want to see each step.

## 1. Install the prerequisites

The installer checks these seven items in this order and prints the command below
for any that are missing. Install them in the same order. winget may ask you to
accept its terms (type `Y`), and Windows may ask for permission (click **Yes**).

1. **Git**
   ```powershell
   winget install --id Git.Git -e
   ```
2. **Node.js 22.19.0 or newer**
   ```powershell
   winget install --id OpenJS.NodeJS.LTS -e
   ```
3. **Python 3.10-3.13 (3.12 recommended)**
   ```powershell
   winget install --id Python.Python.3.12 -e
   ```
   Then close PowerShell and open a new window, so the next step can find `py`.
4. **pipx**
   ```powershell
   py -3.12 -m pip install --user pipx
   py -3.12 -m pipx ensurepath
   ```
5. **Azure CLI**
   ```powershell
   winget install --id Microsoft.AzureCLI -e
   ```
6. **ODBC Driver 18 for SQL Server** (needed for live SQL)
   ```powershell
   winget install --id Microsoft.msodbcsql.18 -e
   ```
7. **Tabular Editor CLI (optional, BPA reviews)**. Skip it unless you run BPA
   reviews; the installer only warns about it. To add it later: download te from
   https://tabulareditor.com/product/features-and-tools/tabular-editor-cli, put it
   on PATH, then: `te auth login`

Close PowerShell when you are done.

## 2. Get the code

Open a new PowerShell window and paste these four lines as they are:

```powershell
cd $HOME
git clone https://github.com/kabukisensei/coop-agent.git
cd coop-agent
git checkout -q (@(git tag --merged origin/main '--sort=-v:refname') -match '^v\d+\.\d+\.\d+$' | Where-Object { $ErrorActionPreference = 'Continue'; $ver = ((git show "${_}:VERSION" 2>$null | Out-String) -replace '\s',''); [version]$_.Substring(1) -ge [version]'0.23.6' -and $ver -ceq $_.Substring(1) } | Select-Object -First 1)
```

This puts coop in `C:\Users\<you>\coop-agent` at the newest release, and
`coop update` moves it to each release after that. A tag is a release only
when its name is `vX.Y.Z` and the `VERSION` file at that tag is `X.Y.Z`.
Don't add `--depth` or `--single-branch` to the clone: a partial clone
cannot follow releases.

## 3. Double-click Install coop.cmd

In the same window, run `explorer .` to open the folder, then double-click
**Install coop.cmd** (Explorer may show it as **Install coop**). Leave the window
open until it finishes.

It starts with the same checklist. With step 1 done, every row starts with ✓ (row 7
shows `!` if you skipped Tabular Editor) and then it says:

```
✓ all prerequisites present, continuing
```

If a row shows ✗ instead, the installer stops before installing anything and prints
that row's command under it, for example:

```
✗ 2. Node.js 22.19.0 or newer  (not found)
      winget install --id OpenJS.NodeJS.LTS -e
```

Below the table it then asks **Install the missing prerequisites now?** Press
Enter: it runs those same commands for you (Windows may ask for permission), checks
the rows again and carries on in the same window. Answer `n` to do it yourself:
close the install window, run the printed commands in a new PowerShell window, then
double-click **Install coop.cmd** again.

Partway through, it asks:

- **What should COOP call you?** Type your name.
- **How do you prefer agents to communicate?** Press Enter for the default (marked `*`).
- **Connect Coop to client Microsoft Fabric and Power BI now?** and **Sign in now so
  Coop can detect the client tenant automatically?** Press Enter for yes if you work
  in a client's Fabric or Power BI, then sign in (step 5). Answer `n` if not; you
  can run `coop onboard --config-only` later.

## 4. Open a new terminal and run coop

When the window says **All set**, press a key to close it. (If it says **Something
went wrong** instead, scroll up and do what its last lines say: fix the ✗ items, then
run `coop doctor` or `coop install` in a new PowerShell window.) Open a new PowerShell
window and run:

```powershell
coop
```

Or double-click the **coop** icon on your Desktop or in the Start Menu, which opens
the same coop in a terminal window. The icon starts coop in your home folder. For
client work, start coop from the client's Git root (the folder that holds the
client's repositories, where the team's committed `.coop/project.yml` lives) or
any folder under it, so coop finds the contract and `/setup-docs` uses that folder:

```powershell
cd <client Git root>
coop
```

## 5. What the sign-ins look like

**Azure (the client's Fabric and Power BI).** After you say yes in step 3, the
installer prints `Opening Azure sign-in. Coop will wait here until it finishes…` and
a Microsoft sign-in window opens. Sign in with the account that has access to the
client. If you have more than one tenant, it asks which one owns the client's Fabric
and Power BI. After that, `coop` checks the sign-in quietly each time it starts. When
the sign-in has expired, it prints `Opening Azure sign-in for tenant <id>...` and
opens the same window once. If sign-in fails, coop starts anyway and prints the
command to run:
`az login --tenant <id> --allow-no-subscriptions`.

**OpenAI (the model).** At the end of the install, a coop screen opens with
`/login openai-codex` already typed and this note:

```
Final setup: press Enter to sign in with your Cooptimize OpenAI account.
```

Press Enter and finish in your browser with your **Cooptimize business account**, not
a personal one. The installer then carries on by itself. If it could not show this
screen (for example, the install ended with **Something went wrong**), type `coop` in
PowerShell or double-click the **coop** icon: either opens the same screen.

## 6. The coop window: one download

coop also runs in its own window: the same agent and rules, drawn as a modern
app with four themes. The window installer carries everything: Node, Pi, coop,
Git, Python with pipx and every coop tool, the Azure CLI, and the ODBC Driver 18
with the VC++ runtime it needs. It is a large download and works offline.

One administrator runs the installer once per computer. After that every
account on it has the **coop** icon and the `coop` command, and updates install
themselves overnight. Each account keeps its own sessions, memory, settings and
sign-ins under its user folder (`%USERPROFILE%\.coop`).

- **New to coop:** download and run the window installer below; that is the
  whole install. Nothing from step 1 is needed and nothing is fetched from the
  internet. The installer's one administrator prompt covers everything,
  including the ODBC Driver 18 for live SQL (installing it accepts Microsoft's
  license for the driver); the first launch in each account, a standard
  user's too, never asks for an administrator.
- **Already have coop:** run `coop update` in PowerShell, then run the same
  installer. Your sessions, memory, settings and sign-ins stay where they are,
  and `coop` in the terminal keeps working as before. The update comes first
  because both installs share one extension set, which must be the same release.
- **Already have an older window** (installed for your user only, under
  `%LOCALAPPDATA%\Programs\coop`): run the new installer. It removes that
  copy and installs once for the computer; your `~/.coop` stays.

1. Download `coop-window-<version>-win-x64.exe` from the newest release at
   [github.com/kabukisensei/coop-agent/releases/latest](https://github.com/kabukisensei/coop-agent/releases/latest)
   (under **Assets**).
2. Double-click it. Windows shows **Windows protected your PC** because the
   installer is not signed: click **More info**, then **Run anyway**. That is
   the only time you see it.
3. Click **Next** and **Install**. Windows asks for an administrator once,
   because coop installs for every account on this computer, under
   `%ProgramFiles%\coop`. The line above the progress bar names each of the
   three steps; the second, copying the program files, takes several minutes,
   and the third shows each machine setup line as it runs.
4. Double-click the new **coop** icon on your Desktop or Start Menu. It asks
   once, **Where is this client's code?**: click **Choose folder...** and pick
   the folder that holds the client's repositories (the home repository with the
   team's `.coop/project.yml` and the others beside it). coop records it in
   `~/.coop/client.json`, finds the project file inside it and opens there every
   time from then on (File > Switch client changes it). One Windows account is
   one client: its sessions, memory and backups stay in that account. The first
   time, a console runs the same checklist as `coop install` (prerequisites from
   the package, the coop tools from the package, your COOP profile with your
   Windows account's name and the default settings, then the Azure and OpenAI
   sign-ins), with nothing that needs an administrator and no questions: follow
   what it prints (`coop onboard` changes the profile any time),
   then start the window again if it stopped. While it runs, a **coop - setting
   up** window shows the step (for example "Step 4 of 8: Installing coop's
   Python tools"), the item inside it ("Python tools (3 of 7):
   coop-sql-source-control 1.0.12") with how long each has run, and the
   console's last lines; it closes when the coop window opens, and closing it
   early does not stop the setup. A new version's first launch shows the same
   window for the seconds it takes to refresh the extensions and settings; when
   the new version pins newer tools, the window opens and the tools are updated
   in the background (one notice says so, the next launch says how it went; a
   terminal `coop` does the same). If no window opens, a message
   shows the console's last lines and names the launch log
   (`%USERPROFILE%\.coop\desktop\launch.log`). After that the console only
   shows coop's launch checks and closes on its own.

With the terminal coop from steps 1 to 5 as well, the window shares your
`~/.coop` settings, sign-ins and sessions, leaves your `coop` command and the
"coop (terminal)" icon with the terminal install, and uses its own bundled copy
of coop.
Keep both at the same release: `coop update` for the terminal; the window
updates itself, and each account's tools follow it at the next launch. To
remove the window, use **Add or remove programs** and pick
**coop** (an administrator confirms); every account's settings under `~/.coop`
stay, and so do a terminal install's `coop` command and "coop (terminal)" icon.

**Updates install themselves.** A scheduled task named "coop update" checks
GitHub for the newest release every night at 03:00 (and hourly until it
succeeds, and when someone signs in) and installs it while no coop window or
`coop` terminal from the package is open. You never run `coop update` for the
window. The command reports the machine update status and brings this account's
tools to the installed package's pins. If an automatic tool update is running,
the command reports that and leaves it to finish. The next time you open coop after an update, it prints one line
saying so, with a link to the release notes; `coop doctor` shows the same on its
install row and names the log, `%ProgramData%\coop\logs\update.log`, if a
run failed.

Next: [Onboarding](https://coop.aaron-jennings.cloud/docs/onboarding.html) has a safe first task and the day-to-day commands.
