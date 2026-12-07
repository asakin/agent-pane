# Install on Windows

Install from PowerShell (Windows PowerShell 5.1 or PowerShell 7):

```powershell
irm https://github.com/asakin/agent-pane/releases/latest/download/install.ps1 | iex
```

Then add [Agent Pane from the Chrome Web Store](https://chromewebstore.google.com/detail/agent-pane/blchfmdecjffchmnnenmmdnefkplkmom). In Edge, first turn on **Allow extensions from other stores** in `edge://extensions`. `install.ps1` downloads the release's Windows zip, checks it against `checksums.txt`, and runs `agent-pane.exe place` from it. That puts everything under `%LOCALAPPDATA%\agent-pane\` with no administrator rights: the program in `bin\agent-pane.exe` (added to your user `Path`; open a new terminal to see it), the native-messaging manifest `com.agentpane.native.json` named by a `HKCU\Software\...\NativeMessagingHosts\com.agentpane.native` registry key for each of Chrome, Edge, Chromium and Brave that you have used, the extension, agents, skill, and the bundled herdr-core in `libexec\hc.exe` with its ConPTY files. Your config is in `%USERPROFILE%\.config\agent-pane\`. Running the command again updates, and `agent-pane doctor` and `agent-pane doctor --fix` work as on the other platforms.

What differs on Windows:

- **Shell.** With no shell set in Options, a pane tab starts PowerShell 7 (`pwsh.exe`) when it is on `PATH`, else Windows PowerShell. Any shell can be set in Options, by full path or by a name on `PATH`, such as Git Bash or `cmd.exe`.
- **Agents.** The launcher finds agents on `PATH` with `PATHEXT`, so npm's `claude.cmd` is found, and starts them directly rather than through a login shell. That `PATH`, also the one pane tabs get, is the machine and user `Path` from the registry followed by the browser's own, so a program installed while the browser runs is found without restarting it. A `.cmd` or `.bat` agent runs through `cmd.exe`, and arguments for it cannot hold a `"`, a `%` or a line break. An agent installed only as a `.ps1` script is not found.
- **Page reads.** `agent-pane page` is not available on Windows yet and says so; **Send tab** still works. `agent-pane status` reports through the console.
- **Pane tabs that keep running when Chrome quits** reach the bundled core over its named pipe. On Windows the core ends every process a terminal started when the terminal closes.
- **Quitting the browser** ends pane tabs set to end with Chrome, as on Linux.

To uninstall, close the browser and run the following. It first stops the programs run from the install folder, the bundled core among them, which ends any pane tabs still running, and it removes a skill folder only when it holds the installer's `.agent-pane-managed` marker file:

```powershell
$data = "$env:LOCALAPPDATA\agent-pane"
Get-Process | Where-Object { $_.Path -like "$data\*" } | Stop-Process -Force
foreach ($k in 'Google\Chrome','Microsoft\Edge','Chromium','BraveSoftware\Brave-Browser') { Remove-Item "HKCU:\Software\$k\NativeMessagingHosts\com.agentpane.native" -ErrorAction SilentlyContinue }
$bin = "$data\bin"
$path = [Environment]::GetEnvironmentVariable('Path', 'User')
[Environment]::SetEnvironmentVariable('Path', (($path -split ';') | Where-Object { $_ -and $_ -ne $bin }) -join ';', 'User')
foreach ($d in "$env:USERPROFILE\.claude\skills\agent-pane", "$env:USERPROFILE\.agents\skills\agent-pane") { if (Test-Path -LiteralPath "$d\.agent-pane-managed" -PathType Leaf) { Remove-Item -LiteralPath $d -Recurse -Force } }
Remove-Item -LiteralPath $data -Recurse -Force
```

Your config in `%USERPROFILE%\.config\agent-pane\` is left for you to remove, as is an Agent Pane block that an earlier version wrote into `%USERPROFILE%\AGENTS.md` and `CLAUDE.md`.

